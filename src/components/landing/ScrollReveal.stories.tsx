import React from 'react'
import type { StoryFn, Meta } from '@storybook/react'

import ScrollReveal from './ScrollReveal'

const meta: Meta<typeof ScrollReveal> = {
  title: 'Landing/ScrollReveal',
  component: ScrollReveal
}

export default meta

export const Basic: StoryFn<typeof ScrollReveal> = () => (
  <ScrollReveal tilt={2}>
    <p className='rounded-xl border border-border bg-card p-6'>Rises into place as it enters the window.</p>
  </ScrollReveal>
)
