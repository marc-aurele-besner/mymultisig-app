import React from 'react'
import Head from 'next/head'

import DataTable from '../components/docs/DataTable'
import GuideLayout, { GuideList, GuideNote, GuideSection, GuideText } from '../components/docs/GuideLayout'
import InlineText from '../components/docs/InlineText'
import ThresholdCalculator from '../components/docs/ThresholdCalculator'
import { articleStructuredData } from '../components/docs/guideMeta'
import { findEntry } from '../content/catalog'
import { analyseThreshold, formatChance } from '../utils/thresholdMath'

const entry = findEntry('/multisig-threshold-calculator')

const EXAMPLE_CHANCE = 0.05

const setups: { owners: number; threshold: number; fits: string }[] = [
  { owners: 2, threshold: 1, fits: 'Convenience for two people who trust each other fully' },
  { owners: 2, threshold: 2, fits: 'Rarely a good idea: one lost key freezes it' },
  { owners: 3, threshold: 2, fits: 'Couples, co-founders and small teams' },
  { owners: 4, threshold: 3, fits: 'Four partners who want a clear majority' },
  { owners: 5, threshold: 3, fits: 'Companies and community treasuries' },
  { owners: 7, threshold: 4, fits: 'Larger councils' },
  { owners: 9, threshold: 5, fits: 'Protocols with many independent signers' }
]

const rows = setups.map(({ owners, threshold, fits }) => {
  const result = analyseThreshold(owners, threshold, EXAMPLE_CHANCE, EXAMPLE_CHANCE)
  return [
    `${threshold}-of-${owners}`,
    String(result.canLose),
    formatChance(result.freezeChance),
    formatChance(result.theftChance),
    fits
  ]
})

const faq = [
  {
    q: 'Is 2-of-3 or 3-of-5 better?',
    a: '2-of-3 is easier to run and survives one lost key. 3-of-5 survives two lost keys and makes theft harder, but needs three people for every transaction. Choose 3-of-5 when you have five people who really respond.'
  },
  {
    q: 'Why not require every owner to sign?',
    a: 'Because then losing a single key freezes the funds for good. With five owners who all have to sign, there are five ways to lose access and no way to recover.'
  },
  {
    q: 'What is the highest number of owners in MyMultiSig?',
    a: 'The contract accepts up to 65,535, but each extra signature adds to the network fee and each extra person slows approvals. Few groups need more than nine.'
  }
]

const structuredData = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'WebApplication',
      name: entry.title,
      description: entry.description,
      applicationCategory: 'UtilitiesApplication',
      operatingSystem: 'Web',
      isAccessibleForFree: true,
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
      ...articleStructuredData(entry.path, entry)
    },
    {
      '@type': 'FAQPage',
      mainEntity: faq.map((item) => ({
        '@type': 'Question',
        name: item.q,
        acceptedAnswer: { '@type': 'Answer', text: item.a }
      }))
    }
  ]
}

const Page: React.FC = () => (
  <>
    <Head>
      <script type='application/ld+json' dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }} />
    </Head>
    <GuideLayout
      kicker='CALCULATOR'
      title={entry.title}
      lead='For most small groups, 2-of-3 is the right multisig threshold: one key can be lost, and no single key can spend. With five or more dependable owners, use 3-of-5. Try your own numbers below.'
      updated={entry.dateModified}
      related={[
        { title: 'What happens if a multisig owner loses their key?', href: '/docs/lost-owner-key' },
        { title: 'Add, remove or replace multisig owners', href: '/docs/manage-owners-and-threshold' },
        { title: 'What people use a multisig for', href: '/use-cases' }
      ]}
    >
      <ThresholdCalculator />

      <GuideSection title='How do the common setups compare?'>
        <DataTable
          caption={`Common multisig setups, if each key has a ${formatChance(EXAMPLE_CHANCE)} chance of being lost and a ${formatChance(EXAMPLE_CHANCE)} chance of being stolen`}
          head={['Setup', 'Keys you can lose', 'Chance of frozen funds', 'Chance of theft', 'Fits']}
          rows={rows}
        />
        <GuideText>
          For comparison, a wallet with one key and the same assumptions has a {formatChance(EXAMPLE_CHANCE)} chance of
          each.
        </GuideText>
      </GuideSection>

      <GuideSection title='How is it calculated?'>
        <GuideText>
          With <em>n</em> owners and a threshold of <em>m</em>, funds freeze when fewer than <em>m</em> keys are left,
          so when at least <em>n − m + 1</em> are lost. They can be stolen when an attacker holds at least <em>m</em>{' '}
          keys. Both chances come from the binomial distribution.
        </GuideText>
        <GuideNote>
          <strong>The 5% is an example, not a measurement.</strong> The maths also assumes that keys fail independently.
          Three keys on one laptop, or in one house, fail together, and the real risk is then far higher than the number
          shown.
        </GuideNote>
      </GuideSection>

      <GuideSection title='How do I choose a threshold?'>
        <GuideList>
          {[
            '**Leave at least one spare owner.** The number of owners should be higher than the threshold.',
            '**Ask for more than half.** Then two rival groups can never both reach the threshold.',
            '**Count people who respond,** not titles. An owner who never answers is a lost key.',
            '**Keep an AI agent below the threshold.** It should never be able to [approve alone](/use-cases/ai-agent-wallet).',
            '**Review it when people change.** You can [change owners and threshold](/docs/manage-owners-and-threshold) later without a new address.'
          ].map((item) => (
            <li key={item}>
              <InlineText>{item}</InlineText>
            </li>
          ))}
        </GuideList>
      </GuideSection>

      <GuideSection title='Common questions'>
        {faq.map((item) => (
          <div key={item.q}>
            <h3 className='text-sm font-semibold text-foreground'>{item.q}</h3>
            <p className='mt-1.5 text-sm leading-relaxed text-muted-foreground'>{item.a}</p>
          </div>
        ))}
      </GuideSection>
    </GuideLayout>
  </>
)

export async function getStaticProps() {
  return {
    props: {
      title: entry.metaTitle,
      description: entry.description,
      path: entry.path,
      datePublished: entry.datePublished,
      dateModified: entry.dateModified
    }
  }
}

export default Page
