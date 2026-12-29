import { toFunctionSelector } from 'viem'
import MyMultiSig from 'mymultisig-contract/abi/MyMultiSig.json'
import MyMultiSigExtended from 'mymultisig-contract/abi/MyMultiSigExtended.json'

import openapi from '../../../public/openapi.json'
import { ERROR_MESSAGES } from '../../utils/decodeContractError'
import type { ArticleBody, Section } from '../types'
import { code, ol, p, section, shell, table, ul } from '../blocks'

// Reference pages generated from the contract ABI and the OpenAPI spec, so they
// change with the code. Import this module from getStaticProps only: the ABIs
// and the spec must not reach the browser bundle.

interface AbiError {
  type: string
  name?: string
  inputs?: { type: string }[]
}

const signatureOf = (error: AbiError) => `${error.name}(${(error.inputs ?? []).map((input) => input.type).join(',')})`

const errorsOf = (abi: unknown): Map<string, string> =>
  new Map(
    (abi as AbiError[])
      .filter((item) => item.type === 'error' && item.name != null)
      .map((item) => [item.name as string, signatureOf(item)])
  )

const extendedErrors = errorsOf(MyMultiSigExtended)
const baseErrors = errorsOf(MyMultiSig)

const ERROR_GROUPS: { title: string; names: string[] }[] = [
  {
    title: 'Signatures and nonces',
    names: [
      'InvalidSignatures',
      'SignatureExpired',
      'NonceTooLow',
      'NonceAlreadyUsed',
      'NonceOutOfRange',
      'NotApproved',
      'MessageNotSigned',
      'RequiresOperationByte',
      'InvalidOperation'
    ]
  },
  {
    title: 'Owners and threshold',
    names: [
      'NotOwner',
      'OnlyThisContract',
      'OwnerAlreadyExists',
      'OwnerToRemoveMustBeOwner',
      'CannotRemoveOwnerBelowThreshold',
      'OldOwnerMustBeOwner',
      'NewOwnerMustNotBeOwner',
      'NewOwnerMustNotBeZero',
      'ThresholdMustBeGreaterThanZero',
      'ThresholdMustBeLessOrEqualToOwnerCount',
      'TooManyOwners'
    ]
  },
  {
    title: 'Execution and batches',
    names: [
      'NotEnoughGas',
      'TxSuccessRequired',
      'BatchCallFailed',
      'ArrayLengthMismatch',
      'ReentrancyGuardReentrantCall',
      'NotEntryPoint'
    ]
  },
  {
    title: 'Timelock',
    names: [
      'SensitiveCallRequiresDelay',
      'TimelockNotReady',
      'AlreadyScheduled',
      'NotScheduled',
      'ScheduleExpired',
      'ScheduleNonceNotCurrent',
      'NotSensitive',
      'ZeroDelayForSensitive',
      'DelayTooLong'
    ]
  },
  {
    title: 'Guard, allowlist and spending limits',
    names: [
      'GuardReverted',
      'GuardIsZeroAddress',
      'TargetNotAllowed',
      'TargetIsZeroAddress',
      'DailySpendingLimitExceeded',
      'AllowanceLimitNotSet',
      'AllowanceRequiresSingleSigner',
      'AllowanceDataNotAllowed',
      'AllowanceSelfCallNotAllowed',
      'AllowanceTargetNotAllowed'
    ]
  },
  {
    title: 'Modules',
    names: [
      'NotAModule',
      'ModuleAlreadyEnabled',
      'ModuleNotFound',
      'ModulePrevMismatch',
      'ModuleIsZeroAddress',
      'InvalidModuleOperation'
    ]
  },
  {
    title: 'Inactive owner takeover',
    names: [
      'OwnerStillActive',
      'SenderNotDelegatee',
      'OwnerIsNotAnOwner',
      'OwnerMustBeAnOwner',
      'DelegateeCannotBeZero',
      'DelegateeAlreadyOwnerOrDelegatee',
      'TransferInactiveOwnershipTooShort',
      'TransferInactiveOwnershipBelowMinimum'
    ]
  }
]

const errorSections: Section[] = ERROR_GROUPS.map((group) =>
  section(
    group.title,
    table(
      `${group.title}: errors, selectors and meaning`,
      ['Error', 'Selector', 'Wallet types', 'Meaning'],
      group.names.map((name) => {
        const signature = extendedErrors.get(name) ?? baseErrors.get(name)
        const message = ERROR_MESSAGES[name]
        // A renamed error or a missing explanation fails the build, not the reader.
        if (signature == null || message == null) throw new Error(`Contract error ${name} is not in the ABI or has no text`)
        return [
          `\`${name}\``,
          `\`${toFunctionSelector(`function ${signature}`)}\``,
          baseErrors.has(name) ? 'All' : 'Extended',
          message
        ]
      }),
      true
    )
  )
)

interface Operation {
  summary?: string
  security?: Record<string, unknown>[]
  'x-required-scope'?: string
}

const API_AREAS: { title: string; prefix: string; intro: string }[] = [
  {
    title: 'Request queue',
    prefix: '/api/multisig-requests',
    intro: 'Create, sign, execute and cancel the transaction requests of a wallet. Reading is public, but raw signatures are only returned to the wallet’s owners.'
  },
  {
    title: 'Wallets',
    prefix: '/api/multisig-wallets',
    intro: 'The wallets an owner has saved. Owners and threshold here are a copy; the contract is the source of truth.'
  },
  {
    title: 'Address book',
    prefix: '/api/address-book',
    intro: 'Names for the addresses a wallet deals with.'
  },
  { title: 'Assets', prefix: '/api/get-assets', intro: 'Token and NFT holdings of an address.' },
  {
    title: 'API keys',
    prefix: '/api/agent-keys',
    intro: 'Create, list and revoke keys. Only a signed-in wallet can do this; an API key cannot create another key.'
  },
  {
    title: 'Sign-in',
    prefix: '/api/siwe',
    intro: 'Sign-In with Ethereum, for clients that use a wallet session and not an API key.'
  }
]

const accessOf = (operation: Operation): string => {
  if (operation['x-required-scope'] != null) return `Key with \`${operation['x-required-scope']}\`, or session`
  const schemes = (operation.security ?? []).flatMap((entry) => Object.keys(entry))
  if (schemes.includes('bearerAuth')) return 'Any key or session'
  return schemes.includes('cookieAuth') ? 'Session only' : 'Public'
}

const operations = Object.entries(openapi.paths as Record<string, Record<string, Operation>>).flatMap(([path, methods]) =>
  Object.entries(methods).map(([method, operation]) => ({ path, method: method.toUpperCase(), operation }))
)

const apiSections: Section[] = API_AREAS.map((area) =>
  section(
    area.title,
    p(area.intro),
    table(
      `${area.title} endpoints`,
      ['Endpoint', 'What it does', 'Access'],
      operations
        .filter((item) => item.path.startsWith(area.prefix))
        .map((item) => [`\`${item.method} ${item.path}\``, item.operation.summary ?? '', accessOf(item.operation)])
    )
  )
)

export const referenceArticles: Record<string, ArticleBody> = {
  '/docs/contract-errors': {
    kicker: 'TROUBLESHOOTING',
    lead: 'When a MyMultiSig transaction reverts, the contract returns a named error. Block explorers and wallets sometimes only show its first 4 bytes, the selector. Find the name or the selector below to see what went wrong and what to do about it.',
    sections: [
      section(
        'How do I fix the most common errors?',
        ul(
          '**[InvalidSignatures](#invalidsignatures):** not enough valid approvals. Check that the threshold is met, that each signer is still an owner, and that nothing in the request changed after signing. If in doubt, reset the request and sign again.',
          '**[NonceTooLow](#noncetoolow):** another request was executed first. Reset the signatures and sign for the current nonce. [Why this happens](/docs/multisig-nonce-and-queue).',
          '**[SignatureExpired](#signatureexpired):** the expiry date you signed has passed. Reset the request and collect new signatures.',
          '**[OnlyThisContract](#onlythiscontract):** someone called an admin function directly. Changes to owners or settings have to go through a multisig request.',
          '**[TargetNotAllowed](#targetnotallowed):** the wallet’s allowlist is on and the address is not on it. Allow it first, or [turn the allowlist off](/docs/timelock-guard-allowlist).',
          '**[SensitiveCallRequiresDelay](#sensitivecallrequiresdelay):** a timelock covers this call. Schedule it, wait, then execute it.',
          '**[RequiresOperationByte](#requiresoperationbyte):** a script used the old format on a 0.5.0 Extended wallet. Use the 7-field struct from [EIP-712 signatures](/docs/eip-712-signatures), or the SDK.'
        )
      ),
      section(
        'How do I find the error in a failed transaction?',
        ol(
          'Open the transaction on a block explorer and look for the revert reason or the return data.',
          'If you see a name, search for it on this page.',
          'If you see hex, the first 10 characters (`0x` and 8 digits) are the selector. Search for those.',
          'If there is no data at all, the call ran out of gas or the target failed without giving a reason.'
        ),
        p('The app decodes these errors for you. With viem, pass the ABI from `mymultisig-contract` and it does the same:'),
        code(`import { decodeErrorResult } from 'viem'
import abi from 'mymultisig-contract/abi/MyMultiSigExtended.json'

decodeErrorResult({ abi, data: '0x274cf401' }).errorName // InvalidSignatures`)
      ),
      ...errorSections
    ],
    faq: [
      {
        q: 'Did a reverted transaction cost gas?',
        a: 'Yes. The network charges for the attempt. The wallet’s funds do not move, and in most cases its nonce does not change, so the signatures can still be used after you fix the cause.'
      },
      {
        q: 'The error is not listed here. Where does it come from?',
        a: 'Probably from the contract your request was calling. The multisig passes the inner revert reason through, so look for it in that contract’s documentation or ABI.'
      }
    ],
    sources: [{ label: 'ABI package on npm', url: 'https://www.npmjs.com/package/mymultisig-contract' }],
    related: ['/docs/multisig-nonce-and-queue', '/docs/eip-712-signatures', '/docs/propose-sign-execute']
  },

  '/docs/api-reference': {
    kicker: 'REFERENCE',
    lead: 'The MyMultiSig REST API gives scripts and agents access to the request queue, saved wallets and address book behind the web app. Authenticate with a scoped API key. The API never holds a private key, so transactions are always signed on your side.',
    sections: [
      section(
        'How do I make a first request?',
        p('Reading a wallet’s queue is public and needs no key:'),
        shell('curl "https://mymultisig.app/api/multisig-requests?multiSigAddress=0xYourMultisig"'),
        p('For everything else, create a key in [Settings → API keys](/settings/api-keys) and send it as a Bearer token:'),
        shell(`curl https://mymultisig.app/api/agent-keys/whoami \\
  -H "Authorization: Bearer $MYMULTISIG_API_KEY"`)
      ),
      section(
        'What do the scopes allow?',
        table(
          'API key scopes',
          ['Scope', 'Allows'],
          [
            ['`read`', 'See your wallets and the full content of their queues'],
            ['`propose`', 'Add requests to a queue'],
            ['`sign`', 'Store signatures and record executions'],
            ['`manage`', 'Cancel or reset requests, and register wallets']
          ]
        ),
        p('A key acts as the wallet that created it. It can be limited to certain multisigs and given an expiry, and it can be revoked at any time.')
      ),
      ...apiSections
    ],
    faq: [
      {
        q: 'Is there an OpenAPI file?',
        a: 'Yes, OpenAPI 3.1 at https://mymultisig.app/openapi.json. It includes the request and response schemas, and this page is generated from it.'
      },
      {
        q: 'Can an API key move funds?',
        a: 'No. Moving funds takes owner signatures that reach the threshold, checked by the contract. A key can store a signature but cannot create one.'
      }
    ],
    sources: [{ label: 'OpenAPI 3.1 specification', url: 'https://mymultisig.app/openapi.json' }],
    cta: {
      title: 'Skip the raw HTTP',
      text: 'The TypeScript SDK wraps these endpoints and handles signing.',
      primary: { label: 'Read the SDK guide', href: '/docs/typescript-sdk' },
      secondary: { label: 'Create an API key', href: '/settings/api-keys' }
    },
    related: ['/docs/typescript-sdk', '/docs/ai-agents', '/docs/eip-712-signatures']
  }
}
