import {
  MOBILE_RELAY_HOST_ROWS_CHANGED_EVENT_RUNTIME_CAPABILITY,
  MOBILE_RELAY_HOST_WORKTREE_DELTAS_RUNTIME_CAPABILITY
} from '../../../src/shared/remote-runtime/relay/mobile-desktop-relay-contract'
import type { MobileRelayHost } from '../../../src/shared/remote-runtime/relay/mobile-relay-hosts-contract'
import type { NO_HOST_LIST_INPUT } from '../host-screen/catalog/host-list-queries'
import { defineHostQuery } from '../query/host-query'
import { decodeHostStatusReply, readHostStatusReply } from '../query/host-status-query'
import { relaysToServers } from '../worktree/execution-hosts/execution-host-scoped-rpc-client'
import { relayHostsFeed } from '../worktree/execution-hosts/relay-hosts-feed'
import { ServerRowSnapshots } from '../worktree/execution-hosts/server-workspaces'
import type { Worktree } from '../worktree/workspace-list/workspace-list-types'
import { homeWslHosts } from './home-wsl-host-agents'

// Same pace as the workspace list's poll; a busy agent's notices can arrive many times a second.
export const HOME_WSL_REFRESH_FLOOR_MS = 3000

// Home's own snapshots (deltas only), so its single-host reads never prune the workspace list's.
const homeWslRowSnapshots = new ServerRowSnapshots(true)

/** A desktop's own WSL hosts Home lists agents for: read on open, foreground and relayHostsChanged,
 *  never on a timer. A desktop that can't announce their row changes, or answer with row deltas,
 *  lists none, so Home never polls a host or re-reads its whole list. */
export const homeWslHostsQuery = defineHostQuery<
  typeof NO_HOST_LIST_INPUT,
  readonly MobileRelayHost[]
>({
  family: 'relayHosts.homeWslHosts',
  fetch: async (client, _target, _input, previous) => {
    const status = await readHostStatusReply(client)
      .then((reply) => decodeHostStatusReply(reply)?.status ?? null)
      .catch(() => null)
    const capabilities = status?.capabilities ?? []
    const cheap =
      relaysToServers(client, capabilities) &&
      capabilities.includes(MOBILE_RELAY_HOST_ROWS_CHANGED_EVENT_RUNTIME_CAPABILITY) &&
      capabilities.includes(MOBILE_RELAY_HOST_WORKTREE_DELTAS_RUNTIME_CAPABILITY)
    // The listed hosts leave out a server this phone pairs with directly: it lists there alone.
    const listed = cheap ? await relayHostsFeed(client).read() : []
    if (listed === null) {
      return previous ?? []
    }
    const hosts = homeWslHosts(listed)
    homeWslRowSnapshots.retain(client, hosts)
    return hosts
  },
  staleTime: HOME_WSL_REFRESH_FLOOR_MS,
  gcTime: Infinity,
  refetchOnWindowFocus: true,
  signal: { events: ['relayHostsChanged'], floorMs: HOME_WSL_REFRESH_FLOOR_MS }
})

/** One WSL host's rows through its desktop, as a row delta; re-read only when its rows change. */
export const homeWslHostRowsQuery = defineHostQuery<typeof NO_HOST_LIST_INPUT, readonly Worktree[]>(
  {
    family: 'relayHosts.homeWslHostRows',
    fetch: async (client, target, _input, previous) =>
      // A failed read keeps the last rows; Home hides them once the host is not available.
      (await homeWslRowSnapshots.readOne(client, target.exec)) ?? previous ?? [],
    staleTime: HOME_WSL_REFRESH_FLOOR_MS,
    gcTime: 30 * 60_000,
    refetchOnWindowFocus: true,
    signal: {
      events: ['relayHostRowsChanged'],
      floorMs: HOME_WSL_REFRESH_FLOOR_MS,
      matches: (event, target) =>
        event.type === 'relayHostRowsChanged' && event.hostId === target.exec
    }
  }
)
