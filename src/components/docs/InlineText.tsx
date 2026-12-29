import React from 'react'
import Link from 'next/link'

import { parseInline, type InlineToken } from '../../content/markup'

const renderToken = (token: InlineToken, index: number): React.ReactNode => {
  switch (token.type) {
    case 'text':
      return token.text
    case 'code':
      return (
        <code key={index} className='break-words rounded bg-muted px-1 py-0.5 font-mono text-[0.85em] text-foreground'>
          {token.text}
        </code>
      )
    case 'bold':
      return <strong key={index}>{token.children.map(renderToken)}</strong>
    case 'link':
      return token.href.startsWith('/') || token.href.startsWith('#') ? (
        <Link key={index} href={token.href}>
          {token.children.map(renderToken)}
        </Link>
      ) : (
        <a key={index} href={token.href} target='_blank' rel='noopener noreferrer'>
          {token.children.map(renderToken)}
        </a>
      )
  }
}

/** Article text with its inline markup: [label](href), **bold** and `code`. */
const InlineText: React.FC<{ children: string }> = ({ children }) => <>{parseInline(children).map(renderToken)}</>

export default InlineText
