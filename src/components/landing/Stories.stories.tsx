import React from 'react'
import type { StoryFn, Meta } from '@storybook/react'

import Stories from './Stories'

const meta: Meta<typeof Stories> = {
  title: 'Landing/Stories',
  component: Stories
}

export default meta

export const Basic: StoryFn<typeof Stories> = () => <Stories />
