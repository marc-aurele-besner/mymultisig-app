import { size, slice, toHex, type Hex } from 'viem'

import { PackedUserOp, unpackAccountGasLimits, unpackGasFees } from './userOp'

// Bundlers and paymasters take a v0.7 UserOperation unpacked (ERC-7769,
// ERC-7677); the EntryPoint takes it packed. The app signs, hashes and stores
// the packed form, so convert only in the JSON-RPC clients. The bundler packs it
// again, and has to get back the same bytes or the signatures no longer match.

export type RpcUserOp = {
  sender: Hex
  nonce: Hex
  factory?: Hex
  factoryData?: Hex
  callData: Hex
  callGasLimit: Hex
  verificationGasLimit: Hex
  preVerificationGas: Hex
  maxFeePerGas: Hex
  maxPriorityFeePerGas: Hex
  paymaster?: Hex
  paymasterVerificationGasLimit?: Hex
  paymasterPostOpGasLimit?: Hex
  paymasterData?: Hex
  signature: Hex
}

// initCode is `factory (20) ‖ factoryData`; both fields are sent, or neither.
const factoryFields = (initCode: Hex) => {
  if (initCode === '0x') return {}
  if (size(initCode) < 20) throw new Error('initCode is too short to hold a factory address')
  return {
    factory: slice(initCode, 0, 20),
    factoryData: size(initCode) > 20 ? slice(initCode, 20) : ('0x' as const)
  }
}

// paymasterAndData is `paymaster (20) ‖ verification gas (16) ‖ postOp gas (16) ‖
// data`; all four fields are sent, or none.
const paymasterFields = (paymasterAndData: Hex) => {
  if (paymasterAndData === '0x') return {}
  if (size(paymasterAndData) < 52) throw new Error('paymasterAndData is too short to hold its gas limits')
  return {
    paymaster: slice(paymasterAndData, 0, 20),
    paymasterVerificationGasLimit: toHex(BigInt(slice(paymasterAndData, 20, 36))),
    paymasterPostOpGasLimit: toHex(BigInt(slice(paymasterAndData, 36, 52))),
    paymasterData: size(paymasterAndData) > 52 ? slice(paymasterAndData, 52) : ('0x' as const)
  }
}

export const toRpcUserOp = (op: PackedUserOp): RpcUserOp => {
  const { verificationGasLimit, callGasLimit } = unpackAccountGasLimits(op.accountGasLimits)
  const { maxPriorityFeePerGas, maxFeePerGas } = unpackGasFees(op.gasFees)
  return {
    sender: op.sender,
    nonce: toHex(op.nonce),
    ...factoryFields(op.initCode),
    callData: op.callData,
    callGasLimit: toHex(callGasLimit),
    verificationGasLimit: toHex(verificationGasLimit),
    preVerificationGas: toHex(op.preVerificationGas),
    maxFeePerGas: toHex(maxFeePerGas),
    maxPriorityFeePerGas: toHex(maxPriorityFeePerGas),
    ...paymasterFields(op.paymasterAndData),
    signature: op.signature
  }
}
