import React from 'react'
import type { StoryFn, Meta } from '@storybook/react'

import { entriesIn } from '../../content/catalog'
import ArticleHub from './ArticleHub'

const meta: Meta<typeof ArticleHub> = {
  title: 'Docs/ArticleHub',
  component: ArticleHub
}

export default meta

export const Basic: StoryFn<typeof ArticleHub> = () => (
  <ArticleHub
    eyebrow='USE CASES'
    title='What people use a multisig for'
    lead='Pick the situation closest to yours.'
    entries={entriesIn('use-case')}
  />
)
