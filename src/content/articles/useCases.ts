import type { ArticleBody } from '../types'
import { ol, p, section, statusNote, table, ul } from '../blocks'

export const useCaseArticles: Record<string, ArticleBody> = {
  '/use-cases/dao-treasury': {
    kicker: 'USE CASE',
    lead: 'A community treasury should need several approvals from people who do not depend on each other. A common shape is 3-of-5 or 4-of-7, with the owner addresses published, a delay on changes to the wallet itself, and one batched payout on a fixed day.',
    sections: [
      section(
        'Which setup fits a community treasury?',
        table(
          'Suggested starting point for a DAO treasury',
          ['Setting', 'Start with', 'Reason'],
          [
            ['Owners', '5 to 7 elected people', 'Enough to cover holidays and lost keys, few enough to reach.'],
            ['Threshold', '3-of-5 or 4-of-7', 'More than half, so two rival groups can never both approve.'],
            ['Wallet type', '[Extended](/docs/simple-vs-extended)', 'It has the timelock and the allowlist.'],
            ['Timelock', '24 to 72 hours on admin changes', 'The community can see and react to an owner change.'],
            ['Alerts', 'A shared channel', 'Every new request is visible at once.']
          ]
        ),
        statusNote()
      ),
      section(
        'How does a payout round work?',
        ol(
          'The community decides in its usual place, such as a forum or a token vote.',
          'One owner builds a single request with every payment in it and links the decision in the description.',
          'The other owners compare the recipients and amounts with the decision, then sign for free.',
          'Any owner executes. All payments go out in one transaction, for one network fee.'
        ),
        p(
          'Avoid opening one request per contributor. Requests share the wallet’s nonce, so [executing one invalidates the signatures on the others](/docs/multisig-nonce-and-queue).'
        )
      ),
      section(
        'How do members check the treasury?',
        ul(
          '**Onchain:** owners, threshold and every executed transaction can be read by anyone on a block explorer.',
          '**In the open:** publish the wallet address, who holds each owner seat and when seats are up for election.',
          '**In chat:** connect [Slack, Discord or Telegram](/integration) so new requests are announced in a channel.'
        )
      ),
      section(
        'What does a multisig not solve?',
        p(
          'It does not bind the owners to the vote. If enough of them agree, they can ignore the community’s decision. Choose owners from different groups, keep terms short, and use the timelock so there is time to respond.'
        )
      )
    ],
    faq: [
      {
        q: 'Should the threshold be all of the owners?',
        a: 'No. With 5-of-5 a single lost key, or one owner who stops answering, freezes the treasury for good.'
      },
      {
        q: 'How do we change owners after an election?',
        a: 'Use Replace owner for each seat. It swaps two addresses in one transaction and keeps the wallet at full strength throughout.'
      }
    ],
    related: ['/docs/timelock-guard-allowlist', '/docs/manage-owners-and-threshold', '/multisig-threshold-calculator']
  },

  '/use-cases/startup-treasury': {
    kicker: 'USE CASE',
    lead: 'For a small company, a 2-of-3 multisig is a good default: two founders plus a third person or a backup key kept offline. No founder can move the money alone, and losing one laptop does not freeze the company.',
    sections: [
      section(
        'Who should the owners be?',
        table(
          'Owner setups for a small company',
          ['Company', 'Setup', 'What it means day to day'],
          [
            ['Two founders', '2-of-3 with an offline backup key', 'Both founders sign. The backup replaces a lost key.'],
            ['Two founders and a finance lead', '2-of-3', 'Any two of them can pay an invoice.'],
            ['Larger team', '3-of-5', 'Slower, but two keys can be lost or leave at once.']
          ]
        ),
        p(
          'A 2-of-2 looks fair and is risky: one lost key locks the money forever. Add a third key, even if it stays in a safe. The [threshold calculator](/multisig-threshold-calculator) puts numbers on it.'
        ),
        statusNote()
      ),
      section(
        'How do we pay people and invoices?',
        ol(
          'Whoever handles finance proposes the payment and puts the invoice number in the description.',
          'A second owner checks the address against a source other than the message it arrived in.',
          'They sign, and either of them executes.',
          'For payroll, put every salary in one batched request, so the team signs once a month.'
        ),
        p('Save the addresses you pay often in the wallet’s address book. A name next to an address makes a swapped one easier to spot.')
      ),
      section(
        'What do we do when someone leaves?',
        p(
          'Replace their owner address on their last day, before other access is closed. As long as they are an owner, their signature counts. The steps are in [add, remove or replace owners](/docs/manage-owners-and-threshold).'
        )
      ),
      section(
        'What about bookkeeping?',
        ul(
          'The wallet has one address for the whole life of the company, so its history on a block explorer is a complete ledger.',
          'Request descriptions are kept in the app with the submitter and the signers. Export or copy what your accountant needs, since they are not stored onchain.',
          'MyMultiSig does not produce tax reports or handle fiat payments.'
        )
      )
    ],
    faq: [
      {
        q: 'Is a multisig a legal company account?',
        a: 'No. It controls who can move the funds technically. Ownership, signing authority and reporting still depend on your company’s documents and local law.'
      },
      {
        q: 'Can our accountant see the wallet without being able to spend?',
        a: 'Yes. The address and its history are public, so anyone you give the address to can follow it. Only owners can approve.'
      }
    ],
    related: ['/docs/create-a-multisig', '/docs/lost-owner-key', '/compare/single-key-wallet']
  },

  '/use-cases/ai-agent-wallet': {
    kicker: 'USE CASE',
    lead: 'Make the agent one owner of a multisig whose threshold it cannot reach alone. In a 2-of-3 with two humans, the agent can prepare and co-sign a payment, but nothing moves until a person signs too. The rule is enforced by the contract, not by the prompt.',
    sections: [
      section(
        'Which setup gives the agent how much power?',
        table(
          'Three ways to connect an agent, from least to most power',
          ['Setup', 'The agent can', 'It cannot', 'If the agent is tricked'],
          [
            [
              '**Propose only** (API key)',
              'Read the queue and add requests',
              'Sign or execute',
              'You get a bad request to reject.'
            ],
            [
              '**Co-signer** (own owner key, 2-of-3)',
              'Also sign, and execute once a human has signed',
              'Reach the threshold alone',
              'One human check is left. Read what you sign.'
            ],
            [
              '**[Session key](/docs/session-keys)** (Extended wallet)',
              'Call chosen contracts alone until it expires',
              'Leave its contracts, functions, time or native budget',
              'It can lose what the grant allows.'
            ]
          ]
        ),
        p('Start with propose only. Move up when you have seen the agent’s requests for a while and they are boring.'),
        statusNote()
      ),
      section(
        'How do I set up the co-signer version?',
        ol(
          'Create a 2-of-3 multisig on a testnet with two human owners.',
          'Generate a new key for the agent. Do not reuse one of yours.',
          'Add the agent’s address as an owner, and keep the threshold at 2 or more.',
          'Create an API key limited to this wallet, with an expiry.',
          'Connect the MCP server. The [AI agents guide](/docs/ai-agents) has the commands for Claude, Cursor and other clients.'
        )
      ),
      section(
        'What stops the agent from acting alone?',
        ul(
          '**The contract:** it refuses any transaction with fewer approvals than the threshold.',
          '**The MCP server:** it will not execute a request that only the agent has signed, and will not deploy a wallet the agent could run alone.',
          '**The API key:** its scopes decide what the agent can do on the site, and it can never sign a transaction.',
          '**Decoded requests:** the agent and the app show what a call does, with warnings for owner changes, unlimited approvals and DELEGATECALLs.'
        )
      ),
      section(
        'What can still go wrong?',
        ul(
          '**You approve without reading.** The human signature is the control. An approval given out of habit is worth nothing.',
          '**Prompt injection.** An invoice or web page can tell the agent to pay another address. Compare the recipient with a source the agent did not supply.',
          '**A leaked agent key.** It counts as one approval. Replace that owner straight away.'
        )
      )
    ],
    faq: [
      {
        q: 'Does the agent’s private key get sent to MyMultiSig?',
        a: 'No. The MCP server, CLI and SDK run on your machine and sign there. The site only receives signatures.'
      },
      {
        q: 'Which agents work with it?',
        a: 'Any client that supports the Model Context Protocol, including Claude Code, Claude Desktop and Cursor. Scripts can use the CLI, the TypeScript SDK or the REST API.'
      }
    ],
    cta: {
      title: 'Connect an agent',
      text: 'Create a scoped API key, then add the MCP server to your client.',
      primary: { label: 'Read the setup guide', href: '/docs/ai-agents' },
      secondary: { label: 'Explore Agents & API', href: '/agents' }
    },
    related: ['/docs/ai-agents', '/docs/session-keys', '/docs/typescript-sdk']
  },

  '/use-cases/shared-family-wallet': {
    kicker: 'USE CASE',
    lead: 'A multisig lets a couple, a family or a group of friends hold crypto together without one person keeping the only key. For two people, use 2-of-3 with a third key kept somewhere safe, so a lost phone does not lock you both out.',
    sections: [
      section(
        'Which threshold fits your group?',
        table(
          'Setups for people who share money',
          ['Group', 'Setup', 'Good because', 'Watch out for'],
          [
            ['Couple', '2-of-3, third key stored offline', 'Both agree, and one lost phone is fine', 'Agree who knows where the third key is'],
            ['Couple, for small amounts', '1-of-2', 'Either can pay at any time', 'Either can also empty it'],
            ['Parents and adult children', '2-of-4', 'Any two can act', 'Any two can act without the others'],
            ['Friends saving for a trip', '3-of-5', 'No pair can run off with it', 'Three people have to respond']
          ]
        ),
        statusNote()
      ),
      section(
        'What does everyone need?',
        ul(
          'Their own wallet app, such as MetaMask or Coinbase Wallet, on their own phone or computer.',
          'A written backup of their recovery phrase, kept offline and not shared with the others.',
          'A few coins of the network for fees, for whoever sends the final transaction. Approving is free.'
        ),
        p('New to this? [What is a multisig?](/docs/what-is-a-multisig) explains the idea without assuming you know the words.')
      ),
      section(
        'What if someone dies or cannot sign?',
        p(
          'The wallet works as long as the others can reach the threshold. In a 2-of-3, the surviving partner and the stored third key are enough. Make sure they know that the wallet exists, where the third key is and how to use it. Practise once together with a small amount.'
        ),
        p(
          '[Extended wallets](/docs/simple-vs-extended) add a second option: name a delegatee who can take over an owner’s seat after a period of inactivity you choose, of at least 7 days.'
        ),
        p('A multisig is not a will. It decides who can move the funds, not who legally owns them.')
      ),
      section(
        'What if we fall out?',
        p(
          'Nobody can take the money alone, and nobody can be removed without the threshold agreeing. In a 2-of-2, or a 2-of-3 where nobody can reach the third key, that also means the funds stay put until you agree. Decide in advance who holds the deciding key.'
        )
      )
    ],
    faq: [
      {
        q: 'Do we all have to be online at the same time?',
        a: 'No. Each person can approve whenever it suits them. The request waits in the queue until enough people have signed.'
      },
      {
        q: 'Does the wallet earn interest?',
        a: 'No. MyMultiSig only holds and sends funds. It is not a savings product.'
      }
    ],
    related: ['/docs/what-is-a-multisig', '/docs/lost-owner-key', '/docs/create-a-multisig']
  },

  '/use-cases/contract-admin': {
    kicker: 'USE CASE',
    lead: 'Transfer the owner or admin role of your smart contract to a multisig, so that no single deployer key can upgrade, pause or drain it. Test the multisig with a real transaction first: handing ownership to a wallet you cannot operate is permanent.',
    sections: [
      section(
        'How do I transfer ownership safely?',
        ol(
          '**Create the multisig on the same network** as the contract. A wallet address on another chain is not the same wallet.',
          '**Prove that it works.** Execute one small request with the signatures you will use later.',
          '**Transfer the role** from the deployer key. For OpenZeppelin’s `Ownable` that is `transferOwnership(multisig)`.',
          '**Accept it, if required.** With `Ownable2Step` the multisig has to call `acceptOwnership()`, which you propose as a contract call. Nothing changes until it executes.',
          '**Check on a block explorer** that `owner()` returns the multisig address.',
          '**Look for other roles.** Proxy admins, minters and pausers are often separate, and still sit with the deployer.'
        ),
        p('If you can choose, use `Ownable2Step`. A mistyped address can never accept, so the old owner stays in control.')
      ),
      section(
        'How do I call an admin function afterwards?',
        p(
          'Open the multisig, choose **Build request** and pick the contract-call template. Enter the contract’s address and the function. Owners see the decoded call before they sign. Several calls that belong together, such as an upgrade and its migration, can go in one batch that reverts as a whole if any step fails.'
        )
      ),
      section(
        'Which setup fits a protocol?',
        table(
          'Suggested controls for contract administration',
          ['Role', 'Threshold', 'Delay'],
          [
            ['Upgrades and ownership', '3-of-5 or higher', 'Yes, so users can react before it takes effect'],
            ['Parameter changes', '2-of-3 or 3-of-5', 'Short, or none'],
            ['Emergency pause', 'Low, in a separate wallet', 'None. Speed matters more here']
          ]
        ),
        p(
          'The wallet’s own [timelock](/docs/timelock-guard-allowlist) covers changes to the wallet and transfers above an amount you set. It does not delay calls to other contracts that move no native coin. To delay an upgrade, put a separate timelock contract between the multisig and your protocol.'
        ),
        statusNote()
      )
    ],
    faq: [
      {
        q: 'Can I undo the transfer?',
        a: 'Only from the multisig. Once it is the owner, it can transfer the role again with enough signatures. The old deployer key has no say any more.'
      },
      {
        q: 'Can the multisig deploy contracts too?',
        a: 'Not directly. It makes calls to existing addresses. Deploy from a normal key or through a factory contract, then transfer ownership.'
      }
    ],
    sources: [
      {
        label: 'OpenZeppelin Contracts: access control and Ownable2Step',
        url: 'https://docs.openzeppelin.com/contracts/5.x/api/access'
      }
    ],
    related: ['/docs/timelock-guard-allowlist', '/docs/propose-sign-execute', '/multisig-threshold-calculator']
  }
}
