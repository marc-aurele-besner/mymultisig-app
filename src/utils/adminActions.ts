import { encodeFunctionData, decodeFunctionData, Abi } from 'viem'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import { MultiSig, WalletType } from '../models/MultiSigs'
import { resolveOwnerCalls, takesPrevOwner, withOwnerCalls } from '@mymultisig/protocol'
import { gteVersion, hasUnrestrictedAllowance } from './contractVersions'
import { UNKNOWN_MODULE_MESSAGE, isKnownModule, moduleAckToken } from './moduleSafety'

// Every admin operation is an onlyThis function: the multisig calls itself, so
// these are encoded as self-call requests and go through the normal
// sign -> execute pipeline.

// Owner calls in their owner-only form (what wallets before 0.5.3 take);
// resolveOwnerCalls adds prevOwner for the newer ones.
const abi = withOwnerCalls(MyMultiSigExtended as Abi, 'owner')
const decodeAbi = withOwnerCalls(MyMultiSigExtended as Abi, 'both')

// 'duration' / 'ethers' / 'selector' are friendly variants of the raw
// 'seconds' / 'wei' / 'bytes4' inputs — the AdminActionForm renders them as
// human-friendly widgets (days/hours/minutes, ETH, named function dropdown)
// and keeps a "raw units" toggle so power users still get the granular value.
// Downstream validation/buildArgs continue to receive the raw string (seconds,
// wei, 0x…), so the contract arg path is untouched.
export type AdminFieldKind =
  | 'address'
  | 'number'
  | 'boolean'
  | 'seconds'
  | 'bytes4'
  | 'wei'
  | 'duration'
  | 'ethers'
  | 'selector'

export type AdminField = {
  key: string
  label: string
  placeholder?: string
  kind: AdminFieldKind
  // For the duration family: a non-binding display of the contract minimum
  // (e.g. 7-day floor for inactivity delegation); surfaced as friendly text.
  minSeconds?: bigint
}

export type AdminActionGroup =
  | 'owners'
  | 'policy'
  | 'nonce'
  | 'delegation'
  | 'timelock'
  | 'security'
  | 'allowance'
  | 'modules'

export const ADMIN_ACTION_GROUPS: { id: AdminActionGroup; label: string; hint: string }[] = [
  { id: 'owners', label: 'Owners', hint: 'Manage who can sign for this wallet.' },
  {
    id: 'policy',
    label: 'Threshold & policy',
    hint: 'Control how many signatures execute a transaction and who can propose.'
  },
  { id: 'nonce', label: 'Nonce management', hint: 'Invalidate pending or pre-signed requests.' },
  { id: 'delegation', label: 'Inactivity delegation', hint: 'Plan owner-seat recovery if an owner goes inactive.' },
  { id: 'timelock', label: 'Timelock', hint: 'Delay sensitive operations behind a schedule-then-execute window.' },
  {
    id: 'security',
    label: 'Guard & allowlist',
    hint: 'Screen every transaction through a guard contract or a target allowlist.'
  },
  {
    id: 'allowance',
    label: 'Spending allowances',
    hint: 'Let a single owner spend up to a daily cap without collecting signatures.'
  },
  { id: 'modules', label: 'Modules', hint: 'Plugins that can act for the wallet without owner signatures.' }
]

// What the form knows about the wallet when validating/encoding an action.
// The allowlist fields are undefined until read (or on wallets without the
// 0.5.0 surface).
export type AdminActionContext = {
  threshold: number
  ownerCount: number
  walletAddress?: string
  allowlistEnabled?: boolean
  // allowedTargets(walletAddress): every admin action is a self-call, so with
  // the allowlist on the wallet must allow itself or it is locked out.
  selfAllowed?: boolean
  // Deployed wallet version (e.g. '0.5.0'); gates the version-specific rules.
  walletVersion?: string
  // getOwners() in on-chain order; needed for prevOwner on 0.5.3 wallets.
  owners?: readonly string[]
  // The wallet's chain; picks the known module list.
  chainId?: number
  // moduleAckToken() of the module the user acknowledged enabling although it
  // is not known; '' or undefined when the override is not ticked.
  moduleAck?: string
}

export type AdminRequest = {
  data: `0x${string}`
  description: string
  // Overrides the form's default gas cap (e.g. for a batch of self-calls).
  txnGas?: string
}

export type AdminActionDefinition = {
  id: string
  label: string
  // 'both' = exists on MyMultiSig and MyMultiSigExtended
  availableOn: 'both' | 'extended'
  // Only offered when the deployed wallet reports at least this version
  // (0.5.0 added the timelock/guard/allowance/module surface).
  minWalletVersion?: string
  group: AdminActionGroup
  danger?: boolean
  hint: string
  // Optional version-aware hint; the form prefers it over `hint`.
  hintFor?: (details: AdminActionContext) => string
  fields: AdminField[]
  describe: (values: Record<string, string>) => string
  buildArgs: (values: Record<string, string>) => unknown[]
  validate: (values: Record<string, string>, details: AdminActionContext) => string | null
  // Custom request builder when a single self-call to `id` is not enough.
  build?: (values: Record<string, string>, details: AdminActionContext) => AdminRequest
}

const isAddress = (value: string) => /^0x[a-fA-F0-9]{40}$/.test(value)
const isUint = (value: string) => /^\d+$/.test(value)
const isBytes4 = (value: string) => /^0x[a-fA-F0-9]{8}$/.test(value)
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'
const sameAddress = (a?: string, b?: string) => a != null && b != null && a.toLowerCase() === b.toLowerCase()

// removeOwner / replaceOwner changed shape in 0.5.3: don't encode until the
// version is known, and on those wallets until the owner list is too.
const ownerListError = (ctx: AdminActionContext, owner: string): string | null => {
  if (ctx.walletVersion == null) return 'Reading the wallet version…'
  if (!takesPrevOwner(ctx.walletVersion)) return null
  if (ctx.owners == null) return 'Reading the current owners…'
  return ctx.owners.some((o) => sameAddress(o, owner)) ? null : `${owner} is not an owner of this wallet`
}

const ownerChangeRequest = (
  functionName: 'removeOwner' | 'replaceOwner',
  args: string[],
  description: string,
  ctx: AdminActionContext
): AdminRequest => {
  const data = encodeFunctionData({ abi, functionName, args })
  const wallet = ctx.walletAddress ?? ZERO_ADDRESS
  const [resolved] = resolveOwnerCalls({
    version: ctx.walletVersion,
    wallet,
    owners: ctx.owners,
    calls: [{ to: wallet, data }]
  })
  return { data: resolved, description }
}

// Deployed 0.5.0 wallets check the target allowlist on every exec path,
// including calls to the wallet itself. Once the allowlist is on without the
// wallet on it, every onlyThis function (disableAllowlist, setAllowedTarget,
// owner and threshold changes, ...) reverts TargetNotAllowed(wallet) forever.
export const isLockedOutByAllowlist = (ctx: AdminActionContext) =>
  ctx.allowlistEnabled === true && ctx.selfAllowed === false

export const ALLOWLIST_LOCKOUT_MESSAGE =
  'The target allowlist is on but does not include this wallet, so the wallet can no longer call its own admin functions. This request would revert with TargetNotAllowed.'

// Gas cap per inner setAllowedTarget call in the bundled batch (two cold
// SSTOREs at most) and for the outer multiRequestStrict call.
const ALLOWLIST_INNER_GAS = 60000n
const ALLOWLIST_BATCH_GAS = '160000'

// True when allowing `target` would switch the allowlist on (or keep it on)
// without the wallet itself being allowed.
export const needsSelfAllowlisting = (values: Record<string, string>, ctx: AdminActionContext) =>
  values.allowed === 'true' && !sameAddress(values.target, ctx.walletAddress) && ctx.selfAllowed !== true

// First published wallet release where the setGuard self-call skips the guard
// pre-check (mymultisig-contract#324), so a reverting guard can be removed.
// null until a release containing the fix is published and the
// mymultisig-contract dependency is bumped to it: while null, no wallet is
// treated as able to remove a guard, the zero address stays rejected and the
// "can always be removed" wording is never shown. Set it to that release's
// version (not a guess) when bumping the dependency.
export const GUARD_REMOVABLE_FROM_VERSION: string | null = null
export const canRemoveGuard = (walletVersion?: string) =>
  GUARD_REMOVABLE_FROM_VERSION != null && gteVersion(walletVersion, GUARD_REMOVABLE_FROM_VERSION)

export const ADMIN_ACTIONS: AdminActionDefinition[] = [
  {
    id: 'addOwner',
    group: 'owners',
    label: 'Add owner',
    availableOn: 'both',
    hint: 'Adds a new owner. The threshold stays unchanged, so the new owner immediately counts toward it.',
    fields: [{ key: 'owner', label: 'New owner', placeholder: 'Owner address (0x...)', kind: 'address' }],
    describe: (v) => `Add owner ${v.owner}`,
    buildArgs: (v) => [v.owner],
    validate: (v) => (isAddress(v.owner) ? null : 'Enter a valid owner address')
  },
  {
    id: 'removeOwner',
    group: 'owners',
    label: 'Remove owner',
    availableOn: 'both',
    hint: 'Removes an owner. Blocked if it would leave fewer owners than the threshold.',
    fields: [{ key: 'owner', label: 'Owner to remove', placeholder: 'Owner address (0x...)', kind: 'address' }],
    describe: (v) => `Remove owner ${v.owner}`,
    buildArgs: (v) => [v.owner],
    validate: (v, d) => {
      if (!isAddress(v.owner)) return 'Enter a valid owner address'
      if (d.ownerCount - 1 < d.threshold)
        return `Removing an owner would leave ${d.ownerCount - 1} owners below the threshold of ${d.threshold}. Lower the threshold first.`
      return ownerListError(d, v.owner)
    },
    build: (v, d) => ownerChangeRequest('removeOwner', [v.owner], `Remove owner ${v.owner}`, d)
  },
  {
    id: 'replaceOwner',
    group: 'owners',
    label: 'Replace owner',
    availableOn: 'both',
    hint: 'Swaps an existing owner for a new address in a single operation.',
    fields: [
      { key: 'oldOwner', label: 'Current owner', placeholder: 'Old owner address (0x...)', kind: 'address' },
      { key: 'newOwner', label: 'New owner', placeholder: 'New owner address (0x...)', kind: 'address' }
    ],
    describe: (v) => `Replace owner ${v.oldOwner} with ${v.newOwner}`,
    buildArgs: (v) => [v.oldOwner, v.newOwner],
    validate: (v, d) => {
      if (!isAddress(v.oldOwner) || !isAddress(v.newOwner)) return 'Enter valid owner addresses'
      if (v.oldOwner.toLowerCase() === v.newOwner.toLowerCase()) return 'The new owner must differ from the old owner'
      return ownerListError(d, v.oldOwner)
    },
    build: (v, d) =>
      ownerChangeRequest(
        'replaceOwner',
        [v.oldOwner, v.newOwner],
        `Replace owner ${v.oldOwner} with ${v.newOwner}`,
        d
      )
  },
  {
    id: 'changeThreshold',
    group: 'policy',
    label: 'Change threshold',
    availableOn: 'both',
    hint: 'Changes how many owner signatures a transaction needs.',
    fields: [{ key: 'threshold', label: 'New threshold', placeholder: 'e.g. 2', kind: 'number' }],
    describe: (v) => `Change signature threshold to ${v.threshold}`,
    buildArgs: (v) => [Number(v.threshold)],
    validate: (v, d) => {
      if (!isUint(v.threshold)) return 'Enter a numeric threshold'
      const t = Number(v.threshold)
      if (t < 1 || t > d.ownerCount) return `Threshold must be between 1 and ${d.ownerCount} (current owner count)`
      return null
    }
  },
  {
    id: 'incrementNonce',
    group: 'nonce',
    label: 'Skip current nonce',
    availableOn: 'both',
    danger: true,
    hint: 'Bumps the transaction nonce, invalidating every pending request signed against the current nonce.',
    fields: [],
    describe: () => 'Increment the nonce (invalidate pending requests)',
    buildArgs: () => [],
    validate: () => null
  },
  {
    id: 'setOnlyOwnerRequest',
    group: 'policy',
    label: 'Owner-only requests',
    availableOn: 'extended',
    hint: 'When enabled, integrations should refuse transaction requests from non-owners.',
    fields: [{ key: 'enabled', label: 'Only owners can create requests', kind: 'boolean' }],
    describe: (v) => `${v.enabled === 'true' ? 'Enable' : 'Disable'} owner-only requests`,
    buildArgs: (v) => [v.enabled === 'true'],
    validate: () => null
  },
  {
    id: 'setRequireTxSuccess',
    group: 'policy',
    label: 'Require inner-call success',
    availableOn: 'both',
    minWalletVersion: '0.5.0',
    hint: 'When enabled, an inner call that fails without revert data reverts the whole execution and preserves the nonce, instead of emitting TxFailure and consuming it. Calls failing with revert data always revert the execution.',
    fields: [{ key: 'required', label: 'Revert when the inner call fails', kind: 'boolean' }],
    describe: (v) => `${v.required === 'true' ? 'Require' : 'Stop requiring'} inner-call success`,
    buildArgs: (v) => [v.required === 'true'],
    validate: () => null
  },
  {
    id: 'markNonceAsUsed',
    group: 'nonce',
    label: 'Burn a nonce',
    availableOn: 'extended',
    danger: true,
    hint: 'Permanently invalidates a nonce, cancelling any transaction (including pre-signed future ones) bound to it.',
    fields: [{ key: 'nonce', label: 'Nonce to burn', placeholder: 'e.g. 7', kind: 'number' }],
    describe: (v) => `Burn nonce ${v.nonce} (cancel all requests bound to it)`,
    buildArgs: (v) => [BigInt(v.nonce)],
    validate: (v) => (isUint(v.nonce) ? null : 'Enter a numeric nonce')
  },
  {
    id: 'setTransferInactiveOwnershipAfter',
    group: 'delegation',
    label: 'Minimum inactivity window',
    availableOn: 'extended',
    hint: 'Sets the minimum inactivity period (at least 7 days) before a delegatee can take over an owner seat.',
    fields: [
      {
        key: 'seconds',
        label: 'Inactivity window',
        kind: 'duration',
        minSeconds: 7n * 24n * 60n * 60n
      }
    ],
    describe: (v) => `Set minimum inactivity window to ${v.seconds} seconds`,
    buildArgs: (v) => [BigInt(v.seconds)],
    validate: (v) => {
      if (!isUint(v.seconds)) return 'Enter a duration in seconds'
      if (Number(v.seconds) < 7 * 24 * 60 * 60) return 'The contract requires at least 7 days (604800 seconds)'
      return null
    }
  },
  {
    id: 'setOwnerSettings',
    group: 'delegation',
    label: 'Delegate an owner seat',
    availableOn: 'extended',
    hint: 'Names a delegatee who can take over this owner seat after the inactivity window elapses.',
    fields: [
      { key: 'owner', label: 'Owner', placeholder: 'Owner address (0x...)', kind: 'address' },
      {
        key: 'seconds',
        label: 'Inactivity window',
        kind: 'duration'
      },
      { key: 'delegatee', label: 'Delegatee', placeholder: 'Delegatee address (0x...)', kind: 'address' }
    ],
    describe: (v) => `Delegate seat of ${v.owner} to ${v.delegatee} after ${v.seconds}s of inactivity`,
    buildArgs: (v) => [v.owner, BigInt(v.seconds), v.delegatee],
    validate: (v) => {
      if (!isAddress(v.owner) || !isAddress(v.delegatee)) return 'Enter valid addresses'
      if (!isUint(v.seconds)) return 'Enter a duration in seconds'
      if (v.owner.toLowerCase() === v.delegatee.toLowerCase()) return 'The delegatee must differ from the owner'
      return null
    }
  },
  {
    id: 'setTimelockDelay',
    group: 'timelock',
    label: 'Set timelock delay',
    availableOn: 'extended',
    minWalletVersion: '0.5.0',
    hint: 'Sensitive calls (privileged self-calls, transfers above the wei threshold) must then be scheduled and wait out this delay before executing. Set 0 to turn the timelock off.',
    fields: [{ key: 'seconds', label: 'Delay before sensitive calls execute', kind: 'duration' }],
    describe: (v) =>
      v.seconds === '0' ? 'Disable the timelock' : `Set the timelock delay to ${v.seconds} seconds`,
    buildArgs: (v) => [BigInt(v.seconds)],
    validate: (v) => (isUint(v.seconds) ? null : 'Enter a delay in seconds')
  },
  {
    id: 'setSensitiveSelector',
    group: 'timelock',
    label: 'Mark a selector sensitive',
    availableOn: 'extended',
    minWalletVersion: '0.5.0',
    hint: 'Registers (or clears) a 4-byte function selector as sensitive when called on the wallet itself. The wallet pre-registers its own admin selectors at deployment.',
    fields: [
      { key: 'selector', label: 'Function on this wallet to gate', kind: 'selector' },
      { key: 'sensitive', label: 'Treat as sensitive', kind: 'boolean' }
    ],
    describe: (v) => `${v.sensitive === 'true' ? 'Mark' : 'Unmark'} selector ${v.selector} as sensitive`,
    buildArgs: (v) => [v.selector, v.sensitive === 'true'],
    validate: (v) => (isBytes4(v.selector) ? null : 'Enter a 4-byte selector like 0x7065cb48')
  },
  {
    id: 'setSensitiveValueThreshold',
    group: 'timelock',
    label: 'Set value threshold',
    availableOn: 'extended',
    minWalletVersion: '0.5.0',
    hint: 'Any transaction moving at least this many wei counts as sensitive and must go through the timelock. Set 0 to disable value-based sensitivity.',
    fields: [
      { key: 'wei', label: 'Transfers of this size or larger are sensitive', kind: 'ethers' }
    ],
    describe: (v) =>
      v.wei === '0' ? 'Disable the sensitive-value threshold' : `Treat transfers of ${v.wei} wei or more as sensitive`,
    buildArgs: (v) => [BigInt(v.wei)],
    validate: (v) => (isUint(v.wei) ? null : 'Enter a wei amount')
  },
  {
    id: 'setGuard',
    group: 'security',
    label: 'Set transaction guard',
    availableOn: 'extended',
    minWalletVersion: '0.5.0',
    danger: true,
    hint: 'Every transaction is pre-checked by this ITransactionGuard contract. On this wallet version a guard that reverts cannot be removed, so the wallet is locked for good: only set a guard you have audited.',
    hintFor: (d) =>
      canRemoveGuard(d.walletVersion)
        ? 'Every transaction is pre-checked by this ITransactionGuard contract, except the setGuard call itself, so a reverting guard can always be removed by proposing the zero address (0x000…000). Removal still needs the owner signatures and the timelock delay when one is set.'
        : 'Every transaction is pre-checked by this ITransactionGuard contract. This wallet version cannot remove a guard that reverts, so the wallet would be locked for good: only set a guard you have audited.',
    fields: [{ key: 'guard', label: 'Guard contract', placeholder: 'Guard address (0x...)', kind: 'address' }],
    describe: (v) =>
      v.guard.toLowerCase() === ZERO_ADDRESS ? 'Remove the transaction guard' : `Set the transaction guard to ${v.guard}`,
    buildArgs: (v) => [v.guard],
    validate: (v, d) => {
      if (!isAddress(v.guard)) return 'Enter a valid guard address'
      if (v.guard.toLowerCase() === ZERO_ADDRESS && !canRemoveGuard(d.walletVersion))
        return 'This wallet version rejects the zero address as a guard'
      return null
    }
  },
  {
    id: 'setAllowedTarget',
    group: 'security',
    label: 'Allow / disallow a target',
    availableOn: 'extended',
    minWalletVersion: '0.5.0',
    danger: true,
    hint: 'The built-in allowlist turns on with the first allowed target: from then on the wallet only calls allowed addresses, including itself. It also applies inside batches and module calls. Admin actions are calls to the wallet itself, so if the wallet is not on its own allowlist it can never change owners, threshold or the allowlist again. While the wallet is not allowed yet, allowing another target is bundled with allowing the wallet itself.',
    fields: [
      { key: 'target', label: 'Target', placeholder: 'Target address (0x...)', kind: 'address' },
      { key: 'allowed', label: 'Allowed', kind: 'boolean' }
    ],
    describe: (v) => `${v.allowed === 'true' ? 'Allow' : 'Disallow'} calls to ${v.target}`,
    buildArgs: (v) => [v.target, v.allowed === 'true'],
    validate: (v, d) => {
      if (!isAddress(v.target)) return 'Enter a valid target address'
      if (d.walletAddress == null || d.selfAllowed == null || d.allowlistEnabled == null)
        return 'Reading the current allowlist…'
      if (sameAddress(v.target, d.walletAddress) && v.allowed !== 'true' && d.allowlistEnabled)
        return 'Removing the wallet from its own allowlist would lock it out of every admin function, including turning the allowlist off. Turn the allowlist off instead.'
      return null
    },
    build: (v, d) => {
      if (!needsSelfAllowlisting(v, d) || d.walletAddress == null)
        return {
          data: encodeFunctionData({ abi, functionName: 'setAllowedTarget', args: [v.target, v.allowed === 'true'] }),
          description: `${v.allowed === 'true' ? 'Allow' : 'Disallow'} calls to ${v.target}`
        }
      // Atomic batch: the wallet allows itself first (while the allowlist is
      // still off the outer self-call passes), then the requested target.
      const wallet = d.walletAddress as `0x${string}`
      return {
        data: encodeFunctionData({
          abi,
          functionName: 'multiRequestStrict',
          args: [
            [wallet, wallet],
            [0n, 0n],
            [
              encodeFunctionData({ abi, functionName: 'setAllowedTarget', args: [wallet, true] }),
              encodeFunctionData({ abi, functionName: 'setAllowedTarget', args: [v.target, true] })
            ],
            [ALLOWLIST_INNER_GAS, ALLOWLIST_INNER_GAS]
          ]
        }),
        description: `Allow calls to this wallet (keeps admin functions reachable) and to ${v.target}`,
        txnGas: ALLOWLIST_BATCH_GAS
      }
    }
  },
  {
    id: 'disableAllowlist',
    group: 'security',
    label: 'Turn off the target allowlist',
    availableOn: 'extended',
    minWalletVersion: '0.5.0',
    danger: true,
    hint: 'Switches the target allowlist off in one operation: the wallet can call any address again. Allowing a target later turns it back on.',
    fields: [],
    describe: () => 'Disable the target allowlist (the wallet may call any address again)',
    buildArgs: () => [],
    validate: () => null
  },
  {
    id: 'setDailySpendingLimit',
    group: 'allowance',
    label: 'Set a daily spending limit',
    availableOn: 'extended',
    minWalletVersion: '0.5.0',
    danger: true,
    hint: 'Lets this owner spend up to the cap per rolling 24h window with just their own signature (no threshold). Set 0 to remove the allowance. On version 0.5.0 wallets the cap only limits the native amount: the owner could also move every token and NFT and call any contract alone, so only removing a cap is allowed there.',
    fields: [
      { key: 'owner', label: 'Owner', placeholder: 'Owner address (0x...)', kind: 'address' },
      { key: 'wei', label: 'Daily cap', kind: 'ethers' }
    ],
    describe: (v) =>
      v.wei === '0'
        ? `Remove the daily spending allowance of ${v.owner}`
        : `Allow ${v.owner} to spend up to ${v.wei} wei per day single-signed`,
    buildArgs: (v) => [v.owner, BigInt(v.wei)],
    validate: (v, d) => {
      if (!isAddress(v.owner)) return 'Enter a valid owner address'
      if (!isUint(v.wei)) return 'Enter a wei amount'
      if (BigInt(v.wei) > 0n && hasUnrestrictedAllowance(d.walletVersion))
        return 'Version 0.5.0 wallets do not limit what an allowance can call: any cap lets this owner move all tokens and NFTs alone. Only removing a cap (0) is allowed on this version.'
      return null
    }
  },
  {
    id: 'enableModule',
    group: 'modules',
    label: 'Enable a module',
    availableOn: 'extended',
    minWalletVersion: '0.5.0',
    danger: true,
    hint: 'Modules execute transactions for the wallet WITHOUT owner signatures. Only enable contracts you fully trust — a malicious module can drain the wallet.',
    fields: [{ key: 'module', label: 'Module', placeholder: 'Module address (0x...)', kind: 'address' }],
    describe: (v) => `Enable module ${v.module} (bypasses the signature threshold)`,
    buildArgs: (v) => [v.module],
    validate: (v, d) => {
      if (!isAddress(v.module)) return 'Enter a valid module address'
      if (v.module.toLowerCase() === ZERO_ADDRESS) return 'The wallet rejects the zero address as a module'
      if (isKnownModule(d.chainId, v.module)) return null
      const required = moduleAckToken(d.chainId, d.walletAddress ?? '', [v.module])
      return d.moduleAck === required ? null : UNKNOWN_MODULE_MESSAGE
    }
  },
  {
    id: 'disableModule',
    group: 'modules',
    label: 'Disable a module',
    availableOn: 'extended',
    minWalletVersion: '0.5.0',
    hint: 'Modules form a linked list: pass the module that comes right before the one you remove in the module list, or the zero address when removing the first one.',
    fields: [
      {
        key: 'prev',
        label: 'Previous module',
        placeholder: '0x000...000 when removing the first module',
        kind: 'address'
      },
      { key: 'module', label: 'Module to disable', placeholder: 'Module address (0x...)', kind: 'address' }
    ],
    describe: (v) => `Disable module ${v.module}`,
    buildArgs: (v) => [v.prev, v.module],
    validate: (v) => {
      if (!isAddress(v.prev) || !isAddress(v.module)) return 'Enter valid module addresses'
      if (v.prev.toLowerCase() === v.module.toLowerCase()) return 'The previous module must differ from the module'
      return null
    }
  }
]

export const adminActionsFor = (walletType: WalletType | undefined, walletVersion?: string) =>
  ADMIN_ACTIONS.filter(
    (a) =>
      (a.availableOn === 'both' || walletType === 'extended') &&
      (a.minWalletVersion == null || gteVersion(walletVersion, a.minWalletVersion))
  )

export const encodeAdminAction = (action: AdminActionDefinition, values: Record<string, string>): `0x${string}` =>
  encodeFunctionData({ abi, functionName: action.id, args: action.buildArgs(values) })

// Validation shared by every action: refuses to queue a self-call that the
// wallet's allowlist would reject.
export const validateAdminAction = (
  action: AdminActionDefinition,
  values: Record<string, string>,
  ctx: AdminActionContext
): string | null => (isLockedOutByAllowlist(ctx) ? ALLOWLIST_LOCKOUT_MESSAGE : action.validate(values, ctx))

export const buildAdminRequest = (
  action: AdminActionDefinition,
  values: Record<string, string>,
  ctx: AdminActionContext
): AdminRequest =>
  action.build
    ? action.build(values, ctx)
    : { data: encodeAdminAction(action, values), description: action.describe(values) }

// Decodes a self-call payload against the Extended ABI (a superset of the
// simple wallet's functions). Returns null for data that is not an admin call.
// Both forms of removeOwner / replaceOwner come back without prevOwner (a list
// pointer, not something to show), so args line up with the action's fields.
export const decodeSelfCall = (data: `0x${string}`): { functionName: string; args?: readonly unknown[] } | null => {
  try {
    const { functionName, args } = decodeFunctionData({ abi: decodeAbi, data })
    const hasPrevOwner =
      (functionName === 'removeOwner' && args?.length === 2) ||
      (functionName === 'replaceOwner' && args?.length === 3)
    return { functionName, args: hasPrevOwner ? args?.slice(1) : args }
  } catch {
    return null
  }
}

// Applies the effect of an executed self-call to the locally stored wallet so
// owners/threshold stay in sync immediately (pre-0.5.0 wallets store owners as
// a bare mapping with no getOwners() to re-read; 0.5.0 wallets are re-read
// live but the stored list still backs imports and older deployments). The
// OwnerAdded/OwnerRemoved/ThresholdChanged event watchers in useAdminEventSync
// cover the same ground for changes made by other clients; every patch here is
// idempotent so the two paths cannot double-apply.
export const applyAdminActionToMultiSig = (data: `0x${string}`, multiSig: MultiSig): Partial<MultiSig> | null => {
  const decoded = decodeSelfCall(data)
  if (!decoded) return null
  const args = (decoded.args ?? []) as string[]
  const hasOwner = (owner: string) => multiSig.owners.some((o) => o.toLowerCase() === owner.toLowerCase())
  switch (decoded.functionName) {
    case 'addOwner':
      return hasOwner(String(args[0]))
        ? null
        : {
            owners: [...multiSig.owners, String(args[0])],
            ownerCount: multiSig.ownerCount + 1
          }
    case 'removeOwner':
      return hasOwner(String(args[0]))
        ? {
            owners: multiSig.owners.filter((o) => o.toLowerCase() !== String(args[0]).toLowerCase()),
            ownerCount: Math.max(multiSig.ownerCount - 1, 0)
          }
        : null
    case 'replaceOwner':
      return hasOwner(String(args[0]))
        ? {
            owners: multiSig.owners.map((o) =>
              o.toLowerCase() === String(args[0]).toLowerCase() ? String(args[1]) : o
            )
          }
        : null
    case 'changeThreshold':
      return multiSig.threshold === Number(args[0]) ? null : { threshold: Number(args[0]) }
    case 'setOnlyOwnerRequest':
      return { allowOnlyOwnerRequest: Boolean(args[0]) }
    default:
      return null
  }
}
