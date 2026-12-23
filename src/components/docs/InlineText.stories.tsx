import React from 'react'
import type { StoryFn, Meta } from '@storybook/react'

import InlineText from './InlineText'

const meta: Meta<typeof InlineText> = {
  title: 'Docs/InlineText',
  component: InlineText
}

export default meta

export const Basic: StoryFn<typeof InlineText> = () => (
  <p className='text-sm text-muted-foreground'>
    <InlineText>{'Read **this first**, then call `execTransaction` as shown in [the guide](/docs).'}</InlineText>
  </p>
)
