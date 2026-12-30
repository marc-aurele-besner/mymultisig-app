import React from 'react'
import type { StoryFn, Meta } from '@storybook/react'

import HowItWorks from './HowItWorks'
import VaultCanvas from './VaultCanvas'

const meta: Meta<typeof HowItWorks> = {
  title: 'Vault/HowItWorks',
  component: HowItWorks
}

export default meta

export const Basic: StoryFn<typeof HowItWorks> = () => (
  <div className='relative z-[1]'>
    <VaultCanvas />
    <HowItWorks />
  </div>
)
