import type { Article, Block } from './types'

const SITE_URL = 'https://mymultisig.app'

const absolute = (text: string, path: string) =>
  text.replace(/\]\(#/g, `](${SITE_URL}${path}#`).replace(/\]\(\//g, `](${SITE_URL}/`)

const row = (cells: string[]) => `| ${cells.map((cell) => cell.replace(/\|/g, '\\|')).join(' | ')} |`

const blockToMarkdown = (block: Block): string => {
  switch (block.type) {
    case 'text':
      return block.text
    case 'note':
      return `> ${block.text}`
    case 'list':
      return block.items.map((item) => `- ${item}`).join('\n')
    case 'steps':
      return block.items.map((item, index) => `${index + 1}. ${item}`).join('\n')
    case 'code':
      return ['```' + block.language, block.code, '```'].join('\n')
    case 'table':
      return [`${block.caption}:`, '', row(block.head), row(block.head.map(() => '---')), ...block.rows.map(row)].join('\n')
  }
}

// One article as Markdown, for /llms-full.txt. Same source as the page, so the
// two cannot say different things.
export const articleToMarkdown = (article: Article): string => {
  const parts = [
    `# ${article.title}`,
    `URL: ${SITE_URL}${article.path}\nLast updated: ${article.dateModified}`,
    article.lead,
    ...article.sections.flatMap((section) => [`## ${section.title}`, ...section.blocks.map(blockToMarkdown)])
  ]
  if (article.faq != null)
    parts.push('## Common questions', ...article.faq.map((item) => `**${item.q}** ${item.a}`))
  if (article.sources != null)
    parts.push('## Sources', article.sources.map((source) => `- [${source.label}](${source.url})`).join('\n'))
  return absolute(parts.join('\n\n'), article.path)
}
