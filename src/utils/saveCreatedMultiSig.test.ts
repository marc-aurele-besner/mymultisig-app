// Run with `bun test src/utils/`. The chain is mocked behind a real viem client;
// the creation logs are encoded from the real factory ABIs.
import {
  Abi,
  AbiEvent,
  createPublicClient,
  custom,
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionResult,
  Log
} from 'viem'
import MyMultiSig from 'mymultisig-contract/abi/MyMultiSig.json'
import MyMultiSigFactory from 'mymultisig-contract/abi/MyMultiSigFactory.json'

import { LegacyMyMultiSigCreatedEvent } from '../constants/abi/legacy'
import type { MultiSig } from '../models/MultiSigs'
import { extractMyMultiSigCreated } from './multiSigCreated'
import { saveCreatedMultiSig } from './saveCreatedMultiSig'

const WALLET = '0x1111111111111111111111111111111111111111'
const OWNER = '0x2222222222222222222222222222222222222222'
const FACTORY_VERSION = '0.5.1'

const wallet: Omit<MultiSig, 'version'> = {
  chainId: 1,
  chainName: 'Ethereum',
  factoryAddress: '0x3333333333333333333333333333333333333333',
  id: 0,
  name: 'Test',
  address: WALLET,
  threshold: 1,
  ownerCount: 1,
  nonce: 0,
  owners: [OWNER],
  isDeployed: true,
  walletType: 'simple',
  allowOnlyOwnerRequest: false
}

const creationLog = (abi: Abi): Log => {
  const event = abi.find((item) => item.type === 'event' && item.name === 'MyMultiSigCreated') as AbiEvent
  const values: Record<string, unknown> = {
    creator: OWNER,
    contractAddress: WALLET,
    contractIndex: 0n,
    contractName: 'Test',
    originalOwners: [OWNER],
    threshold: 1
  }
  const data = event.inputs.filter((input) => !input.indexed)
  return {
    address: wallet.factoryAddress,
    topics: encodeEventTopics({ abi: [event], args: values as never }),
    data: encodeAbiParameters(
      data,
      data.map((input) => values[input.name!])
    )
  } as unknown as Log
}

const chain = (request: () => Promise<unknown>) => {
  let reads = 0
  const client = createPublicClient({
    transport: custom(
      {
        request: async () => {
          reads++
          return request()
        }
      },
      { retryCount: 0 }
    )
  })
  return {
    readVersion: () => client.readContract({ address: WALLET, abi: MyMultiSig as Abi, functionName: 'version' }),
    reads: () => reads
  }
}
const reporting = (version: string) =>
  chain(async () => encodeFunctionResult({ abi: MyMultiSig as Abi, functionName: 'version', result: version }))
const failing = () =>
  chain(async () => {
    throw new Error('fetch failed')
  })

const store = () => {
  const saved: MultiSig[] = []
  const added: MultiSig[] = []
  return {
    saved,
    added,
    claimed: new Set<string>(),
    save: async (w: MultiSig) => void saved.push(w),
    add: (w: MultiSig) => void added.push(w)
  }
}

const createFrom = (abi: Abi, node: ReturnType<typeof chain>, target = store(), timeoutMs?: number) =>
  saveCreatedMultiSig({
    wallet,
    eventVersion: extractMyMultiSigCreated([creationLog(abi)])!.contractVersion,
    readVersion: node.readVersion,
    fallbackVersion: FACTORY_VERSION,
    claimed: target.claimed,
    save: target.save,
    add: target.add,
    timeoutMs
  }).then(() => target)

const current = MyMultiSigFactory as Abi

describe('saving a created wallet', () => {
  it('saves the version the wallet reports', async () => {
    const { saved, added } = await createFrom(current, reporting('0.5.3'))
    expect(saved).toEqual([{ ...wallet, version: '0.5.3' }])
    expect(added).toEqual(saved)
  })

  it("falls back to the factory's version when the read fails, and still saves", async () => {
    const { saved, added } = await createFrom(current, failing())
    expect(saved).toEqual([{ ...wallet, version: FACTORY_VERSION }])
    expect(added).toEqual(saved)
  })

  it('does not wait for a read that never answers', async () => {
    const { saved } = await createFrom(current, chain(() => new Promise(() => undefined)), store(), 10)
    expect(saved.map((w) => w.version)).toEqual([FACTORY_VERSION])
  })

  it('keeps 0.0.2 for the legacy event without reading', async () => {
    const node = reporting('0.5.3')
    const { saved } = await createFrom(LegacyMyMultiSigCreatedEvent as unknown as Abi, node)
    expect(saved.map((w) => w.version)).toEqual(['0.0.2'])
    expect(node.reads()).toBe(0)
  })

  it('saves once when called again during the read', async () => {
    const node = reporting('0.5.3')
    const target = store()
    await Promise.all([createFrom(current, node, target), createFrom(current, node, target)])
    await createFrom(current, node, target)
    expect(target.saved).toHaveLength(1)
    expect(target.added).toHaveLength(1)
  })
})
