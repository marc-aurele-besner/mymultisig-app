import React from 'react'
import type { StoryFn, Meta } from '@storybook/react'

import ThresholdLab from './ThresholdLab'

const meta: Meta<typeof ThresholdLab> = {
  title: 'Landing/ThresholdLab',
  component: ThresholdLab
}

export default meta

export const Basic: StoryFn<typeof ThresholdLab> = () => <ThresholdLab />
