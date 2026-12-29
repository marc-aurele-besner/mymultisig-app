import React from 'react'
import type { StoryFn, Meta } from '@storybook/react'

import ThresholdCalculator from './ThresholdCalculator'

const meta: Meta<typeof ThresholdCalculator> = {
  title: 'Docs/ThresholdCalculator',
  component: ThresholdCalculator
}

export default meta

export const Basic: StoryFn<typeof ThresholdCalculator> = () => <ThresholdCalculator />
