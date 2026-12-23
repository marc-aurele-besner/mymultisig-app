import React from 'react'
import Head from 'next/head'

import { CodeBlock } from '@/components/ui/code-block'
import type { ArticlePageData } from '../../content'
import type { Block } from '../../content/types'
import { articleStructuredData } from './guideMeta'
import DataTable from './DataTable'
import GuideLayout, { GuideList, GuideNote, GuideSection, GuideSteps, GuideText } from './GuideLayout'
import InlineText from './InlineText'

const BlockView: React.FC<{ block: Block }> = ({ block }) => {
  switch (block.type) {
    case 'text':
      return (
        <GuideText>
          <InlineText>{block.text}</InlineText>
        </GuideText>
      )
    case 'note':
      return (
        <GuideNote>
          <InlineText>{block.text}</InlineText>
        </GuideNote>
      )
    case 'list':
    case 'steps': {
      const Wrapper = block.type === 'list' ? GuideList : GuideSteps
      return (
        <Wrapper>
          {block.items.map((item, index) => (
            <li key={index}>
              <InlineText>{item}</InlineText>
            </li>
          ))}
        </Wrapper>
      )
    }
    case 'code':
      // CodeBlock colours shell and JSON only; TypeScript is shown plain.
      return block.language === 'bash' ? (
        <CodeBlock code={block.code} language='bash' />
      ) : (
        <CodeBlock code={block.code} language='text' title='TypeScript' />
      )
    case 'table':
      return <DataTable caption={block.caption} head={block.head} rows={block.rows} rowIds={block.rowIds} />
  }
}

// The hub each article goes back to, by the folder it lives in.
const backLink = (path: string) => {
  if (path.startsWith('/use-cases/')) return { label: 'All use cases', href: '/use-cases' }
  if (path.startsWith('/compare/')) return { label: 'All comparisons', href: '/compare' }
  return undefined
}

export type ArticlePageProps = Pick<ArticlePageData, 'article' | 'related'>

/** Renders one article from src/content with its JSON-LD. */
const ArticlePage: React.FC<ArticlePageProps> = ({ article, related }) => {
  const structuredData = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'TechArticle',
        headline: article.title,
        description: article.description,
        keywords: article.keywords.join(', '),
        ...articleStructuredData(article.path, article)
      },
      ...(article.faq != null
        ? [
            {
              '@type': 'FAQPage',
              mainEntity: article.faq.map((item) => ({
                '@type': 'Question',
                name: item.q,
                acceptedAnswer: { '@type': 'Answer', text: item.a }
              }))
            }
          ]
        : [])
    ]
  }

  return (
    <>
      <Head>
        <script type='application/ld+json' dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }} />
      </Head>
      <GuideLayout
        kicker={article.kicker}
        title={article.title}
        lead={article.lead}
        updated={article.dateModified}
        cta={article.cta}
        related={related}
        back={backLink(article.path)}
      >
        {article.sections.map((section) => (
          <GuideSection key={section.title} title={section.title}>
            {section.blocks.map((block, index) => (
              <BlockView key={index} block={block} />
            ))}
          </GuideSection>
        ))}

        {article.faq != null && (
          <GuideSection title='Common questions'>
            <div className='flex flex-col'>
              {article.faq.map((item) => (
                <div key={item.q} className='border-t border-border py-4 first:border-t-0 first:pt-0 last:pb-0'>
                  <h3 className='text-sm font-semibold text-foreground'>{item.q}</h3>
                  <p className='mt-1.5 text-sm leading-relaxed text-muted-foreground'>{item.a}</p>
                </div>
              ))}
            </div>
          </GuideSection>
        )}

        {article.sources != null && (
          <GuideSection title='Sources'>
            <GuideList>
              {article.sources.map((source) => (
                <li key={source.url}>
                  <a href={source.url} target='_blank' rel='noopener noreferrer'>
                    {source.label}
                  </a>
                </li>
              ))}
            </GuideList>
          </GuideSection>
        )}
      </GuideLayout>
    </>
  )
}

export default ArticlePage
