import React from 'react'

import ArticleHub from '../../components/docs/ArticleHub'
import DataTable from '../../components/docs/DataTable'
import { entriesIn } from '../../content/catalog'

const Page: React.FC = () => (
  <ArticleHub
    eyebrow='COMPARE'
    title='Multisig compared with the alternatives'
    lead='A multisig is one of several ways to protect crypto, and MyMultiSig is one of several multisigs. These pages say when something else is the better choice.'
    entries={entriesIn('compare')}
  >
    <section className='flex flex-col gap-4'>
      <h2 className='font-display text-xl font-bold tracking-tight text-foreground md:text-2xl'>What should I use?</h2>
      <DataTable
        caption='Short answers by need'
        head={['You want to', 'Use', 'Why']}
        rows={[
          ['Hold small amounts and use apps daily', 'An app wallet', 'Fast, and nobody else is needed'],
          ['Protect your own savings', '[A hardware wallet](/compare/single-key-wallet)', 'The key never touches your computer'],
          ['Share serious funds on a mainnet today', '[Safe](/compare/safe)', 'Audited, and deployed on many networks'],
          ['Share control on chains without smart contracts', '[An MPC wallet](/compare/mpc-wallet)', 'It produces an ordinary signature'],
          ['Learn multisigs or test an AI agent with approvals', '[MyMultiSig](/create-multisig)', 'Free test coins, plain language and agent tools']
        ]}
      />
    </section>
  </ArticleHub>
)

export async function getStaticProps() {
  return {
    props: {
      title: 'Multisig wallet comparisons: Safe, MPC, hardware wallet',
      description:
        'Compare multisig wallets with Safe, MPC wallets and hardware wallets. Short answers on which one to use, including when MyMultiSig is not the right fit.',
      path: '/compare'
    }
  }
}

export default Page
