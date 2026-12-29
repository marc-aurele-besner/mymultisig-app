// The inline markup of article text: [label](href), **bold** and `code`.
export type InlineToken =
  | { type: 'text'; text: string }
  | { type: 'bold'; children: InlineToken[] }
  | { type: 'code'; text: string }
  | { type: 'link'; href: string; children: InlineToken[] }

const PATTERN = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*(.+?)\*\*|`([^`]+)`/g

export const parseInline = (source: string): InlineToken[] => {
  const tokens: InlineToken[] = []
  let last = 0
  for (const match of source.matchAll(PATTERN)) {
    if (match.index > last) tokens.push({ type: 'text', text: source.slice(last, match.index) })
    if (match[1] != null) tokens.push({ type: 'link', href: match[2], children: parseInline(match[1]) })
    else if (match[3] != null) tokens.push({ type: 'bold', children: parseInline(match[3]) })
    else tokens.push({ type: 'code', text: match[4] })
    last = match.index + match[0].length
  }
  if (last < source.length) tokens.push({ type: 'text', text: source.slice(last) })
  return tokens
}

const textOf = (token: InlineToken): string =>
  token.type === 'text' || token.type === 'code' ? token.text : token.children.map(textOf).join('')

export const plainText = (source: string): string => parseInline(source).map(textOf).join('')

// Anchor for a heading or a table row: "How does it work?" -> how-does-it-work
export const anchorOf = (source: string): string =>
  plainText(source)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
