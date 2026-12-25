import type { GetServerSideProps } from 'next'

import { siteRoutes } from '../content/siteRoutes'

const SITE_URL = 'https://mymultisig.app'

// Built from the route list, so a new article is in the sitemap by definition.
export const getServerSideProps: GetServerSideProps = async ({ res }) => {
  const urls = siteRoutes
    .map(({ path, lastModified }) => `  <url>\n    <loc>${SITE_URL}${path}</loc>\n    <lastmod>${lastModified}</lastmod>\n  </url>`)
    .join('\n')
  res.setHeader('Content-Type', 'application/xml; charset=utf-8')
  // Changes only with a deploy, which clears Netlify's edge cache.
  res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate')
  res.setHeader('Netlify-CDN-Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800')
  res.end(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`
  )
  return { props: {} }
}

const Sitemap = () => null

export default Sitemap
