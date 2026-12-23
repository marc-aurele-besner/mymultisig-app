// Content model of the reference articles (guides, use cases, comparisons).
// Text fields accept a small inline markup: [label](href), **bold** and `code`.
// One source renders the page, its JSON-LD and its entry in /llms-full.txt.

export type Block =
  | { type: 'text'; text: string }
  | { type: 'list'; items: string[] }
  | { type: 'steps'; items: string[] }
  | { type: 'note'; text: string }
  | { type: 'code'; code: string; language: 'typescript' | 'bash' }
  // rowIds gives every row an anchor made from its first cell
  | { type: 'table'; caption: string; head: string[]; rows: string[][]; rowIds?: boolean }

export interface Section {
  title: string
  blocks: Block[]
}

export type ContentGroup = 'run' | 'protect' | 'build' | 'use-case' | 'compare' | 'tool'

// Listing data, light enough to ship to every page (footer, search, hubs).
export interface CatalogEntry {
  path: string
  group: ContentGroup
  // The page's h1, also used as its link text
  title: string
  metaTitle: string
  // Meta description and card text
  description: string
  // Words people search by that are not in the title
  keywords: string[]
  datePublished: string
  // Bump when the content changes: shown on the page and sent in the sitemap
  dateModified: string
}

export interface ArticleBody {
  kicker: string
  // The direct answer to the page's question. Plain text, no markup.
  lead: string
  sections: Section[]
  faq?: { q: string; a: string }[]
  sources?: { label: string; url: string }[]
  cta?: {
    title: string
    text: string
    primary: { label: string; href: string }
    secondary?: { label: string; href: string }
  }
  // Paths of pages to read next
  related: string[]
}

export type Article = CatalogEntry & ArticleBody
