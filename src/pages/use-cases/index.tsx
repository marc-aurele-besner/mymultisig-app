import React from 'react'

import ArticleHub from '../../components/docs/ArticleHub'
import DataTable from '../../components/docs/DataTable'
import { entriesIn } from '../../content/catalog'

const Page: React.FC = () => (
  <ArticleHub
    eyebrow='USE CASES'
    title='What people use a multisig for'
    lead='A multisig helps whenever one person, one device or one program should not be able to move funds alone. The right number of owners depends on who shares the wallet.'
    entries={entriesIn('use-case')}
  >
    <section className='flex flex-col gap-4'>
      <h2 className='font-display text-xl font-bold tracking-tight text-foreground md:text-2xl'>
        Which setup fits which situation?
      </h2>
      <DataTable
        caption='Starting points by situation'
        head={['Situation', 'Setup', 'Main reason']}
        rows={[
          ['[DAO or community](/use-cases/dao-treasury)', '3-of-5 or 4-of-7', 'More than half must agree, and members can check it'],
          ['[Startup](/use-cases/startup-treasury)', '2-of-3', 'No founder acts alone, and one lost laptop is survivable'],
          ['[AI agent](/use-cases/ai-agent-wallet)', '2-of-3 with two humans', 'The agent can prepare and co-sign, never decide'],
          ['[Family or friends](/use-cases/shared-family-wallet)', '2-of-3 with a stored third key', 'A lost phone does not lock everyone out'],
          ['[Contract admin](/use-cases/contract-admin)', '3-of-5', 'No single deployer key can upgrade or drain a protocol']
        ]}
      />
    </section>
  </ArticleHub>
)

export async function getStaticProps() {
  return {
    props: {
      title: 'Multisig use cases: DAOs, startups, families, AI agents',
      description:
        'What a multisig wallet is used for, with a recommended owner count and threshold for DAOs, startups, families, AI agents and smart contract admins.',
      path: '/use-cases'
    }
  }
}

export default Page
