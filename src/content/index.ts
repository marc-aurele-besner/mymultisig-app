import { catalog, findEntry } from './catalog'
import type { Article, ArticleBody } from './types'
import { siteRoutes } from './siteRoutes'
import { buildArticles } from './articles/build'
import { compareArticles } from './articles/compare'
import { protectArticles } from './articles/protect'
import { referenceArticles } from './articles/reference'
import { runArticles } from './articles/run'
import { useCaseArticles } from './articles/useCases'

// Server-side entry to the article bodies. Import it from getStaticProps and
// getServerSideProps only; pages and components that list articles use ./catalog.

const bodies: Record<string, ArticleBody> = {
  ...runArticles,
  ...protectArticles,
  ...buildArticles,
  ...referenceArticles,
  ...useCaseArticles,
  ...compareArticles
}

const knownPaths = new Set([...siteRoutes.map((route) => route.path), '/settings/api-keys'])

// Internal links are checked at build time: a renamed page breaks the build
// instead of leaving a dead link in an article.
const assertLinks = (path: string, body: ArticleBody) => {
  const inline = [...JSON.stringify(body).matchAll(/\]\((\/[^)#\\"]*)/g)].map((match) => match[1])
  for (const href of [...inline, ...body.related])
    if (!knownPaths.has(href)) throw new Error(`${path} links to unknown page ${href}`)
}

export const getArticle = (path: string): Article => {
  const body = bodies[path]
  if (body == null) throw new Error(`No article body for ${path}`)
  assertLinks(path, body)
  return { ...findEntry(path), ...body }
}

export const allArticles = (): Article[] =>
  catalog.filter((entry) => bodies[entry.path] != null).map((entry) => getArticle(entry.path))

export interface ArticlePageData {
  article: Article
  related: { title: string; href: string }[]
  // Read by _app for the document head
  title: string
  description: string
  path: string
  datePublished: string
  dateModified: string
}

export const articlePageProps = (path: string): ArticlePageData => {
  const article = getArticle(path)
  return {
    article,
    related: article.related.map((href) => ({
      href,
      title: siteRoutes.find((route) => route.path === href)?.title ?? href
    })),
    title: article.metaTitle,
    description: article.description,
    path: article.path,
    datePublished: article.datePublished,
    dateModified: article.dateModified
  }
}

// Slugs of the articles under a folder, for getStaticPaths.
export const slugsUnder = (folder: string): string[] =>
  allArticles()
    .filter((article) => article.path.startsWith(`${folder}/`))
    .map((article) => article.path.slice(folder.length + 1))
