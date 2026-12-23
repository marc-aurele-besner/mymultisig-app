import { GUIDE_DATES } from '../components/docs/guideMeta'
import { catalog } from './catalog'

export interface SiteRoute {
  path: string
  // Link text for the page
  title: string
  // Last real content change (YYYY-MM-DD). Do not bump it for refactors:
  // crawlers stop trusting a sitemap whose dates change without the page.
  lastModified: string
}

// Every indexable URL of the site: the source of /sitemap.xml. Articles come
// from the catalog and guides from GUIDE_DATES; list any other new page here.
export const siteRoutes: SiteRoute[] = [
  { path: '/', title: 'Home', lastModified: '2026-12-23' },
  { path: '/about', title: 'About MyMultiSig', lastModified: '2026-12-23' },
  { path: '/create-multisig', title: 'Create a multisig', lastModified: '2026-12-23' },
  { path: '/open-multisig', title: 'Open a multisig', lastModified: '2026-07-16' },
  { path: '/import-multisig', title: 'Import a multisig', lastModified: '2026-07-16' },
  { path: '/get-started', title: 'Get started', lastModified: '2026-11-09' },
  { path: '/networks', title: 'Supported networks', lastModified: '2026-12-23' },
  { path: '/integration', title: 'Integrations', lastModified: '2026-11-09' },
  { path: '/agents', title: 'Agents & API', lastModified: '2026-11-09' },
  { path: '/docs', title: 'Guides', lastModified: '2026-12-23' },
  {
    path: '/docs/what-is-a-multisig',
    title: 'What is a multisig?',
    lastModified: GUIDE_DATES['what-is-a-multisig'].dateModified
  },
  {
    path: '/docs/create-a-multisig',
    title: 'How to create a multisig',
    lastModified: GUIDE_DATES['create-a-multisig'].dateModified
  },
  {
    path: '/docs/propose-sign-execute',
    title: 'Propose, sign, and execute transactions',
    lastModified: GUIDE_DATES['propose-sign-execute'].dateModified
  },
  {
    path: '/docs/import-a-multisig',
    title: 'Import an existing multisig',
    lastModified: GUIDE_DATES['import-a-multisig'].dateModified
  },
  {
    path: '/docs/ai-agents',
    title: 'Manage a multisig with AI agents',
    lastModified: GUIDE_DATES['ai-agents'].dateModified
  },
  { path: '/use-cases', title: 'Multisig use cases', lastModified: '2026-12-23' },
  { path: '/compare', title: 'Multisig comparisons', lastModified: '2026-12-23' },
  ...catalog.map((entry) => ({ path: entry.path, title: entry.title, lastModified: entry.dateModified })),
  { path: '/contact', title: 'Contact', lastModified: '2026-07-16' },
  { path: '/terms', title: 'Terms & Conditions', lastModified: '2026-07-16' },
  { path: '/privacy', title: 'Privacy Policy', lastModified: '2026-07-16' }
]
