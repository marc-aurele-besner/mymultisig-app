import React from 'react'
import type { StoryFn, Meta } from '@storybook/react'

import NetworkDrift from './NetworkDrift'

const meta: Meta<typeof NetworkDrift> = {
  title: 'Landing/NetworkDrift',
  component: NetworkDrift
}

export default meta

export const Basic: StoryFn<typeof NetworkDrift> = () => <NetworkDrift />
