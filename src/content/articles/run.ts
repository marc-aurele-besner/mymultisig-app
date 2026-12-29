import type { ArticleBody } from '../types'
import { note, ol, p, section, table, ul } from '../blocks'

export const runArticles: Record<string, ArticleBody> = {
  '/docs/multisig-nonce-and-queue': {
    kicker: 'CONCEPTS',
    lead: 'A multisig nonce is a counter that goes up by one with every executed transaction. Each signature is tied to one nonce, so when the counter moves on, signatures collected for the old number stop working. That is why executing one request can cancel others.',
    sections: [
      section(
        'Why did my request get cancelled?',
        p(
          'Most likely another request in the same wallet was executed, cancelled or reset first. MyMultiSig then invalidates the requests that can no longer run, wipes their signatures and marks them as cancelled by the cascade. Owners have to sign them again.'
        ),
        table(
          'What happens to the other requests in the queue',
          ['Event', 'Requests affected', 'Why'],
          [
            [
              'A request is **executed**, or its execution fails onchain',
              'Every other open request',
              'The wallet’s nonce moved past the number they were signed for.'
            ],
            [
              'A request is **cancelled**',
              'Open requests with a higher nonce, plus unpinned ones',
              'They were signed on the assumption that the queue ahead of them would run.'
            ],
            [
              'A request is **reset**',
              'Open requests with a higher nonce, plus unpinned ones',
              'Its signatures are being collected again, so the order is no longer settled.'
            ]
          ]
        ),
        p('ERC-4337 UserOperations are the exception. They use the EntryPoint’s own nonce, so the cascade skips them.')
      ),
      section(
        'What is the difference between pinned and unpinned requests?',
        ul(
          '**Unpinned (the default):** the request is signed for whatever the wallet’s nonce is now. Several unpinned requests compete for the same number, so only the first one executed can use its signatures.',
          '**Pinned:** on Extended wallets you can fix a request to a specific nonce. Use it to line up transactions that must run in a set order.'
        ),
        note(
          '**Executing a pinned request skips everything below it.** If you run the request pinned to nonce 7 while the wallet is at 5, numbers 5 and 6 are used up too. Requests signed for them can never run, and the contract rejects them with [`NonceTooLow`](/docs/contract-errors#noncetoolow).'
        )
      ),
      section(
        'How do I avoid signing twice?',
        ol(
          '**Batch related payments.** Put several calls in one request with the batch template. One round of signatures covers all of them.',
          '**Finish one request before opening the next**, or pin nonces on an Extended wallet when the order matters.',
          '**Cancel what you do not need.** An abandoned request at the head of the queue only creates confusion about what to sign.'
        )
      )
    ],
    faq: [
      {
        q: 'Can an old signature be replayed later?',
        a: 'No. A signature covers one nonce, one wallet address and one chain ID. Once that nonce is used, the contract refuses the signature.'
      },
      {
        q: 'Can I cancel a request that already has enough signatures?',
        a: 'Cancelling in the app hides the request and wipes the stored signatures, but anyone who kept a copy of them could still submit the transaction. To rule that out, move the nonce onchain: execute another request, or use the “Skip current nonce” action in the wallet settings.'
      }
    ],
    related: ['/docs/propose-sign-execute', '/docs/contract-errors', '/docs/eip-712-signatures']
  },

  '/docs/manage-owners-and-threshold': {
    kicker: 'HOW-TO',
    lead: 'Owners and the threshold can be changed at any time, but only by the multisig itself: propose the change in the wallet’s settings, collect the current threshold of signatures, and execute it. No single owner and no administrator can do it alone.',
    sections: [
      section(
        'How do I add, remove or replace an owner?',
        ol(
          'Open the multisig and go to **Settings → Owners & administration**.',
          'Choose **Add owner**, **Remove owner** or **Replace owner** and enter the address.',
          'Sign the request, then have the other owners sign it until the threshold is met.',
          'Execute it. The new owner list applies from the next transaction.'
        ),
        note(
          '**Check a new address out loud.** Ask the new owner to read it back from their own wallet app over a call. An owner address with a typo is a seat nobody can use, and it still counts in the total.'
        )
      ),
      section(
        'What does each change do?',
        table(
          'Owner and threshold actions',
          ['Action', 'Contract function', 'Effect', 'Refused when'],
          [
            [
              'Add owner',
              '`addOwner`',
              'One more person can approve. The threshold stays the same.',
              'The address is already an owner.'
            ],
            [
              'Remove owner',
              '`removeOwner`',
              'One person fewer can approve. The threshold stays the same.',
              'It would leave fewer owners than the threshold.'
            ],
            [
              'Replace owner',
              '`replaceOwner`',
              'Swaps one address for another in a single transaction.',
              'The new address is already an owner, or the old one is not.'
            ],
            [
              'Change threshold',
              '`changeThreshold`',
              'Changes how many approvals the next transactions need.',
              'It is 0, or higher than the number of owners.'
            ]
          ]
        )
      ),
      section(
        'In which order should I make several changes?',
        ul(
          '**Someone is leaving and someone joins:** use Replace owner. The wallet never passes through a weaker state.',
          '**Growing from 2-of-3 to 3-of-5:** add both owners first, then raise the threshold. Raising it first would need a third signature you may not be able to collect.',
          '**Shrinking from 3-of-5 to 2-of-3:** lower the threshold first, then remove owners. The contract refuses a removal that leaves fewer owners than the threshold.'
        ),
        p(
          'Adding an owner without raising the threshold makes the wallet easier to attack, because more keys can combine to reach it. The [threshold calculator](/multisig-threshold-calculator) shows by how much.'
        )
      )
    ],
    faq: [
      {
        q: 'Does changing owners change the wallet address?',
        a: 'No. The address, balance and history stay the same. Only the owner list or the threshold stored in the contract changes.'
      },
      {
        q: 'Does it cost anything?',
        a: 'Signing is free. The owner who executes the change pays the network fee for one transaction.'
      },
      {
        q: 'What happens to requests that are waiting for signatures?',
        a: 'Executing the owner change uses up a nonce, so other open requests have to be signed again. Clear the queue first if you can.'
      }
    ],
    cta: {
      title: 'Change your owners',
      text: 'Open your multisig, then Settings → Owners & administration.',
      primary: { label: 'Open a multisig', href: '/open-multisig' },
      secondary: { label: 'Threshold calculator', href: '/multisig-threshold-calculator' }
    },
    related: ['/docs/lost-owner-key', '/multisig-threshold-calculator', '/docs/multisig-nonce-and-queue']
  },

  '/docs/lost-owner-key': {
    kicker: 'CONCEPTS',
    lead: 'If one owner loses their key, the multisig keeps working as long as the remaining owners can still reach the threshold. A 2-of-3 wallet survives one lost key; a 2-of-2 or 3-of-3 wallet does not, and its funds are stuck for good. Replace a lost owner as soon as it happens.',
    sections: [
      section(
        'How many lost keys can a multisig survive?',
        p('Subtract the threshold from the number of owners. The result is how many keys can disappear before the wallet freezes.'),
        table(
          'Lost keys each setup can survive',
          ['Setup', 'Keys you can lose', 'After losing one key'],
          [
            ['1-of-2', '1', 'The other owner still controls everything alone.'],
            ['2-of-2', '0', 'Frozen. Nobody can move the funds.'],
            ['2-of-3', '1', 'Works, but both remaining owners must sign everything.'],
            ['3-of-5', '2', 'Works, with one more loss in reserve.'],
            ['4-of-7', '3', 'Works, with two more losses in reserve.']
          ]
        )
      ),
      section(
        'What should I do right after a key is lost?',
        ol(
          '**Decide whether it is lost or stolen.** A stolen key counts as one approval for the attacker. Treat it as urgent.',
          '**Propose “Replace owner”** in Settings → Owners & administration, with a new address for the same person.',
          '**Collect signatures from the remaining owners** and execute. Until then you have no margin left on a 2-of-3.',
          '**Reject anything you did not expect.** If the key was stolen, look closely at every open request before you sign.'
        ),
        p('The full list of owner actions is in [add, remove or replace owners](/docs/manage-owners-and-threshold).')
      ),
      section(
        'Can an owner seat be recovered automatically?',
        p(
          'On Extended wallets, yes, if you set it up in advance. The owners name a **delegatee** for a seat and an inactivity window of at least 7 days. If that owner approves nothing for the whole window, the delegatee can take over the seat in one transaction. The takeover needs no other signatures, so name someone you trust.'
        ),
        p('Simple wallets do not have this. Their only recovery path is a replacement signed by the remaining owners.')
      ),
      section(
        'How do I prepare before anything goes wrong?',
        ul(
          'Keep at least one more owner than the threshold.',
          'Do not store two owner keys on the same device, in the same building or behind the same backup.',
          'Once a quarter, have every owner sign something small. A key that has not been used for a year may already be lost.',
          'Write down who holds which address, so a replacement can be proposed the same day.'
        )
      )
    ],
    faq: [
      {
        q: 'Can MyMultiSig recover my wallet for me?',
        a: 'No. The rules are enforced by the contract, and the project has no key, backdoor or administrator role in your wallet. If the remaining owners cannot reach the threshold, nobody can move the funds.'
      },
      {
        q: 'Can a lost owner’s seed phrase be reset?',
        a: 'No. A key that is lost stays lost. What you can change is the owner list of the multisig, so the lost key no longer matters.'
      }
    ],
    related: ['/docs/manage-owners-and-threshold', '/multisig-threshold-calculator', '/use-cases/shared-family-wallet']
  },

  '/docs/simple-vs-extended': {
    kicker: 'CONCEPTS',
    lead: 'Pick Simple if you only need owners, a threshold and batched transactions. Pick Extended if you want governance controls such as a timelock, an allowlist, modules, session keys or ERC-4337. Advanced is the same contract as Extended, counted separately by the factory.',
    sections: [
      section(
        'What does each wallet type include?',
        table(
          'Features by wallet type (contract version 0.5.0)',
          ['Feature', 'Simple', 'Extended / Advanced'],
          [
            ['Owners and an approval threshold', 'Yes', 'Yes'],
            ['Free offchain approvals (EIP-712)', 'Yes', 'Yes'],
            ['Batch several calls in one transaction', 'Yes', 'Yes'],
            ['Signature expiry date', 'Yes', 'Yes'],
            ['Receive NFTs (ERC-721 and ERC-1155)', 'Yes', 'Yes'],
            ['[Sign messages as the wallet (EIP-1271)](/docs/eip-1271-message-signing)', 'Yes', 'Yes'],
            ['[Pin a request to a nonce](/docs/multisig-nonce-and-queue)', 'No', 'Yes'],
            ['[Inactive owner takeover by a delegatee](/docs/lost-owner-key)', 'No', 'Yes'],
            ['[Timelock, guard and allowlist](/docs/timelock-guard-allowlist)', 'No', 'Yes, off by default'],
            ['[Daily spending limit per owner](/docs/spending-limits)', 'No', 'Yes, off by default'],
            ['[Modules and session keys](/docs/session-keys)', 'No', 'Yes, off by default'],
            ['[ERC-4337 account abstraction](/docs/erc-4337-multisig)', 'No', 'Yes']
          ]
        )
      ),
      section(
        'Which one should I choose?',
        ul(
          '**A first test, a couple, or a small team:** Simple. There is less to configure and less that can be misconfigured.',
          '**A treasury with public accountability:** Extended, for the timelock and the allowlist.',
          '**A wallet that a bot or AI agent works with:** Extended, for session keys.',
          '**A wallet that pays fees through a paymaster:** Extended, for ERC-4337.'
        ),
        note(
          '**The type is fixed when you create the wallet.** A Simple wallet cannot be turned into an Extended one. To change, create a new wallet and move the funds to it.'
        )
      ),
      section(
        'What is the difference between Extended and Advanced?',
        p(
          'In version 0.5.0 both deploy the same contract with the same features. The factory only records them under different counters. If you are unsure, choose Extended.'
        )
      )
    ],
    faq: [
      {
        q: 'Are the extra features a risk if I do not use them?',
        a: 'The optional controls start switched off, and turning one on takes a request signed by the threshold. The contract is larger than the Simple one, though, so there is more code to trust.'
      },
      {
        q: 'Is one type cheaper to use?',
        a: 'Simple is cheaper to deploy because its contract is smaller. The create page shows a fee estimate for each type before you confirm.'
      }
    ],
    cta: {
      title: 'Compare them on the create page',
      text: 'The summary shows what will be deployed and an estimated fee before you sign.',
      primary: { label: 'Create a multisig', href: '/create-multisig' }
    },
    related: ['/docs/create-a-multisig', '/docs/timelock-guard-allowlist', '/docs/erc-4337-multisig']
  }
}
