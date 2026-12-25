import React from 'react'
import Head from 'next/head'
import Link from 'next/link'

import type { CatalogEntry } from '../../content/types'
import { ArrowForwardIcon } from '../icons/ChakraIcons'
import PageHero from '../layout/PageHero'

const siteUrl = 'https://mymultisig.app'

/** Link cards for a set of articles. */
export const ArticleCards: React.FC<{ entries: CatalogEntry[] }> = ({ entries }) => (
  <ul className='grid grid-cols-1 gap-4 md:grid-cols-2'>
    {entries.map((entry) => (
      <li key={entry.path}>
        <Link
          href={entry.path}
          className='group flex h-full flex-col gap-1.5 rounded-xl border border-border bg-card p-5 transition-colors hover:border-primary/40'
        >
          <h3 className='flex items-start justify-between gap-3 font-display text-lg font-semibold tracking-tight text-foreground'>
            {entry.title}
            <ArrowForwardIcon
              boxSize={16}
              className='mt-1 shrink-0 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-primary'
            />
          </h3>
          <p className='text-sm leading-relaxed text-muted-foreground'>{entry.description}</p>
        </Link>
      </li>
    ))}
  </ul>
)

export interface ArticleHubProps {
  eyebrow: string
  title: string
  lead: string
  entries: CatalogEntry[]
  // Section above the cards: how to pick one
  children?: React.ReactNode
}

/** Landing page of a folder of articles (/use-cases, /compare). */
const ArticleHub: React.FC<ArticleHubProps> = ({ eyebrow, title, lead, entries, children }) => {
  const structuredData = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: title,
    itemListElement: entries.map((entry, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: entry.title,
      url: `${siteUrl}${entry.path}`
    }))
  }
  return (
    <>
      <Head>
        <script type='application/ld+json' dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }} />
      </Head>
      <div className='flex w-full flex-col gap-10 md:gap-12'>
        <PageHero eyebrow={eyebrow} title={title} lead={lead} />
        {children}
        <ArticleCards entries={entries} />
      </div>
    </>
  )
}

export default ArticleHub
