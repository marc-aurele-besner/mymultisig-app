import React from 'react'
import Head from 'next/head'
import Link from 'next/link'

import GuideLayout, { GuideSection, GuideText, GuideList, GuideNote } from '../../components/docs/GuideLayout'
import { GUIDE_DATES, guidePageProps, guideStructuredData } from '../../components/docs/guideMeta'
import Term from '../../components/common/Term'

const structuredData = {
  '@context': 'https://schema.org',
  '@type': 'Article',
  headline: 'What is a multisig wallet?',
  description:
    'A plain-language explanation of multi-signature wallets: how approval thresholds work, when to use one, and what MyMultiSig enforces onchain.',
  ...guideStructuredData('what-is-a-multisig')
}

const Page: React.FC = () => {
  return (
    <>
      <Head>
        <script type='application/ld+json' dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }} />
      </Head>
      <GuideLayout
        updated={GUIDE_DATES['what-is-a-multisig'].dateModified}
        kicker='CONCEPTS'
        title='What is a multisig?'
        lead='A multisig (multi-signature) wallet is a shared wallet that requires multiple people to approve a transaction before it can be executed. No single person can move funds alone.'
        cta={{
          title: 'Ready to set one up?',
          text: 'Create a multisig in one transaction, or follow the guided setup step by step.',
          primary: { label: 'Create a multisig', href: '/create-multisig' },
          secondary: { label: 'Follow the guided setup', href: '/get-started' }
        }}
        related={[
          { title: 'Create a multisig', href: '/docs/create-a-multisig' },
          { title: 'Multisig threshold calculator', href: '/multisig-threshold-calculator' },
          { title: 'Multisig compared with the alternatives', href: '/compare' }
        ]}
      >
        <GuideSection title='The problem with a single key'>
          <GuideText>
            A regular wallet is controlled by one private <Term id='key' />. Whoever holds that key has complete control: they can
            send funds anywhere, at any time, with no oversight. That is fine for personal spending money, but it
            becomes a liability the moment the wallet holds funds that belong to more than one person — a team
            treasury, a community fund, protocol reserves. One compromised laptop, one lost seed phrase, or one bad
            actor is all it takes.
          </GuideText>
        </GuideSection>

        <GuideSection title='How a multisig fixes it'>
          <GuideText>
            A multisig is a <strong>smart contract</strong> that holds the funds instead of any individual. The
            contract keeps a list of <strong>owners</strong> and a <strong>threshold</strong> — the number of owner
            approvals a transaction needs before it can run. A &ldquo;2 of 3&rdquo; multisig has three owners and
            executes only when at least two of them approve.
          </GuideText>
          <GuideList>
            <li>
              <strong>No single point of failure.</strong> One leaked key cannot drain the wallet — an attacker would
              need to compromise enough keys to meet the threshold.
            </li>
            <li>
              <strong>Built-in accountability.</strong> Every transaction is proposed, reviewed, and approved by
              multiple people before it moves funds.
            </li>
            <li>
              <strong>Enforced by the blockchain.</strong> The rules live in the wallet&rsquo;s code{' '}
              (<Term id='onchain' />), not in a company policy. Nobody — including the app you use to manage it — can
              bypass the threshold.
            </li>
          </GuideList>
        </GuideSection>

        <GuideSection title='Choosing a threshold'>
          <GuideText>
            The threshold is a trade-off between security and convenience. Higher thresholds are harder to abuse but
            also harder to operate — if too many owners lose access, funds can be stuck. Common setups:
          </GuideText>
          <GuideList>
            <li>
              <strong>2 of 3</strong> — a solid default for small teams: one lost key does not lock the wallet, one
              stolen key does not empty it.
            </li>
            <li>
              <strong>3 of 5</strong> — common for DAOs and larger treasuries; tolerates two unavailable owners.
            </li>
            <li>
              <strong>2 of 2</strong> — maximum mutual control, but a single lost key freezes the funds. Use with
              care.
            </li>
          </GuideList>
        </GuideSection>

        <GuideSection title='How MyMultiSig implements it'>
          <GuideText>
            MyMultiSig creates each wallet as its own lightweight, open-source contract, on any of the{' '}
            <Link href='/networks'>networks where it is live</Link>. Owners approve a transaction with a{' '}
            <Term id='signature' /> from their own wallet, which shows the details in readable form. Approving sends
            nothing to the network, so it costs no <Term id='gas' />. Once the threshold is met, any owner sends one
            final transaction, and the contract checks every approval before anything moves.
          </GuideText>
          <GuideNote>
            <strong>Early-stage project:</strong> the contracts are open-source and available for review, but they have
            not been professionally audited. Use at your own risk, and try it on a <Term id='testnet' /> first.
          </GuideNote>
        </GuideSection>

        <GuideSection title='Next steps'>
          <GuideText>
            Ready to try it? <Link href='/docs/create-a-multisig'>Create a multisig</Link> in a few minutes, or{' '}
            <Link href='/docs/import-a-multisig'>import one you already deployed</Link>.
          </GuideText>
        </GuideSection>
      </GuideLayout>
    </>
  )
}

export async function getStaticProps() {
  return {
    props: {
      title: 'What is a multisig wallet? Owners and thresholds explained',
      description:
        'A plain-language guide to multi-signature wallets: how approval thresholds work, when shared control beats a single key, and how MyMultiSig enforces it onchain.',
      path: '/docs/what-is-a-multisig',
      ...guidePageProps('what-is-a-multisig')
    }
  }
}

export default Page
