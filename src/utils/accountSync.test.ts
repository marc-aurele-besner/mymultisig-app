// Factories are tagged with the account that saved them: one browser is shared
// by every account connected in it, so another's factory must neither be
// offered to the connected one nor uploaded to its rows.
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

import artifacts from '../constants/factoryDeployArtifacts.json'
import shippedFactories from '../constants/multiSigFactory'
import type { MultiSigFactory } from '../models/MultiSigs'
import useMultiSigs from '../states/multiSigs'
import { syncFactoriesWithRemote } from './accountSync'
import { addFactory, listFactories } from './api'
import { PREDICTED_FACTORY_ADDRESS } from './factoryDeploy'
import { selectFactory } from './factoryLookup'

// The persisted store writes on every change. Node has no usable localStorage
// (and Node 26 defines the global as undefined), so give it one before import.
vi.hoisted(() => {
  const items = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key)
  })
})

vi.mock('./api', () => ({
  addFactory: vi.fn(async () => ({})),
  listFactories: vi.fn(async () => ({ content: [] })),
  createMultiSigWallet: vi.fn(),
  listMultiSigWallets: vi.fn(),
  listSavedContracts: vi.fn(),
  upsertSavedContract: vi.fn()
}))

const ALICE = '0xAaAaAaAaaAaAaAaAaaAAaAaAAaaAaAaaaAAaAaaA'
const BOB = '0xBbBbBBBBbbBBBbbbBbbBbBBbBBbBbbbbBbBbbBBb'
const factory = (over: Partial<MultiSigFactory> = {}): MultiSigFactory => ({
  chainId: 10,
  chainName: 'OP Mainnet',
  address: PREDICTED_FACTORY_ADDRESS,
  name: 'MyMultiSigFactory',
  version: artifacts.factoryVersion,
  multiSigCount: 0,
  ...over
})

const stored = () => useMultiSigs.getState().multiSigFactory
const offeredTo = (account: string) =>
  selectFactory({ chainId: 10, account, bundled: [], saved: stored() }).candidates.map((f) => f.address)
const uploaded = () => (addFactory as Mock).mock.calls.map(([args]) => [args.ownerAddress, args.address])
const remoteHolds = (...factories: MultiSigFactory[]) =>
  (listFactories as Mock).mockResolvedValueOnce({ content: factories })

beforeEach(() => {
  vi.clearAllMocks()
  useMultiSigs.setState({ multiSigFactory: [] })
})

describe('saveMultiSigFactory', () => {
  it('tags a new factory with the account, in lower case', () => {
    useMultiSigs.getState().saveMultiSigFactory(factory(), ALICE)
    expect(stored()).toEqual([factory({ savedBy: [ALICE.toLowerCase()] })])
    expect(offeredTo(ALICE)).toEqual([PREDICTED_FACTORY_ADDRESS])
    expect(offeredTo(BOB)).toEqual([])
  })

  it('records a second account on the same entry, once', () => {
    const { saveMultiSigFactory } = useMultiSigs.getState()
    saveMultiSigFactory(factory(), ALICE)
    saveMultiSigFactory(factory({ address: PREDICTED_FACTORY_ADDRESS.toLowerCase() as `0x${string}` }), BOB)
    saveMultiSigFactory(factory(), ALICE.toLowerCase())
    expect(stored()).toHaveLength(1)
    expect(stored()[0]?.savedBy).toEqual([ALICE.toLowerCase(), BOB.toLowerCase()])
  })

  it('offers a factory only on its own chain, to the account that saved it there', () => {
    const { saveMultiSigFactory } = useMultiSigs.getState()
    saveMultiSigFactory(factory({ chainId: 137 }), ALICE)
    saveMultiSigFactory(factory(), BOB)
    expect(offeredTo(ALICE)).toEqual([])
  })
})

describe('syncFactoriesWithRemote', () => {
  it("neither offers nor uploads another account's factory", async () => {
    useMultiSigs.getState().saveMultiSigFactory(factory(), ALICE)
    await syncFactoriesWithRemote(BOB, 10)
    expect(uploaded()).toEqual([])
    expect(offeredTo(BOB)).toEqual([])
    expect(stored()[0]?.savedBy).toEqual([ALICE.toLowerCase()])
  })

  it('tags what the account has remotely', async () => {
    remoteHolds(factory())
    await syncFactoriesWithRemote(BOB, 10)
    expect(offeredTo(BOB)).toEqual([PREDICTED_FACTORY_ADDRESS])
    expect(offeredTo(ALICE)).toEqual([])
    expect(uploaded()).toEqual([])
  })

  it("uploads the account's own and the untagged, and no shipped factory", async () => {
    const own = factory({ chainId: 137, savedBy: [BOB.toLowerCase()] })
    const untagged = factory({ chainId: 42161 })
    const other = factory({ savedBy: [ALICE.toLowerCase()] })
    useMultiSigs.setState({ multiSigFactory: [...shippedFactories, own, untagged, other] })
    await syncFactoriesWithRemote(BOB, 10)
    expect(uploaded()).toEqual([
      [BOB, own.address],
      [BOB, untagged.address]
    ])
    expect(stored().find((f) => f.chainId === 42161)?.savedBy).toEqual([BOB.toLowerCase()])
    expect(offeredTo(BOB)).toEqual([])
  })
})
