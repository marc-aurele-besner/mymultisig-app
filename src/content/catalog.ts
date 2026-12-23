import type { CatalogEntry, ContentGroup } from './types'

// Every reference article: the single list behind the docs hub, the footer, the
// command palette, the sitemap and /llms-full.txt. The body of each entry lives
// in src/content/articles. A page is added here first, so it is always linked.
export const catalog: CatalogEntry[] = [
  {
    path: '/docs/multisig-nonce-and-queue',
    group: 'run',
    title: 'Multisig nonces and the request queue',
    metaTitle: 'Multisig nonce explained: why requests get cancelled',
    description:
      'Why executing, cancelling or resetting one multisig request wipes the signatures on others, and how nonces decide the order of the queue.',
    keywords: ['cancelled', 'cascade', 'signatures wiped', 'order', 'pinned nonce', 'stuck'],
    datePublished: '2026-12-23',
    dateModified: '2026-12-23'
  },
  {
    path: '/docs/manage-owners-and-threshold',
    group: 'run',
    title: 'Add, remove or replace multisig owners',
    metaTitle: 'How to add or remove multisig owners and change threshold',
    description:
      'Change who controls a multisig: add, remove or replace an owner, raise or lower the threshold, and the mistakes that lock a wallet.',
    keywords: ['signer', 'co-signer', 'change threshold', 'rotate key', 'new owner'],
    datePublished: '2026-12-23',
    dateModified: '2026-12-23'
  },
  {
    path: '/docs/lost-owner-key',
    group: 'run',
    title: 'What happens if a multisig owner loses their key?',
    metaTitle: 'Lost a multisig owner key? What you can still do',
    description:
      'Whether a multisig survives a lost key depends on owners minus threshold. How to replace the lost owner, and how to prepare before it happens.',
    keywords: ['lost key', 'recovery', 'inactive owner', 'delegate', 'locked', 'seed phrase'],
    datePublished: '2026-12-23',
    dateModified: '2026-12-23'
  },
  {
    path: '/docs/simple-vs-extended',
    group: 'run',
    title: 'Simple or Extended multisig: which wallet type?',
    metaTitle: 'Simple vs Extended multisig wallets in MyMultiSig',
    description:
      'Compare the MyMultiSig wallet types feature by feature: Simple, Extended and Advanced, and which to pick for a team, a treasury or an agent.',
    keywords: ['wallet type', 'advanced', 'features', 'difference', 'choose'],
    datePublished: '2026-12-23',
    dateModified: '2026-12-23'
  },
  {
    path: '/docs/security-model',
    group: 'protect',
    title: 'Is MyMultiSig safe? Custody, audits and trust',
    metaTitle: 'Is MyMultiSig safe? Custody, audit status and risks',
    description:
      'What MyMultiSig can and cannot do with your wallet, what is not audited, known limits of version 0.5.0, and what happens if the site goes away.',
    keywords: ['security', 'audit', 'custody', 'trust', 'risk', 'hack', 'non-custodial', 'shutdown'],
    datePublished: '2026-12-23',
    dateModified: '2026-12-23'
  },
  {
    path: '/docs/timelock-guard-allowlist',
    group: 'protect',
    title: 'Timelock, guard and allowlist on a multisig',
    metaTitle: 'Multisig timelock, transaction guard and allowlist',
    description:
      'Three onchain controls on top of the threshold: delay sensitive calls, screen them with a guard contract, or restrict where funds can go.',
    keywords: ['delay', 'schedule', 'whitelist', 'allowed target', 'governance'],
    datePublished: '2026-12-23',
    dateModified: '2026-12-23'
  },
  {
    path: '/docs/spending-limits',
    group: 'protect',
    title: 'Daily spending limits on a multisig',
    metaTitle: 'Multisig daily spending limits: how they work',
    description:
      'Let one owner spend up to a daily cap without other signatures. How the 24-hour window works, and why not to use it on version 0.5.0 wallets.',
    keywords: ['allowance', 'daily limit', 'petty cash', 'single signer', 'cap'],
    datePublished: '2026-12-23',
    dateModified: '2026-12-23'
  },
  {
    path: '/docs/session-keys',
    group: 'protect',
    title: 'Session keys for a multisig wallet',
    metaTitle: 'Session keys for a multisig: scope, budget and expiry',
    description:
      'Give a bot, agent or hot wallet temporary access to chosen contracts, with an expiry and a native-coin budget, without sharing an owner key.',
    keywords: ['temporary key', 'bot', 'hot wallet', 'delegate', 'permission', 'expiry'],
    datePublished: '2026-12-23',
    dateModified: '2026-12-23'
  },
  {
    path: '/docs/eip-712-signatures',
    group: 'build',
    title: 'How EIP-712 multisig signatures work',
    metaTitle: 'EIP-712 multisig signatures: fields, domain, versions',
    description:
      'The exact typed data MyMultiSig owners sign, how it differs between wallet versions, and how the contract turns signatures into an execution.',
    keywords: ['typed data', 'offchain signature', 'domain separator', 'typehash', 'validUntil', 'ecrecover'],
    datePublished: '2026-12-23',
    dateModified: '2026-12-23'
  },
  {
    path: '/docs/eip-1271-message-signing',
    group: 'build',
    title: 'Sign a message with a multisig (EIP-1271)',
    metaTitle: 'How to sign a message with a multisig (EIP-1271)',
    description:
      'A contract wallet has no private key, so it proves a signature through EIP-1271. The two ways a MyMultiSig wallet signs a message, and their limits.',
    keywords: ['isValidSignature', 'sign message', 'login', 'siwe', 'contract signature'],
    datePublished: '2026-12-23',
    dateModified: '2026-12-23'
  },
  {
    path: '/docs/erc-4337-multisig',
    group: 'build',
    title: 'ERC-4337 account abstraction on a multisig',
    metaTitle: 'ERC-4337 multisig: UserOperations, bundler, paymaster',
    description:
      'How an Extended MyMultiSig wallet works as an ERC-4337 smart account: EntryPoint v0.7, threshold-signed UserOperations, bundlers and paymasters.',
    keywords: ['account abstraction', 'userop', 'bundler', 'paymaster', 'entrypoint', 'gasless', 'smart account'],
    datePublished: '2026-12-23',
    dateModified: '2026-12-23'
  },
  {
    path: '/docs/typescript-sdk',
    group: 'build',
    title: 'Create and run a multisig from TypeScript',
    metaTitle: 'TypeScript multisig SDK: propose, sign and execute',
    description:
      'Use the mymultisig-sdk npm package to read a multisig, propose a transaction, verify signatures and execute from a script, bot or backend.',
    keywords: ['sdk', 'npm', 'viem', 'script', 'automation', 'programmatic', 'javascript'],
    datePublished: '2026-12-23',
    dateModified: '2026-12-23'
  },
  {
    path: '/docs/contract-errors',
    group: 'build',
    title: 'MyMultiSig contract errors and their fixes',
    metaTitle: 'Multisig contract errors: selectors, causes and fixes',
    description:
      'Every custom error a MyMultiSig contract can revert with, its 4-byte selector, what it means and how to fix the common ones.',
    keywords: ['revert', 'execution reverted', 'custom error', 'selector', 'InvalidSignatures', 'NonceTooLow', 'debug'],
    datePublished: '2026-12-23',
    dateModified: '2026-12-23'
  },
  {
    path: '/docs/api-reference',
    group: 'build',
    title: 'MyMultiSig REST API reference',
    metaTitle: 'MyMultiSig REST API: endpoints, scopes and auth',
    description:
      'Every documented endpoint of the MyMultiSig API: request queue, wallets, address book, assets and API keys, with the scope each one needs.',
    keywords: ['rest', 'endpoint', 'openapi', 'api key', 'bearer', 'scope', 'http'],
    datePublished: '2026-12-23',
    dateModified: '2026-12-23'
  },
  {
    path: '/multisig-threshold-calculator',
    group: 'tool',
    title: 'Multisig threshold calculator',
    metaTitle: 'Multisig threshold calculator: 2-of-3, 3-of-5 and more',
    description:
      'Pick owners and threshold to see how many keys you can lose, how many an attacker needs, and the odds of each. Compares 2-of-2, 2-of-3 and 3-of-5.',
    keywords: ['2 of 3', '3 of 5', 'how many signers', 'm of n', 'quorum', 'choose threshold'],
    datePublished: '2026-12-23',
    dateModified: '2026-12-23'
  },
  {
    path: '/use-cases/dao-treasury',
    group: 'use-case',
    title: 'A multisig for a DAO or community treasury',
    metaTitle: 'DAO treasury multisig: owners, threshold and controls',
    description:
      'How to set up a community treasury multisig: 3-of-5 or larger, public owners, a timelock on admin changes, and a routine for paying contributors.',
    keywords: ['dao', 'community', 'grants', 'council', 'treasury'],
    datePublished: '2026-12-23',
    dateModified: '2026-12-23'
  },
  {
    path: '/use-cases/startup-treasury',
    group: 'use-case',
    title: 'A multisig for a startup or small company',
    metaTitle: 'Startup crypto treasury: a multisig for co-founders',
    description:
      'Set up company crypto so no founder can move it alone and no lost laptop can freeze it: 2-of-3 owners, roles, payouts and offboarding.',
    keywords: ['company', 'founders', 'business', 'payroll', 'cofounder'],
    datePublished: '2026-12-23',
    dateModified: '2026-12-23'
  },
  {
    path: '/use-cases/ai-agent-wallet',
    group: 'use-case',
    title: 'Give an AI agent a wallet without full control',
    metaTitle: 'AI agent crypto wallet with human approval (multisig)',
    description:
      'Let an AI agent propose and co-sign payments while a human approves every one. Three setups, from read-only to session keys, and what each risks.',
    keywords: ['ai agent', 'claude', 'mcp', 'human in the loop', 'autonomous', 'bot wallet'],
    datePublished: '2026-12-23',
    dateModified: '2026-12-23'
  },
  {
    path: '/use-cases/shared-family-wallet',
    group: 'use-case',
    title: 'A shared crypto wallet for family or friends',
    metaTitle: 'Shared crypto wallet for family, couples or friends',
    description:
      'Hold crypto together without one person holding the key. Which threshold suits a couple, a family or a group, and how to plan for a lost phone.',
    keywords: ['couple', 'family', 'friends', 'inheritance', 'savings', 'joint wallet'],
    datePublished: '2026-12-23',
    dateModified: '2026-12-23'
  },
  {
    path: '/use-cases/contract-admin',
    group: 'use-case',
    title: 'A multisig as smart contract owner or admin',
    metaTitle: 'Multisig as smart contract owner: setup and transfer',
    description:
      'Move the owner or admin role of a smart contract from one deployer key to a multisig: transfer safely, call admin functions and add a delay.',
    keywords: ['ownable', 'admin key', 'upgrade', 'deployer', 'protocol', 'transferOwnership'],
    datePublished: '2026-12-23',
    dateModified: '2026-12-23'
  },
  {
    path: '/compare/safe',
    group: 'compare',
    title: 'MyMultiSig vs Safe',
    metaTitle: 'MyMultiSig vs Safe: an honest multisig comparison',
    description:
      'Networks, audits, licence, modules, spending limits and agent tooling compared. Safe is the choice for real funds today; when MyMultiSig fits.',
    keywords: ['gnosis safe', 'alternative', 'safe wallet', 'versus'],
    datePublished: '2026-12-23',
    dateModified: '2026-12-23'
  },
  {
    path: '/compare/mpc-wallet',
    group: 'compare',
    title: 'Multisig vs MPC wallet',
    metaTitle: 'Multisig vs MPC wallet: differences and when to use each',
    description:
      'A multisig checks several keys onchain; an MPC wallet splits one key offchain. Compare transparency, fees, chain support and changing signers.',
    keywords: ['mpc', 'threshold signature', 'tss', 'key shares', 'versus'],
    datePublished: '2026-12-23',
    dateModified: '2026-12-23'
  },
  {
    path: '/compare/single-key-wallet',
    group: 'compare',
    title: 'Multisig vs a normal or hardware wallet',
    metaTitle: 'Multisig vs hardware wallet: do you need both?',
    description:
      'A hardware wallet protects one key; a multisig removes the single key as a point of failure. What each one stops, and how to combine them.',
    keywords: ['ledger', 'trezor', 'metamask', 'cold wallet', 'eoa', 'hardware wallet', 'versus'],
    datePublished: '2026-12-23',
    dateModified: '2026-12-23'
  }]

export const entriesIn = (group: ContentGroup): CatalogEntry[] => catalog.filter((entry) => entry.group === group)

export const findEntry = (path: string): CatalogEntry => {
  const entry = catalog.find((item) => item.path === path)
  if (entry == null) throw new Error(`No catalog entry for ${path}`)
  return entry
}
