import { useChainId, useChains, useReadContract } from 'wagmi'
import MyMultiSig from 'mymultisig-contract/abi/MyMultiSig.json'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'
import { JsonFragment } from '@ethersproject/abi'
import { buildExecTransactionCall } from '@mymultisig/protocol'

import { MultiSigExecTransactionArgs, MultiSigTransactionRequest } from '../models/MultiSigs'
import { useNotification } from './notifications'
import useFinalizeTransaction from './useFinalizeTransaction'
import useWalletType from './useWalletType'
import useRecordExecution from './useRecordExecution'
import { isOnOtherChain } from '../utils/requestChain'

const useExecTransaction = (
  args: MultiSigExecTransactionArgs,
  multiSigAddress: `0x${string}`,
  existingRequest: MultiSigTransactionRequest,
  existingRequestId: string
) => {
  const chainId = useChainId()
  const chains = useChains()
  const chain = chains.find((c) => c.id === chainId)
  const { notificationInfo, notificationError, notificationSuccess } = useNotification()
  const { walletType, status: walletTypeStatus, retry: retryWalletType } = useWalletType(multiSigAddress)
  const { data: versionData } = useReadContract({
    chainId: chain?.id,
    address: multiSigAddress,
    abi: MyMultiSig,
    functionName: 'version',
    query: { enabled: multiSigAddress !== '0x' }
  })
  const walletVersion = versionData != null ? String(versionData) : undefined
  const isExtended = walletType === 'extended'
  // The overload per wallet generation lives in the shared protocol module so
  // agent tooling (SDK, MCP server, CLI) executes the exact same call.
  const execCall = buildExecTransactionCall({ args, walletVersion, isExtended })
  const config = {
    chainId: chain?.id,
    address: multiSigAddress,
    abi: execCall.abi as unknown as JsonFragment[],
    functionName: execCall.functionName,
    args: execCall.args
  }
  // The right overload is only known once the wallet's version and type have
  // been read; block execution until then rather than sending a call the
  // wallet would reject.
  const overloadReady = versionData != null && walletType != null
  const otherChain = isOnOtherChain(existingRequest, chain?.id)
  const preparationError = null
  const preparationIsError = false
  const {
    data,
    error,
    isError,
    isPending,
    isSuccess,
    writeContract,
    writeContractAsync,
    reset,
    status,
    dataFinal,
    isFinal,
    failure,
    receiptUnread
  } = useFinalizeTransaction(config, notificationInfo, notificationSuccess, notificationError, otherChain)

  useRecordExecution(multiSigAddress, existingRequest, existingRequestId, isFinal, dataFinal)

  return {
    data,
    preparationError,
    preparationIsError,
    error,
    isError,
    isPending,
    isSuccess,
    writeContract: () => {
      if (overloadReady) writeContract()
    },
    writeContractAsync: async () => {
      if (!overloadReady) throw new Error('The wallet version and type are not known yet.')
      return writeContractAsync()
    },
    walletTypeStatus,
    retryWalletType,
    isReady: overloadReady && !otherChain,
    reset,
    status,
    dataFinal,
    isFinal,
    failure,
    receiptUnread
  }
}

export default useExecTransaction
