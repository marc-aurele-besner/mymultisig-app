import type { ArticleBody } from '../types'
import { code, note, ol, p, section, shell, table, ul } from '../blocks'

export const buildArticles: Record<string, ArticleBody> = {
  '/docs/eip-712-signatures': {
    kicker: 'REFERENCE',
    lead: 'MyMultiSig owners approve a transaction by signing EIP-712 typed data in their wallet, offchain and for free. The signature covers the recipient, amount, call data, gas, nonce and expiry, plus the wallet address and chain ID, so it is valid for one transaction on one wallet only.',
    sections: [
      section(
        'What exactly do owners sign?',
        p('A struct named `Transaction`. Its fields depend on the wallet’s version and type:'),
        table(
          'Fields of the signed Transaction struct',
          ['Wallet', 'Fields, in order'],
          [
            ['Before 0.5.0', '`address to, uint256 value, bytes data, uint256 gas, uint96 nonce`'],
            [
              '0.5.0 Simple',
              '`address to, uint256 value, bytes data, uint256 gas, uint96 nonce, uint256 validUntil`'
            ],
            [
              '0.5.0 Extended',
              '`address to, uint256 value, bytes data, uint256 gas, uint96 nonce, uint256 validUntil, uint8 operation`'
            ]
          ]
        ),
        ul(
          '`validUntil` is a Unix timestamp in seconds. `0` means the signature does not expire.',
          '`operation` is `0` for a normal call. `1` is a DELEGATECALL, which the wallet only accepts into itself.'
        )
      ),
      section(
        'What is the signing domain?',
        p('The domain ties a signature to one wallet on one chain. Read the name and version from the contract; do not hard-code them.'),
        code(`{
  name: await wallet.read.name(),       // the name chosen at creation
  version: await wallet.read.version(), // for example "0.5.0"
  chainId: 11155111,
  verifyingContract: walletAddress
}`)
      ),
      section(
        'How does the contract check the signatures?',
        ol(
          'It rebuilds the hash from the transaction’s fields and its own nonce and domain.',
          'It recovers the signer of each signature. If an owner is itself a contract, it asks that contract through [EIP-1271](/docs/eip-1271-message-signing).',
          'It counts each current owner once, including owners who approved the hash onchain with `approveHash`.',
          'If the count reaches the threshold, it uses up the nonce and runs the call.'
        ),
        p(
          'From version 0.5.0 the signatures are passed as an ABI-encoded array of `(address owner, bytes sig)`. Older wallets take the 65-byte signatures joined together. The [SDK](/docs/typescript-sdk) picks the right format for the wallet’s version.'
        )
      ),
      section(
        'Why is my signature rejected?',
        ul(
          '**The nonce moved on.** Another request was executed first. [Reset and sign again](/docs/multisig-nonce-and-queue).',
          '**The struct is wrong for the version.** Using the 6-field struct on a 0.5.0 Extended wallet gives a different hash, so the recovered address is not an owner.',
          '**A field changed after signing.** Even a different gas value makes a different hash.',
          '**It expired.** `validUntil` is in the past.'
        ),
        p('The [error reference](/docs/contract-errors) lists what the contract returns in each case.')
      )
    ],
    faq: [
      {
        q: 'Does signing EIP-712 data cost gas?',
        a: 'No. Nothing is sent to the network. Only the owner who submits the final execTransaction call pays a fee.'
      },
      {
        q: 'Who can execute a fully signed transaction?',
        a: 'In the app, any owner. The contract itself checks the approvals and not the sender, so a relayer can submit it too.'
      }
    ],
    sources: [
      { label: 'EIP-712: typed structured data hashing and signing', url: 'https://eips.ethereum.org/EIPS/eip-712' },
      {
        label: 'MyMultiSig contract source',
        url: 'https://github.com/marc-aurele-besner/mymultisig-contract'
      }
    ],
    related: ['/docs/typescript-sdk', '/docs/contract-errors', '/docs/eip-1271-message-signing']
  },

  '/docs/eip-1271-message-signing': {
    kicker: 'HOW-TO',
    lead: 'A multisig is a contract, so it has no private key to sign a message with. Apps verify it through EIP-1271 instead: they call isValidSignature on the wallet, and the wallet answers whether enough owners agreed. MyMultiSig supports this with owner signatures or an onchain approval.',
    sections: [
      section(
        'What are the two ways to sign?',
        table(
          'Ways a MyMultiSig wallet signs a message',
          ['', 'Onchain approval', 'Owner signatures'],
          [
            ['How', 'A multisig request calls `signMessage`', 'Owners sign the message hash offchain'],
            ['What the verifier receives', 'An empty signature (`0x`)', 'The combined owner signatures'],
            ['Cost', 'One transaction', 'Free'],
            ['Can be withdrawn', 'Yes, with `unsignMessage`', 'No'],
            ['Offered in the app', 'On 0.5.0 wallets and later', 'On 0.5.2 wallets and later'],
            ['Tied to this wallet on 0.5.0', 'Yes', 'No, see below']
          ]
        )
      ),
      section(
        'How do I sign a message in the app?',
        ol(
          'Open **Settings → Allowance & signing** in your multisig.',
          'Paste the message, or its 32-byte digest, exactly as the other app shows it.',
          'Create the onchain approval request, then sign and execute it like any other. On wallets from version 0.5.2 you can collect owner signatures instead.',
          'Go back to the app that asked. After an onchain approval, the signature it needs is empty (`0x`).'
        )
      ),
      section(
        'What is the risk on version 0.5.0?',
        p(
          'The contract accepts owner signatures on 0.5.0 too, but it checks them against the raw digest. That is why the app does not offer them there. It has two consequences:'
        ),
        ul(
          'The same signatures are valid on every such wallet with the same owners.',
          'Something an owner signs for their own address, such as a token permit, also counts as their vote for the multisig.'
        ),
        note(
          '**Use the onchain approval on 0.5.0 wallets.** It is bound to the wallet and the chain, and it can be withdrawn. Never use a threshold of 1 on a wallet that signs messages.'
        )
      ),
      section(
        'How do I verify a signature from my own app?',
        p('Call `isValidSignature(bytes32 hash, bytes signature)` on the wallet. `0x1626ba7e` means valid; anything else means invalid. With viem:'),
        code(`import { hashMessage } from 'viem'

const result = await publicClient.readContract({
  address: multisig,
  abi: [{
    type: 'function', name: 'isValidSignature', stateMutability: 'view',
    inputs: [{ name: 'hash', type: 'bytes32' }, { name: 'signature', type: 'bytes' }],
    outputs: [{ type: 'bytes4' }]
  }],
  functionName: 'isValidSignature',
  args: [hashMessage(message), signature]
})
const valid = result === '0x1626ba7e'`)
      )
    ],
    faq: [
      {
        q: 'Why does an app refuse my multisig signature?',
        a: 'Many apps only recover a signature from a private key and never call isValidSignature. Those apps do not support contract wallets, and nothing on the wallet’s side can change that.'
      },
      {
        q: 'Can a multisig own another multisig?',
        a: 'Yes. MyMultiSig accepts a contract as an owner and asks it for its approval through EIP-1271.'
      }
    ],
    sources: [
      {
        label: 'EIP-1271: standard signature validation method for contracts',
        url: 'https://eips.ethereum.org/EIPS/eip-1271'
      }
    ],
    related: ['/docs/eip-712-signatures', '/docs/security-model', '/docs/simple-vs-extended']
  },

  '/docs/erc-4337-multisig': {
    kicker: 'CONCEPTS',
    lead: 'An Extended MyMultiSig wallet is also an ERC-4337 smart account. Instead of one owner sending the final transaction and paying for it, the owners sign a UserOperation, a bundler submits it, and the fee comes from the wallet’s deposit or a paymaster. The approval threshold still applies.',
    sections: [
      section(
        'How is it different from a normal request?',
        table(
          'Normal execution and ERC-4337 compared',
          ['', 'Normal request', 'UserOperation'],
          [
            ['Who submits it', 'An owner', 'A bundler service'],
            ['Who pays the fee', 'The owner who submits', 'The wallet’s EntryPoint deposit, or a paymaster'],
            ['Approvals needed', 'The threshold', 'The threshold'],
            ['Nonce', 'The wallet’s own counter', 'The EntryPoint’s counter'],
            ['Cancelled by other requests', '[Yes, by the cascade](/docs/multisig-nonce-and-queue)', 'No'],
            ['Works on Simple wallets', 'Yes', 'No']
          ]
        )
      ),
      section(
        'What do I need to use it?',
        ol(
          'An **Extended or Advanced wallet** that is already deployed.',
          'A **bundler URL** for the network, entered in Settings → Account abstraction. MyMultiSig does not run a bundler.',
          'A way to pay: a **deposit** in the EntryPoint, made from the same screen, or a **paymaster URL**.',
          'The usual signatures. When the threshold is met, any owner sends the operation to the bundler.'
        )
      ),
      section(
        'Which EntryPoint does it use?',
        p(
          'EntryPoint v0.7 at `0x0000000071727De22E5E9d8BDe0dFeC0CEB6a7d7`, the same address on every EVM chain that has it. It is fixed when the wallet is created and cannot be changed. The wallet rejects any other caller with `NotEntryPoint`.'
        )
      ),
      section(
        'What are the limits?',
        ul(
          'The wallet has to exist before its first UserOperation. Creating it through `initCode` is not supported.',
          'UserOperations make plain calls only, not DELEGATECALLs.',
          'A paymaster is an outside service with its own rules and may refuse to pay for an operation.'
        )
      )
    ],
    faq: [
      {
        q: 'Does ERC-4337 make transactions free?',
        a: 'No. Someone always pays the network. A paymaster can cover the fee for you, usually because an app sponsors it or you pay the paymaster in another way.'
      },
      {
        q: 'Do I need ERC-4337 to use MyMultiSig?',
        a: 'No. Approving is free without it, and one owner can pay for the final transaction.'
      }
    ],
    sources: [
      { label: 'ERC-4337: account abstraction using an alt mempool', url: 'https://eips.ethereum.org/EIPS/eip-4337' }
    ],
    related: ['/docs/simple-vs-extended', '/docs/session-keys', '/docs/typescript-sdk']
  },

  '/docs/typescript-sdk': {
    kicker: 'HOW-TO',
    lead: 'Install mymultisig-sdk to work with a multisig from TypeScript: read its owners and queue, propose a transaction, check signatures, sign with a local key and execute. It is MIT-licensed, built on viem, and uses the same protocol code as the web app.',
    sections: [
      section(
        'How do I install it?',
        shell('npm install mymultisig-sdk viem'),
        p(
          'Create an API key in [Settings → API keys](/settings/api-keys) with only the scopes the script needs. Reading a wallet’s onchain state works without a key.'
        )
      ),
      section(
        'How do I propose and execute a transaction?',
        code(`import { MyMultiSigClient } from 'mymultisig-sdk'

const client = new MyMultiSigClient({
  apiKey: process.env.MYMULTISIG_API_KEY,
  // Optional: this script's own owner key. It stays on your machine.
  privateKey: process.env.MYMULTISIG_PRIVATE_KEY as \`0x\${string}\`,
  allowedChainIds: [11155111]
})

const { id, link } = await client.proposeTransaction({
  chainId: 11155111,
  wallet: '0xYourMultisig',
  to: '0xRecipient',
  value: '10000000000000000', // wei, so 0.01 ETH
  description: 'Test payment'
})
console.log('Ask the other owners to sign:', link)

const status = await client.getRequestStatus(11155111, id)
if (status.readyToExecute) await client.executeRequest(11155111, id)`),
        p('`getRequestStatus` decodes the call, lists risk warnings and checks each signature against the current owners.')
      ),
      section(
        'Which key does what?',
        table(
          'Credentials used by the SDK',
          ['Credential', 'Lets the script', 'Cannot'],
          [
            [
              '**API key** (`mms_…`)',
              'Read the queue, propose, store signatures or manage requests, depending on its scopes',
              'Sign a transaction'
            ],
            [
              '**Private key**',
              'Sign as an owner and pay for transactions',
              'Reach the threshold alone, unless you set the wallet up that way'
            ]
          ]
        ),
        note(
          '**Give a script its own key.** Generate a new one, add its address as an owner, and keep the threshold high enough that the script can never act alone.'
        )
      ),
      section(
        'What else is in the package?',
        ul(
          '`createWallet` and `predictWalletAddress` deploy a wallet or compute its address first.',
          '`verifyRequestSignatures` recovers every stored signature. Run it before you sign on top of others or execute.',
          '`describeCall` explains a transaction offline: native transfers, ERC-20 calls and wallet admin actions.',
          '`mymultisig-sdk/protocol` exports the low-level helpers: [typed data](/docs/eip-712-signatures), signature encoding and call builders.'
        )
      )
    ],
    faq: [
      {
        q: 'Is there a command line version?',
        a: 'Yes. Run npx mymultisig-cli --help. Every command can print JSON with --json, which is handy in shell scripts.'
      },
      {
        q: 'Can I use it without the MyMultiSig API?',
        a: 'Yes, for the onchain part. The protocol helpers build the typed data and the contract calls, and you can exchange signatures between owners however you like.'
      }
    ],
    sources: [
      { label: 'mymultisig-sdk on npm', url: 'https://www.npmjs.com/package/mymultisig-sdk' },
      { label: 'Source code', url: 'https://github.com/marc-aurele-besner/mymultisig-app/tree/main/packages/sdk' }
    ],
    cta: {
      title: 'Get an API key',
      text: 'Pick the scopes, limit it to your wallets and set an expiry.',
      primary: { label: 'Create an API key', href: '/settings/api-keys' },
      secondary: { label: 'Agents & API', href: '/agents' }
    },
    related: ['/docs/api-reference', '/docs/ai-agents', '/docs/eip-712-signatures']
  }
}
