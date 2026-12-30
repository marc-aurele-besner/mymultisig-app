import React from 'react'
import type { StoryFn, Meta } from '@storybook/react'

import VaultFigure from './VaultFigure'

const meta: Meta<typeof VaultFigure> = {
  title: 'Vault/VaultFigure',
  component: VaultFigure
}

export default meta

export const Basic: StoryFn<typeof VaultFigure> = () => (
  <div className='h-72 w-72 p-6'>
    <VaultFigure approved={[true, false, false]} />
  </div>
)
