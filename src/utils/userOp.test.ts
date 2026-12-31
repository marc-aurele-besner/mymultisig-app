// Run with `bun test src/utils/userOp.test.ts`.
import { DEFAULT_USEROP_GAS, buildPackedUserOp, unpackAccountGasLimits, userOpFromJson, userOpToJson } from './userOp'

const op = buildPackedUserOp({
  sender: '0x1111111111111111111111111111111111111111',
  nonce: 1n,
  callData: '0xb61d27f6',
  gas: DEFAULT_USEROP_GAS,
  // A paymaster address with leading zero bytes, as some deployed ones have.
  paymasterAndData: `0x00000000000000${'39'.repeat(13)}`
})

it('packs both gas limits', () => {
  expect(unpackAccountGasLimits(op.accountGasLimits)).toEqual({
    verificationGasLimit: 180000n,
    callGasLimit: 200000n
  })
})

it('gives the same op back after storage', () => {
  expect(userOpFromJson(userOpToJson(op))).toEqual(op)
})
