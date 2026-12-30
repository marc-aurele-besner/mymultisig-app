import React from 'react'
import type { StoryFn, Meta } from '@storybook/react'

import FeatureList from './FeatureList'

const meta: Meta<typeof FeatureList> = {
  title: 'Landing/FeatureList',
  component: FeatureList
}

export default meta

export const Basic: StoryFn<typeof FeatureList> = () => <FeatureList />
