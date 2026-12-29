import { rowToMultiSigRequest } from './mappers'
import type { MultisigRequestRow } from './schema'

const row = (signatures: string[]) =>
  ({
    signatures,
    ownerSigners: [],
    request: { to: '0xabc', value: '0', data: '0x', txnGas: '50000', signatures: '0xblob' }
  }) as unknown as MultisigRequestRow

describe('rowToMultiSigRequest', () => {
  it('serves the stored blob with the signatures it was built from', () => {
    expect(rowToMultiSigRequest(row(['0xsig'])).request.signatures).toBe('0xblob')
  })

  it('drops the blob a reset left behind', () => {
    const { request } = rowToMultiSigRequest(row([]))
    expect(request.signatures).toBe('')
    expect(request.to).toBe('0xabc')
  })
})
