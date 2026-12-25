import type { GetServerSideProps } from 'next'

import { allArticles } from '../content'
import { articleToMarkdown } from '../content/markdown'
import { liveNetworkNames, plannedNetworkNames } from '../constants/liveNetworks'

// The reference articles in one Markdown file, for assistants that read a site
// in a single request. /llms.txt is the short, curated map.
export const getServerSideProps: GetServerSideProps = async ({ res }) => {
  const intro = [
    '# MyMultiSig: reference articles',
    `> MyMultiSig (https://mymultisig.app) is an open-source, non-custodial multisig wallet for EVM networks. Live on: ${liveNetworkNames}. Planned: ${plannedNetworkNames}. The contracts have not been professionally audited.`,
    'Overview and tool setup: https://mymultisig.app/llms.txt. REST API: https://mymultisig.app/openapi.json.'
  ].join('\n\n')
  res.setHeader('Content-Type', 'text/plain; charset=utf-8')
  // Changes only with a deploy, which clears Netlify's edge cache.
  res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate')
  res.setHeader('Netlify-CDN-Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800')
  res.end(`${[intro, ...allArticles().map(articleToMarkdown)].join('\n\n---\n\n')}\n`)
  return { props: {} }
}

const LlmsFull = () => null

export default LlmsFull
