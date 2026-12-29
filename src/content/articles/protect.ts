import type { ArticleBody } from '../types'
import { note, ol, p, section, table, ul } from '../blocks'
import { factoryAddressOn, liveNetworkNames, liveNetworks, plannedNetworkNames } from '../../constants/liveNetworks'

const factoryList = liveNetworks.map((chain) => {
  const address = factoryAddressOn(chain.id) ?? ''
  const explorer = chain.blockExplorers?.default?.url
  return `${chain.name} (chain ID ${chain.id}): ${explorer != null ? `[${address}](${explorer}/address/${address})` : address}`
})

export const protectArticles: Record<string, ArticleBody> = {
  '/docs/security-model': {
    kicker: 'TRUST',
    lead: 'MyMultiSig is non-custodial: it never holds your keys or funds, and it cannot move them. It is also early-stage software. The contracts are open source but have not been professionally audited, so practise with test coins and do not store savings in it yet.',
    sections: [
      section(
        'What can MyMultiSig do with my wallet?',
        table(
          'What the project can and cannot do',
          ['Action', 'Possible?', 'Why'],
          [
            ['Move your funds', 'No', 'The contract only accepts approvals from its owners.'],
            ['Change owners or the threshold', 'No', 'Only the multisig can call those functions on itself.'],
            ['Upgrade or pause your wallet', 'No', 'Each wallet is a standalone contract with no admin role and no upgrade path.'],
            ['Forge an approval', 'No', 'Approvals are signed in the owner’s wallet app and checked by the contract.'],
            ['Hide or lose a pending request', 'Yes', 'The queue is stored in the app’s database, not onchain.'],
            [
              'Show you a wrong description',
              'Yes, if the site were compromised',
              'Always compare the recipient and amount in your wallet app before you sign.'
            ]
          ]
        )
      ),
      section(
        'Has MyMultiSig been audited?',
        p(
          'No. There is no professional audit of the contracts, the web app or the agent tools. The deployment plan makes an external audit a condition for releasing on mainnets.'
        ),
        ul(
          `**Live now:** ${liveNetworkNames}.`,
          `**Planned:** ${plannedNetworkNames}. The [networks page](/networks) shows the current state.`,
          '**Code:** [contracts](https://github.com/marc-aurele-besner/mymultisig-contract) and [app](https://github.com/marc-aurele-besner/mymultisig-app), both under the MIT licence.'
        )
      ),
      section(
        'Which known limits does version 0.5.0 have?',
        p('These are the ones that matter most when you configure a wallet. The app warns about them in the wallet settings too.'),
        ul(
          '**Daily spending limits are unsafe.** The cap only counts the native coin. An owner with a limit could also move tokens and NFTs alone. [Do not grant one](/docs/spending-limits).',
          '**A broken guard locks the wallet.** If a transaction guard always reverts, it also blocks the request that would remove it. [Only set a guard you have reviewed](/docs/timelock-guard-allowlist).',
          '**Offchain message signatures are not tied to one wallet.** The same owner signatures over a message are valid on any 0.5.0 wallet with the same owners. [Use the onchain route](/docs/eip-1271-message-signing) when that matters.'
        ),
        p('Deployed wallets cannot be patched. A fix ships as a new contract version, and you move to it by creating a new wallet.')
      ),
      section(
        'What happens if mymultisig.app goes offline?',
        p('Your wallet and its funds stay on the blockchain. You lose the convenience of the queue, not the wallet:'),
        ol(
          'Read owners, threshold and nonce from the contract on a block explorer.',
          'Each owner approves the transaction hash onchain with `approveHash`, or signs it with the open-source [SDK](/docs/typescript-sdk).',
          'Once the threshold is met, submit the transaction with `execTransaction`.'
        ),
        p('The app is open source as well, so anyone can run their own copy.')
      ),
      section(
        'How do I check that a wallet is genuine?',
        p('Wallets are created by a factory contract. These are the official factories, as published in the `mymultisig-contract` npm package:'),
        ul(...factoryList)
      )
    ],
    faq: [
      {
        q: 'Who is behind MyMultiSig?',
        a: 'It is an open-source project maintained by Marc-Aurele Besner. The About page lists the repositories and packages.'
      },
      {
        q: 'How do I report a vulnerability?',
        a: 'Privately, through the “Report a vulnerability” button in the Security tab of the GitHub repository, or by asking for a private channel on the contact page. Please do not open a public issue.'
      },
      {
        q: 'What data does the app store?',
        a: 'Wallet addresses, the requests in your queue with their signatures, address book entries, and an email address if you turn on email alerts. It never asks for a private key or a seed phrase.'
      }
    ],
    related: ['/compare/safe', '/docs/what-is-a-multisig', '/networks']
  },

  '/docs/timelock-guard-allowlist': {
    kicker: 'HOW-TO',
    lead: 'A threshold decides who can approve. A timelock, a guard and an allowlist decide what an approved transaction may do. All three are built into Extended wallets, start switched off, and are turned on by a normal multisig request.',
    sections: [
      section(
        'Which control solves which problem?',
        table(
          'Timelock, guard and allowlist compared',
          ['Control', 'What it does', 'Use it when', 'Main risk'],
          [
            [
              '**Timelock**',
              'Sensitive calls must be scheduled and wait for a delay before they run.',
              'You want time to notice and cancel a hostile change.',
              'It delays your own emergency changes as well.'
            ],
            [
              '**Allowlist**',
              'The wallet can only call addresses on its list.',
              'Funds should only ever go to a few known places.',
              'Forgetting to list the wallet itself blocks admin actions.'
            ],
            [
              '**Guard**',
              'A separate contract checks every transaction and can refuse it.',
              'You need a rule the other two cannot express.',
              'A guard that always reverts locks a 0.5.0 wallet for good.'
            ]
          ]
        )
      ),
      section(
        'How does the timelock work?',
        ol(
          'Set a delay in **Settings → Owners & administration → Timelock**, for example 24 hours.',
          'From then on, sensitive calls are refused if someone tries to run them directly.',
          'Owners sign as usual, and the call is **scheduled** instead of executed.',
          'After the delay anyone can trigger it. Before that, the owners can cancel it with another threshold-signed request.'
        ),
        p(
          'By default the sensitive set covers the wallet’s admin functions: changing owners or the threshold, enabling modules, setting a guard, editing the allowlist, granting spending limits, and changing the timelock itself. You can also set an amount above which any native-coin transfer counts as sensitive.'
        )
      ),
      section(
        'How do I turn on the allowlist safely?',
        p(
          'The allowlist switches on with the first address you allow. Admin actions are calls from the wallet to itself, so the wallet has to be on its own list.'
        ),
        ol(
          'Allow the **multisig’s own address** together with your first recipient. The app’s form does both in one request.',
          'Add the other recipients and contracts you need.',
          'Send a small test transaction before you rely on it.'
        ),
        p('The list also applies inside batches and to calls made by [modules](/docs/session-keys).'),
        note(
          '**An allowlist checks the address being called, not the final recipient.** A token transfer is a call to the token contract. Allowing that contract allows transfers of the token to anyone.'
        )
      )
    ],
    faq: [
      {
        q: 'Do these controls apply to modules?',
        a: 'The guard and the allowlist do. The timelock does not: an enabled module can act without waiting, which is why enabling one is itself a sensitive call.'
      },
      {
        q: 'Do Simple wallets have a timelock?',
        a: 'No. You need an Extended or Advanced wallet, and the type is chosen when the wallet is created.'
      }
    ],
    related: ['/docs/simple-vs-extended', '/docs/security-model', '/use-cases/contract-admin']
  },

  '/docs/spending-limits': {
    kicker: 'CONCEPTS',
    lead: 'A daily spending limit lets one owner send up to a fixed amount per 24 hours with only their own signature. Extended wallets support it, but on contract version 0.5.0 the cap only counts the native coin and does not stop token transfers. Leave it off on those wallets.',
    sections: [
      section(
        'Why is it unsafe on version 0.5.0?',
        p(
          'The limit is measured in the network’s native coin, such as ETH. On 0.5.0 wallets the same single-signature path also accepts contract calls. A call that transfers a token moves no native coin, so it passes under any cap. An owner with even a tiny limit could move every token and NFT in the wallet alone.'
        ),
        ul(
          '**Do not grant** a daily limit on a 0.5.0 wallet.',
          '**If one was granted,** set it back to 0 in Settings → Owners & administration → Spending allowances.',
          '**The contract source has since been fixed:** the path now refuses any call data, so only plain native transfers go through. The fix applies to wallets created from a later factory release, not to existing ones.'
        )
      ),
      section(
        'How does the limit work?',
        ul(
          'The owners set a cap per owner through a normal multisig request.',
          'That owner signs a transfer and sends it themselves. Nobody else can submit it for them.',
          'The window lasts 24 hours from the first spend. It does not reset at midnight.',
          'A transfer that fails does not use up the allowance.',
          'It has its own counter, so it does not invalidate [requests waiting in the queue](/docs/multisig-nonce-and-queue).'
        )
      ),
      section(
        'What can I use instead?',
        ul(
          '**A second, small multisig or wallet** for petty cash, topped up from the main one. The loss is capped by its balance.',
          '**[Session keys](/docs/session-keys)** when a bot or a hot wallet needs to call a specific contract. They limit the contracts, the time and the native-coin budget.',
          '**Batched payouts**, so one round of signatures covers many payments.'
        )
      )
    ],
    faq: [
      {
        q: 'Can I limit token spending, for example USDC per day?',
        a: 'Not with this feature. The daily limit is denominated in the native coin only.'
      },
      {
        q: 'How do I see my contract version?',
        a: 'The wallet reports it through its version() function, and the app shows it with the wallet’s details.'
      }
    ],
    related: ['/docs/session-keys', '/docs/security-model', '/docs/simple-vs-extended']
  },

  '/docs/session-keys': {
    kicker: 'HOW-TO',
    lead: 'A session key is a temporary signer that can call chosen contracts for a limited time, without collecting owner signatures for each call. The owners approve it once, with an expiry and a budget, and any single owner can revoke it immediately.',
    sections: [
      section(
        'What can a session key be limited to?',
        table(
          'Limits set when a session key is granted',
          ['Limit', 'What it controls', 'Watch out for'],
          [
            ['**Contracts**', 'The key can only call the addresses you list.', 'At least one is required.'],
            [
              '**Functions**',
              'Optionally, only specific functions on those contracts.',
              'The list applies to every contract in the grant.'
            ],
            ['**Time**', 'A start and an expiry.', 'An expiry is always required.'],
            [
              '**Native-coin budget**',
              'The total amount of ETH, or the network’s own coin, the key may send.',
              'It is a total, not a daily amount, and it does not count tokens.'
            ]
          ]
        ),
        note(
          '**Tokens are not covered by the budget.** If a grant includes a token contract and leaves functions open, or allows `transfer` or `approve`, the key can move all of that token. The app flags these grants.'
        ),
        p('A session key can never call the multisig itself or one of its modules, so it cannot change owners or grant more keys.')
      ),
      section(
        'How do I grant a session key?',
        ol(
          'Use an Extended wallet and open **Settings → Session keys**.',
          'If the network does not have the shared session-key module yet, deploy it from the same screen. Anyone can do that, and it gives them no rights.',
          'Enable the module on your wallet. This is a normal multisig request.',
          'Enter the key’s address, the contracts, the functions, the budget and the expiry.',
          'Collect signatures and execute. The key can act from its start time.'
        ),
        p('Create a new key for each session. Do not reuse an owner’s key, or a session key from another project.')
      ),
      section(
        'What does it not protect against?',
        p(
          'Within its limits a session key acts alone. If it leaks, the attacker can do whatever the grant allows until it expires or an owner revokes it. Keep the list of contracts short, name the functions, and prefer days over months.'
        )
      )
    ],
    faq: [
      {
        q: 'Who can revoke a session key?',
        a: 'Any single owner, directly and without the other signatures. Granting takes the threshold; revoking does not.'
      },
      {
        q: 'Is a session key an owner of the multisig?',
        a: 'No. It does not count toward the threshold, cannot sign requests and has no say over the wallet’s settings.'
      }
    ],
    related: ['/use-cases/ai-agent-wallet', '/docs/spending-limits', '/docs/timelock-guard-allowlist']
  }
}
