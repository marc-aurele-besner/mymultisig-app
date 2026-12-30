import React from 'react'
import type { StoryFn, Meta } from '@storybook/react'

import ScrollStatement from './ScrollStatement'

const meta: Meta<typeof ScrollStatement> = {
  title: 'Landing/ScrollStatement',
  component: ScrollStatement
}

export default meta

export const Basic: StoryFn<typeof ScrollStatement> = () => <ScrollStatement />
