import React from 'react'
import type { StoryFn, Meta } from '@storybook/react'

import SafetyChecks from './SafetyChecks'

const meta: Meta<typeof SafetyChecks> = {
  title: 'Landing/SafetyChecks',
  component: SafetyChecks
}

export default meta

export const Basic: StoryFn<typeof SafetyChecks> = () => <SafetyChecks />
