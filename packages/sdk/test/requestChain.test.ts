import { describe, expect, it, vi } from 'vitest'

import { MyMultiSigClient } from '../src/client'
import type { StoredRequest, WalletInfo } from '../src/types'

// Well-known anvil/hardhat dev key — never funded on a real network.
const KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'
const WALLET = '0x1111111111111111111111111111111111111111' as const
const SEPOLIA = 11155111
const POLYGON = 137

const storedRequest = (chainId?: unknown): StoredRequest => ({
  id: 'request-1',
  multiSigAddress: WALLET,
  request: {
    to: '0x2222222222222222222222222222222222222222',
    value: '1',
    data: '0x',
    txnGas: '35000',
    signatures: '0x',
    ...(chainId === undefined ? {} : { chainId: chainId as number })
  },
  description: 'test',
  submitter: '0x3333333333333333333333333333333333333333',
  signatures: [],
  ownerSigners: [],
  dateSubmitted: '0',
  dateExecuted: '',
  isActive: true,
  isExecuted: false,
  isCancelled: false,
  isConfirmed: false,
  isSuccessful: false,
  dateCancelled: '',
  cancelledBy: ''
})

const setup = (chainId?: unknown) => {
  const calls: string[] = []
  const impl = (async (url: string, init: RequestInit) => {
    calls.push(`${init.method ?? 'GET'} ${url}`)
    return new Response(JSON.stringify({ content: [storedRequest(chainId)] }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    })
  }) as unknown as typeof fetch
  const client = new MyMultiSigClient({ apiUrl: 'https://example.test', apiKey: 'mms_test', privateKey: KEY, fetch: impl })
  const account = client.account!
  const signTypedData = vi.spyOn(account, 'signTypedData')
  const signTransaction = vi.spyOn(account, 'signTransaction')
  const getWallet = vi.spyOn(client, 'getWallet').mockImplementation(async (id: number) => {
    const wallet: WalletInfo = {
      chainId: id,
      address: WALLET,
      name: 'Treasury',
      version: '0.5.2',
      threshold: 1,
      ownerCount: 1,
      nonce: 0n,
      owners: [account.address],
      walletType: 'simple',
      allowOnlyOwnerRequest: false
    }
    return wallet
  })
  return { client, calls, getWallet, signTypedData, signTransaction }
}

const ACTIONS = ['getRequestStatus', 'approveRequest', 'executeRequest'] as const

describe('a request belongs to the chain it records', () => {
  for (const action of ACTIONS) {
    it(`${action} refuses another chain, before signing or sending`, async () => {
      const { client, calls, getWallet, signTypedData, signTransaction } = setup(SEPOLIA)

      await expect(client[action](POLYGON, 'request-1')).rejects.toThrow(
        'Request request-1 belongs to Sepolia (chain 11155111), not chain 137.'
      )

      expect(getWallet).not.toHaveBeenCalled()
      expect(signTypedData).not.toHaveBeenCalled()
      expect(signTransaction).not.toHaveBeenCalled()
      expect(calls).toEqual(['GET https://example.test/api/multisig-requests/request-1'])
    })
  }

  it('names a chain the SDK does not know by its id', async () => {
    const { client } = setup(31337)
    await expect(client.getRequestStatus(SEPOLIA, 'request-1')).rejects.toThrow(
      'Request request-1 belongs to chain 31337, not chain 11155111.'
    )
  })

  it('refuses a recorded value that is not a chain id', async () => {
    const { client } = setup('sepolia')
    await expect(client.getRequestStatus(SEPOLIA, 'request-1')).rejects.toThrow('belongs to an unknown network')
  })

  it('reads a request on the chain it records', async () => {
    const { client } = setup(SEPOLIA)
    const status = await client.getRequestStatus(SEPOLIA, 'request-1')
    expect(status.wallet.chainId).toBe(SEPOLIA)
  })

  it('accepts a chain id recorded as a string', async () => {
    const { client } = setup(String(SEPOLIA))
    await expect(client.getRequestStatus(SEPOLIA, 'request-1')).resolves.toBeDefined()
  })

  for (const [label, recorded] of [
    ['no chainId', undefined],
    ['a null chainId', null]
  ] as const) {
    it(`keeps a request with ${label} usable`, async () => {
      const { client, signTypedData } = setup(recorded)
      await client.approveRequest(POLYGON, 'request-1')
      expect(signTypedData).toHaveBeenCalledOnce()
    })
  }
})
