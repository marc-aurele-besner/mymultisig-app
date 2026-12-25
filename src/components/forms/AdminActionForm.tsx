import React, { useEffect, useState } from 'react'
import { useAccount, useChainId, useChains, usePublicClient } from 'wagmi'
import { parseAbi, type Abi } from 'viem'
import { takesPrevOwner, withOwnerCalls } from '@mymultisig/protocol'
import MyMultiSig from 'mymultisig-contract/abi/MyMultiSig.json'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'

import TextInput from '../inputs/TextInput'
import AddressBookInput from '../inputs/AddressBookInput'
import DurationInput from '../inputs/DurationInput'
import EthersInput from '../inputs/EthersInput'
import HexSelectorInput from '../inputs/HexSelectorInput'
import SignRequest from '../buttons/SignRequest'
import UnknownModuleOverride from '../common/UnknownModuleOverride'
import useMultiSigDetails from '../../hooks/useMultiSigDetails'
import useWalletType from '../../hooks/useWalletType'
import useAdvancedFeatures from '../../hooks/useAdvancedFeatures'
import useModuleAck from '../../hooks/useModuleAck'
import {
  adminActionsFor,
  buildAdminRequest,
  validateAdminAction,
  isLockedOutByAllowlist,
  canRemoveGuard,
  ALLOWLIST_LOCKOUT_MESSAGE,
  ADMIN_ACTION_GROUPS,
  AdminActionContext,
  AdminRequest
} from '../../utils/adminActions'
import { isKnownModule } from '../../utils/moduleSafety'

interface AdminActionFormProps {
  multiSigAddress: `0x${string}`
}

const DEFAULT_ADMIN_GAS = '75000'
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'
const GUARD_ABI = parseAbi(['function checkTransaction(address to, uint256 value, bytes data)'])

// First-class owners/threshold management: picks an onlyThis function, encodes
// the self-call, and hands it to the regular sign -> execute request pipeline.
// Actions are grouped by concern; selecting one expands its form inline.
const AdminActionForm: React.FC<AdminActionFormProps> = ({ multiSigAddress }) => {
  const { address } = useAccount()
  const chainId = useChainId()
  const chains = useChains()
  const chain = chains.find((c) => c.id === chainId)
  const nativeSymbol = chain?.nativeCurrency.symbol ?? 'ETH'
  const { multiSigDetails, onChainOwners } = useMultiSigDetails(multiSigAddress, address ?? '0x')
  const { walletType } = useWalletType(multiSigAddress)
  const { supportsAdvanced, allowedTargetsEnabled, selfAllowedTarget } = useAdvancedFeatures(multiSigAddress)
  const [actionId, setActionId] = useState<string>('')
  const [values, setValues] = useState<Record<string, string>>({})

  const publicClient = usePublicClient()
  const [guardWarning, setGuardWarning] = useState<string | null>(null)

  const actions = adminActionsFor(walletType, multiSigDetails?.version)
  const action = actions.find((a) => a.id === actionId)

  // Wallet ABIs HexSelectorInput can name for the user. The base wallet covers
  // every wallet; the Extended ABIs add the 0.5.0-only surface that the
  // timelock-sensitive-selector action is most likely to flip on.
  const ownerCallShape = takesPrevOwner(multiSigDetails?.version) ? 'prevOwner' : 'owner'
  const walletAbis: Abi[] = (
    walletType === 'extended' ? [MyMultiSigExtended as Abi, MyMultiSig as Abi] : [MyMultiSig as Abi]
  ).map((walletAbi) => withOwnerCalls(walletAbi, ownerCallShape))

  // A well-formed, non-zero module address the app does not know on this chain.
  const typedModule = action?.id === 'enableModule' ? (values.module ?? '') : ''
  const unknownModules =
    /^0x[a-fA-F0-9]{40}$/.test(typedModule) && typedModule !== ZERO_ADDRESS && !isKnownModule(chainId, typedModule)
      ? [typedModule]
      : []
  const moduleOverride = useModuleAck(chainId, multiSigAddress, unknownModules)

  const details: AdminActionContext = {
    chainId,
    moduleAck: moduleOverride.ack,
    threshold: multiSigDetails?.threshold ?? 1,
    ownerCount: multiSigDetails?.ownerCount ?? 1,
    walletAddress: multiSigAddress,
    allowlistEnabled: supportsAdvanced ? allowedTargetsEnabled : undefined,
    selfAllowed: supportsAdvanced ? selfAllowedTarget : undefined,
    walletVersion: multiSigDetails?.version,
    owners: onChainOwners
  }
  const lockedOut = isLockedOutByAllowlist(details)
  const validationError = action ? validateAdminAction(action, values, details) : null
  const fieldsFilled = action ? action.fields.every((f) => f.kind === 'boolean' || (values[f.key] ?? '') !== '') : false
  const ready = action != null && fieldsFilled && validationError == null

  // setGuard dry-run: simulate checkTransaction on the proposed guard, as the
  // wallet, with a plain value-0 call. A revert (or a non-contract address)
  // means the guard would block the wallet; warn, but do not block the proposal.
  const removable = canRemoveGuard(multiSigDetails?.version)
  const proposedGuard = action?.id === 'setGuard' && ready ? values.guard : null
  useEffect(() => {
    setGuardWarning(null)
    if (!proposedGuard || proposedGuard.toLowerCase() === ZERO_ADDRESS || !publicClient) return
    let cancelled = false
    const run = async () => {
      try {
        const code = await publicClient.getCode({ address: proposedGuard as `0x${string}` })
        if (!code || code === '0x') {
          if (!cancelled) setGuardWarning('No contract found at this address: if the wallet sets it, every transaction will revert.' + (removable ? '' : ' This wallet version cannot undo that.'))
          return
        }
        await publicClient.simulateContract({
          address: proposedGuard as `0x${string}`,
          abi: GUARD_ABI,
          functionName: 'checkTransaction',
          args: [multiSigAddress, BigInt(0), '0x'],
          account: multiSigAddress
        })
      } catch {
        if (!cancelled)
          setGuardWarning(
            removable
              ? 'This guard reverted on a dry-run checkTransaction call from the wallet. If it always reverts it will block every transaction, though setGuard can still remove it.'
              : 'This guard reverted on a dry-run checkTransaction call from the wallet. If it always reverts it will block every transaction, and this wallet version cannot undo that: the wallet would be locked for good.'
          )
      }
    }
    void run()
    return () => {
      cancelled = true
    }
  }, [proposedGuard, publicClient, multiSigAddress, removable])

  let request: AdminRequest | null = null
  if (ready && action) {
    try {
      request = buildAdminRequest(action, values, details)
    } catch {
      request = null
    }
  }

  const handleSelect = (id: string) => {
    if (id === actionId) {
      setActionId('')
      return
    }
    setActionId(id)
    const next = actions.find((a) => a.id === id)
    const defaults: Record<string, string> = {}
    next?.fields.forEach((f) => {
      if (f.kind === 'boolean') defaults[f.key] = 'false'
    })
    setValues(defaults)
  }

  const groupContext = (groupId: string): string | null => {
    if (multiSigDetails == null) return null
    switch (groupId) {
      case 'owners':
        return `${multiSigDetails.ownerCount} owner${multiSigDetails.ownerCount === 1 ? '' : 's'}`
      case 'policy':
        return `Currently ${multiSigDetails.threshold} of ${multiSigDetails.ownerCount} signatures`
      case 'nonce':
        return `Current nonce: ${multiSigDetails.nonce}`
      default:
        return null
    }
  }

  return (
    <div className='flex w-full flex-col gap-1 rounded-xl border border-border bg-card p-5'>
      <div className='pb-2'>
        <h3 className='text-base font-semibold text-foreground'>Owner & wallet administration</h3>
        <p className='text-sm text-muted-foreground'>
          These operations are multisig transactions: they still need {details.threshold} owner signature
          {details.threshold > 1 ? 's' : ''} before they execute.
        </p>
        {lockedOut && (
          <p className='mt-2 rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive'>
            {ALLOWLIST_LOCKOUT_MESSAGE}
          </p>
        )}
      </div>

      {ADMIN_ACTION_GROUPS.map((group) => {
        const groupActions = actions.filter((a) => a.group === group.id)
        if (groupActions.length === 0) return null
        const context = groupContext(group.id)
        return (
          <div key={group.id} className='flex flex-col gap-2.5 border-t border-border py-4 last:pb-0'>
            <div className='flex flex-wrap items-baseline justify-between gap-2'>
              <div className='flex flex-col'>
                <span className='text-sm font-semibold text-foreground'>{group.label}</span>
                <span className='text-xs text-muted-foreground'>{group.hint}</span>
              </div>
              {context != null && (
                <span className='rounded-full bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground'>{context}</span>
              )}
            </div>
            <div className='flex flex-wrap gap-2'>
              {groupActions.map((a) => (
                <Button
                  key={a.id}
                  size='sm'
                  variant={actionId === a.id ? 'default' : 'outline'}
                  className={cn('rounded-full', a.danger && actionId !== a.id && 'border-destructive/50 text-destructive')}
                  onClick={() => handleSelect(a.id)}
                >
                  {a.danger ? '⚠ ' : ''}
                  {a.label}
                </Button>
              ))}
            </div>

            {action != null && action.group === group.id && (
              <div className='mt-1 flex flex-col gap-3 rounded-lg bg-muted/30 p-3'>
                <p className={`text-sm ${action.danger ? 'text-destructive' : 'text-muted-foreground'}`}>
                  {action.hintFor?.(details) ?? action.hint}
                </p>
                {action.fields.map((field) =>
                  field.kind === 'boolean' ? (
                    <div key={field.key} className='flex items-center gap-3'>
                      <Switch
                        checked={values[field.key] === 'true'}
                        onCheckedChange={(checked) => setValues({ ...values, [field.key]: String(checked) })}
                      />
                      <span className='text-sm text-foreground'>{field.label}</span>
                    </div>
                  ) : field.kind === 'address' ? (
                    <div key={field.key} className='flex flex-col gap-1'>
                      <span className='text-sm font-semibold text-foreground'>{field.label}</span>
                      <AddressBookInput
                        placeholder={field.placeholder ?? `${field.label} address (0x...)`}
                        allowSave
                        value={values[field.key] ?? ''}
                        onChange={(next) => setValues({ ...values, [field.key]: next })}
                      />
                    </div>
                  ) : field.kind === 'duration' ? (
                    <div key={field.key} className='flex flex-col gap-1'>
                      <span className='text-sm font-semibold text-foreground'>{field.label}</span>
                      <DurationInput
                        value={values[field.key] ?? ''}
                        minSeconds={field.minSeconds}
                        onChange={(next) => setValues({ ...values, [field.key]: next })}
                      />
                    </div>
                  ) : field.kind === 'ethers' ? (
                    <div key={field.key} className='flex flex-col gap-1'>
                      <span className='text-sm font-semibold text-foreground'>{field.label}</span>
                      <EthersInput
                        symbol={nativeSymbol}
                        value={values[field.key] ?? ''}
                        onChange={(next) => setValues({ ...values, [field.key]: next })}
                      />
                    </div>
                  ) : field.kind === 'selector' ? (
                    <div key={field.key} className='flex flex-col gap-1'>
                      <span className='text-sm font-semibold text-foreground'>{field.label}</span>
                      <HexSelectorInput
                        abis={walletAbis}
                        value={values[field.key] ?? ''}
                        onChange={(next) => setValues({ ...values, [field.key]: next })}
                      />
                    </div>
                  ) : (
                    <div key={field.key} className='flex flex-col gap-1'>
                      <span className='text-sm font-semibold text-foreground'>{field.label}</span>
                      <TextInput
                        placeholder={field.placeholder ?? field.label}
                        value={values[field.key] ?? ''}
                        onChange={(e) => setValues({ ...values, [field.key]: e.target.value })}
                      />
                    </div>
                  )
                )}
                {unknownModules.length > 0 && (
                  <UnknownModuleOverride
                    modules={unknownModules}
                    checked={moduleOverride.checked}
                    onChange={moduleOverride.setChecked}
                  />
                )}
                {fieldsFilled && validationError != null && (
                  <p className='text-sm text-destructive'>{validationError}</p>
                )}
                {guardWarning != null && <p className='text-sm text-destructive'>{guardWarning}</p>}
                {ready && request != null && (
                  <SignRequest
                    multiSigAddress={multiSigAddress}
                    description={request.description}
                    args={{
                      to: multiSigAddress,
                      value: '0',
                      data: request.data,
                      txnGas: request.txnGas ?? DEFAULT_ADMIN_GAS,
                      signatures: ''
                    }}
                  />
                )}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

export default AdminActionForm
