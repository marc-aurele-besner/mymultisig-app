import React from 'react'
import type { StoryFn, Meta } from '@storybook/react'

import { runArticles } from '../../content/articles/run'
import { findEntry } from '../../content/catalog'
import ArticlePage from './ArticlePage'

const meta: Meta<typeof ArticlePage> = {
  title: 'Docs/ArticlePage',
  component: ArticlePage
}

export default meta

const path = '/docs/lost-owner-key'

export const Basic: StoryFn<typeof ArticlePage> = () => (
  <ArticlePage
    article={{ ...findEntry(path), ...runArticles[path] }}
    related={[{ title: 'Multisig threshold calculator', href: '/multisig-threshold-calculator' }]}
  />
)
