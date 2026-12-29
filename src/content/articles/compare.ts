import type { ArticleBody } from '../types'
import { note, p, section, table, ul } from '../blocks'
import { hasLiveMainnet, liveNetworkNames } from '../../constants/liveNetworks'

export const compareArticles: Record<string, ArticleBody> = {
  '/compare/safe': {
    kicker: 'COMPARE',
    lead: 'Safe is the established choice: audited, and deployed on Ethereum and many other mainnets. MyMultiSig is a smaller, unaudited open-source project with built-in governance controls and tools for AI agents. For real funds today, use Safe. MyMultiSig fits learning, testing and agent experiments.',
    sections: [
      section(
        'How do they compare?',
        table(
          'MyMultiSig and Safe, checked December 2026',
          ['', 'MyMultiSig (0.5.0)', 'Safe'],
          [
            ['Live networks', liveNetworkNames, 'Ethereum, OP Mainnet and many other networks'],
            [
              'Professional audits',
              'None',
              'Several, for each major version. Certora and Ackee for 1.5.0'
            ],
            ['Contract licence', 'MIT', 'LGPL-3.0'],
            ['Approvals', 'Any threshold, signed offchain with EIP-712', 'Any threshold (n-of-m)'],
            [
              'Wallet contract',
              'A standalone contract with no upgrade path',
              'A small proxy that points to a shared contract'
            ],
            ['Timelock, allowlist, inactive-owner takeover', 'Built into [Extended wallets](/docs/simple-vs-extended)', 'Through modules and guards'],
            ['Modules and guards', 'Yes, both', 'Yes, both'],
            [
              'Spending limits',
              '[Native coin only, and unsafe on 0.5.0](/docs/spending-limits)',
              'Per token, once or repeating, through an audited module'
            ],
            ['ERC-4337', 'Built into Extended wallets (EntryPoint v0.7)', 'Through the Safe 4337 module'],
            [
              'AI agents',
              'MCP server, CLI, SDK, Claude Code plugin and scoped API keys',
              'SDK and AI agent quickstarts'
            ]
          ]
        )
      ),
      section(
        'When is Safe the better choice?',
        ul(
          'You hold funds you cannot afford to lose. Audits and years of use matter more than any feature.',
          ...(hasLiveMainnet ? [] : ['You need a mainnet. MyMultiSig is not deployed on one yet.']),
          'You rely on other apps recognising your wallet. Many of them support Safe directly.',
          'You need spending limits for tokens such as USDC.'
        )
      ),
      section(
        'When does MyMultiSig make sense?',
        ul(
          'You want to learn or teach how a multisig works, with free test coins and plain-language screens.',
          'You are building an [AI agent that proposes and co-signs](/use-cases/ai-agent-wallet), and want a human approval enforced onchain.',
          'You want to read all of the code. The contracts are small, and the app, API and SDK are open source under one licence.',
          'You prefer a timelock and an allowlist in the wallet itself over adding separate contracts.'
        ),
        note('**This page is written by the MyMultiSig project.** We have a stake in it, so the claims about Safe link to Safe’s own pages below. If something is out of date, [tell us](/contact).')
      )
    ],
    faq: [
      {
        q: 'Can I import a Safe into MyMultiSig?',
        a: 'No. The two use different contracts and signature formats. MyMultiSig only opens wallets created from its own contracts.'
      },
      {
        q: 'Can I move from one to the other?',
        a: 'Yes, by creating a new wallet and sending the assets to it. The address changes, so update everyone who pays you and any contract that names the old address as its owner.'
      },
      {
        q: 'Is MyMultiSig a fork of Safe?',
        a: 'No. It is a separate contract. Some ideas follow Safe’s patterns, such as the linked list of modules and approving a hash onchain.'
      }
    ],
    sources: [
      { label: 'Safe: supported networks', url: 'https://docs.safe.global/smart-account-supported-networks' },
      { label: 'Safe: audits', url: 'https://docs.safefoundation.org/security/audits' },
      { label: 'Safe: modules', url: 'https://docs.safefoundation.org/smart-account/modules' },
      { label: 'Safe: guards', url: 'https://docs.safefoundation.org/smart-account/guards' },
      {
        label: 'Safe: spending limits',
        url: 'https://help.safe.global/en/articles/40842-set-up-and-use-spending-limits'
      },
      { label: 'Safe smart account source and licence', url: 'https://github.com/safe-fndn/safe-smart-account' }
    ],
    related: ['/docs/security-model', '/docs/simple-vs-extended', '/compare/mpc-wallet']
  },

  '/compare/mpc-wallet': {
    kicker: 'COMPARE',
    lead: 'A multisig has several complete keys and a contract that counts approvals onchain. An MPC wallet has one key split into shares, which together produce a single ordinary signature offchain. Choose a multisig for rules anyone can verify, and MPC for chains without smart contracts.',
    sections: [
      section(
        'What are the main differences?',
        table(
          'Multisig and MPC wallets compared',
          ['', 'Multisig wallet', 'MPC wallet'],
          [
            ['Keys', 'Several independent keys', 'One key, split into shares'],
            ['Where the rule lives', 'In a smart contract, onchain', 'In the signing software, offchain'],
            ['What the network sees', 'Owners, threshold and approvals', 'One normal signature'],
            ['Chains', 'Those with smart contracts, or with built-in multisig support', 'Almost any chain'],
            ['Network fee', 'Higher: the contract checks each signature', 'The same as a normal transfer'],
            ['Changing the people', 'An onchain transaction. The address stays the same', 'Shares are reissued. The address stays the same'],
            ['Who you rely on', 'The contract’s code', 'The provider’s software, and often its servers']
          ]
        )
      ),
      section(
        'When is a multisig better?',
        ul(
          '**You have to prove who controls the funds.** Anyone can read the owners and the threshold from the contract.',
          '**You do not want to depend on a provider.** With an open contract, owners can approve and execute without any particular website.',
          '**You want rules beyond a count of approvals,** such as a [timelock or an allowlist](/docs/timelock-guard-allowlist), enforced onchain.'
        )
      ),
      section(
        'When is MPC better?',
        ul(
          '**You need chains without smart contracts,** or one setup across many different chains.',
          '**You want privacy.** An observer cannot see that several people are involved.',
          '**You send many transactions** and the extra fee of a contract wallet adds up.'
        )
      ),
      section(
        'Can I combine them?',
        p(
          'Yes. An owner of a multisig is just an address, so an MPC wallet can be one of the owners. Each owner seat is then protected by shares, and the threshold on top stays verifiable onchain.'
        )
      )
    ],
    faq: [
      {
        q: 'Do I have to create a new wallet to change a multisig’s threshold?',
        a: 'Not with MyMultiSig. The threshold and the owners are changed by a request that the current owners sign, and the address stays the same.'
      },
      {
        q: 'Is a multisig slower?',
        a: 'Approvals can be collected in parallel and take as long as people need to respond. The final step is a single transaction.'
      }
    ],
    sources: [
      { label: 'Ledger Academy: MPC wallets', url: 'https://www.ledger.com/academy/glossary/mpc-wallets' },
      { label: 'Halborn: what is an MPC wallet?', url: 'https://www.halborn.com/blog/post/what-is-an-mpc-wallet' },
      {
        label: 'Safe: MPC wallet vs multisig',
        url: 'https://safe.global/blog/mpc-wallet-vs-multisig-what-s-the-difference-'
      }
    ],
    related: ['/docs/what-is-a-multisig', '/compare/single-key-wallet', '/docs/eip-712-signatures']
  },

  '/compare/single-key-wallet': {
    kicker: 'COMPARE',
    lead: 'They solve different problems. A hardware wallet keeps one key away from malware, but whoever holds that key still decides alone. A multisig requires several keys, so one stolen, lost or misused key is not enough. For larger amounts, use both: a multisig whose owners sign with hardware wallets.',
    sections: [
      section(
        'Which risks does each one stop?',
        table(
          'What protects you against what',
          ['Risk', 'App wallet', 'Hardware wallet', 'Multisig (2-of-3)'],
          [
            ['Malware on your computer', 'No', 'Yes, if you check its screen', 'Mostly: it needs two owners’ devices'],
            ['Recovery phrase stolen', 'No', 'No', 'Yes, if only one is stolen'],
            ['Key and backup both lost', 'No', 'No', 'Yes. The other two still work'],
            ['One person acts alone', 'No', 'No', 'Yes'],
            ['Approving a malicious transaction', 'No', 'Partly', 'Partly: a second person looks at it'],
            ['A bug in a smart contract', 'Not affected', 'Not affected', 'Exposed to it']
          ]
        )
      ),
      section(
        'When is one key enough?',
        ul(
          'The money is yours alone, and the amount is one you could stand to lose.',
          'You trade or use apps every day and need to act in seconds.',
          'You would have to hold all the keys of the multisig yourself, in one place. That adds work without much safety.'
        )
      ),
      section(
        'When do I need a multisig?',
        ul(
          'The money belongs to more than one person, as in a [company](/use-cases/startup-treasury), a [community](/use-cases/dao-treasury) or a [family](/use-cases/shared-family-wallet).',
          'Losing a single device or phrase must not mean losing everything.',
          'Someone has to be able to show that no individual can move the funds.'
        )
      ),
      section(
        'What does a multisig cost me?',
        ul(
          '**A setup fee.** It is a contract, so creating it takes one transaction.',
          '**Slightly higher fees** for each transaction, because the contract checks the signatures.',
          '**Coordination.** Somebody has to respond before anything moves.',
          '**One network at a time.** The wallet exists on the chain where you created it. Sending funds to the same address on another chain can lose them.'
        )
      )
    ],
    faq: [
      {
        q: 'Can I use a Ledger or Trezor as a multisig owner?',
        a: 'Yes, through a wallet app that supports it, such as MetaMask. The device then signs your approvals. MyMultiSig has no direct hardware wallet connection.'
      },
      {
        q: 'Can I hold all the keys of a multisig myself?',
        a: 'Yes. It protects you against losing one device or backup, as long as you keep the keys in different places. It adds nothing if they are all stored together.'
      }
    ],
    related: ['/docs/what-is-a-multisig', '/compare/mpc-wallet', '/multisig-threshold-calculator']
  }
}
