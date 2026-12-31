// The EntryPoint v0.7 `getUserOpHash`, computed from the op it is asked about, so
// a test can tell whether two ops are the same one.
import { decodeFunctionData, encodeAbiParameters, keccak256, parseAbiParameters, toFunctionSelector } from 'viem'
import type { AbiFunction, Hex } from 'viem'
import { sepolia } from 'viem/chains'

import { EntryPointAbi } from '../constants/abi/entryPoint'
import type { PackedUserOp } from '../utils/userOp'
import type { MockChain } from './mockChain'

export const userOpHashOf = (op: Omit<PackedUserOp, 'signature'>, entryPoint: Hex): Hex => {
  const packed = keccak256(
    encodeAbiParameters(parseAbiParameters('address, uint256, bytes32, bytes32, bytes32, uint256, bytes32, bytes32'), [
      op.sender,
      op.nonce,
      keccak256(op.initCode),
      keccak256(op.callData),
      op.accountGasLimits,
      op.preVerificationGas,
      op.gasFees,
      keccak256(op.paymasterAndData)
    ])
  )
  return keccak256(
    encodeAbiParameters(parseAbiParameters('bytes32, address, uint256'), [packed, entryPoint, BigInt(sepolia.id)])
  )
}

export const answerUserOpHash = (chain: MockChain, entryPoint: Hex) => {
  const item = EntryPointAbi.find((i) => i.type === 'function' && i.name === 'getUserOpHash') as unknown as AbiFunction
  chain.reads.set(toFunctionSelector(item), (data) => {
    const [op] = decodeFunctionData({ abi: [item], data }).args as unknown as [PackedUserOp]
    return userOpHashOf(op, entryPoint)
  })
}
