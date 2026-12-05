// Home reads the desktop's own WSL hosts' agents cheaply: only from a desktop that announces their row
// changes and answers with row deltas, only on a host's own notice, and never any other server's.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MOBILE_DESKTOP_RELAY_RUNTIME_CAPABILITY,
  MOBILE_RELAY_HOST_ROWS_CHANGED_EVENT_RUNTIME_CAPABILITY,
  MOBILE_RELAY_HOST_WORKTREE_DELTAS_RUNTIME_CAPABILITY
} from '../../../src/shared/remote-runtime/relay/mobile-desktop-relay-contract'
import type { MobileRelayHost } from '../../../src/shared/remote-runtime/relay/mobile-relay-hosts-contract'
import type { HostSignalEvent } from '../query/host-query'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'

const status = vi.hoisted((): { capabilities: string[] } => ({ capabilities: [] }))
const readHosts = vi.hoisted(() => vi.fn<() => Promise<MobileRelayHost[] | null>>(async () => []))

vi.mock('react-native', () => ({ Platform: { OS: 'ios' }, AppState: {} }))
vi.mock('../query/host-status-query', () => ({
  readHostStatusReply: async () => ({}),
  decodeHostStatusReply: () => ({ status: { capabilities: status.capabilities } })
}))
vi.mock('../worktree/execution-hosts/relay-hosts-feed', () => ({
  relayHostsFeed: () => ({ read: readHosts })
}))

const { homeWslHostRowsQuery, homeWslHostsQuery } = await import('./home-wsl-host-queries')

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fetch hands the client only to the mocked status and host reads.
const client = {} as RpcClient
const read = { live: false, previousFromStore: false, hostId: 'desk-a' }
const host = (
  hostId: `runtime:${string}`,
  extra: Partial<MobileRelayHost> = {}
): MobileRelayHost => ({
  hostId,
  label: hostId,
  health: 'available',
  relay: 'ready',
  rowChanges: true,
  ...extra
})
const relaying = [
  MOBILE_DESKTOP_RELAY_RUNTIME_CAPABILITY,
  MOBILE_RELAY_HOST_ROWS_CHANGED_EVENT_RUNTIME_CAPABILITY,
  MOBILE_RELAY_HOST_WORKTREE_DELTAS_RUNTIME_CAPABILITY
]

describe('Home WSL host reads', () => {
  beforeEach(() => {
    readHosts.mockClear()
  })

  it('re-reads a WSL host only for its own row notice, never on a timer', () => {
    const signal = homeWslHostRowsQuery.signal
    const notice: HostSignalEvent = { type: 'relayHostRowsChanged', hostId: 'runtime:wsl' }
    expect(homeWslHostRowsQuery).not.toHaveProperty('refetchInterval')
    expect(homeWslHostsQuery).not.toHaveProperty('refetchInterval')
    expect(signal?.matches?.(notice, { exec: 'runtime:wsl' })).toBe(true)
    expect(signal?.matches?.(notice, { exec: 'runtime:other' })).toBe(false)
    expect(signal?.events).not.toContain('relayHostsChanged')
  })

  it.each([
    [
      'announces no row changes',
      relaying.filter((c) => c !== MOBILE_RELAY_HOST_ROWS_CHANGED_EVENT_RUNTIME_CAPABILITY)
    ],
    [
      'answers no row deltas',
      relaying.filter((c) => c !== MOBILE_RELAY_HOST_WORKTREE_DELTAS_RUNTIME_CAPABILITY)
    ]
  ])(
    'lists no hosts from a desktop that %s, so Home never re-reads a whole list',
    async (_case, capabilities) => {
      status.capabilities = capabilities
      expect(await homeWslHostsQuery.fetch(client, { exec: 'local' }, {}, undefined, read)).toEqual(
        []
      )
      expect(readHosts).not.toHaveBeenCalled()
    }
  )

  it('lists only the desktop’s own WSL hosts that are up and announce their rows', async () => {
    status.capabilities = relaying
    const wsl = host('runtime:wsl', { wsl: { distro: 'Ubuntu' } })
    readHosts.mockResolvedValueOnce([
      wsl,
      host('runtime:paired-mac'),
      host('runtime:stopped', { wsl: { distro: 'Debian' }, health: 'disconnected' }),
      host('runtime:quiet', { wsl: { distro: 'Arch' }, rowChanges: undefined })
    ])
    expect(await homeWslHostsQuery.fetch(client, { exec: 'local' }, {}, undefined, read)).toEqual([
      wsl
    ])
  })
})
