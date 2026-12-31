// An unpacked JSON-RPC UserOp as viem types it, so a test can pack it again with
// viem's own `toPackedUserOperation`, the way a bundler does.
import type { UserOperation } from 'viem/account-abstraction'

import type { RpcUserOp } from '../utils/userOpRpc'

export const fromRpc = (op: RpcUserOp): UserOperation<'0.7'> => {
  const number = (value: string | undefined) => (value == null ? undefined : BigInt(value))
  return {
    ...op,
    nonce: BigInt(op.nonce),
    callGasLimit: BigInt(op.callGasLimit),
    verificationGasLimit: BigInt(op.verificationGasLimit),
    preVerificationGas: BigInt(op.preVerificationGas),
    maxFeePerGas: BigInt(op.maxFeePerGas),
    maxPriorityFeePerGas: BigInt(op.maxPriorityFeePerGas),
    paymasterVerificationGasLimit: number(op.paymasterVerificationGasLimit),
    paymasterPostOpGasLimit: number(op.paymasterPostOpGasLimit)
  }
}
