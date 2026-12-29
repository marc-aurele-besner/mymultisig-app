const siteUrl = 'https://mymultisig.app'

export type GuideSlug =
  'what-is-a-multisig' | 'create-a-multisig' | 'propose-sign-execute' | 'import-a-multisig' | 'ai-agents'

// First publish and last content edit of each guide (YYYY-MM-DD, from git history).
// Bump dateModified when a guide's content changes: it is shown on the page as
// "Last updated" and sent to search and answer engines, which favour fresh pages.
export const GUIDE_DATES: Record<GuideSlug, { datePublished: string; dateModified: string }> = {
  'what-is-a-multisig': { datePublished: '2026-07-16', dateModified: '2026-12-23' },
  'create-a-multisig': { datePublished: '2026-07-16', dateModified: '2026-11-18' },
  'propose-sign-execute': { datePublished: '2026-07-16', dateModified: '2026-11-09' },
  'import-a-multisig': { datePublished: '2026-07-16', dateModified: '2026-11-09' },
  'ai-agents': { datePublished: '2026-11-09', dateModified: '2026-11-09' }
}

/** Shared schema.org fields for an article or HowTo block: dates, author, publisher and page. */
export const articleStructuredData = (path: string, dates: { datePublished: string; dateModified: string }) => {
  const url = `${siteUrl}${path}`
  return {
    url,
    mainEntityOfPage: url,
    inLanguage: 'en',
    image: `${siteUrl}/images/og-image.png`,
    datePublished: dates.datePublished,
    dateModified: dates.dateModified,
    author: { '@type': 'Person', name: 'Marc-Aurele Besner', url: 'https://github.com/marc-aurele-besner' },
    publisher: {
      '@type': 'Organization',
      '@id': `${siteUrl}/#organization`,
      name: 'MyMultiSig',
      url: `${siteUrl}/`,
      logo: `${siteUrl}/favicon/web-app-manifest-512x512.png`
    }
  }
}

export const guideStructuredData = (slug: GuideSlug) => articleStructuredData(`/docs/${slug}`, GUIDE_DATES[slug])

/** Props a guide's getStaticProps adds so the head emits og:type article with its dates. */
export const guidePageProps = (slug: GuideSlug) => GUIDE_DATES[slug]
