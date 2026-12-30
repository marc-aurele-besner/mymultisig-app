import React from 'react'
import type { StoryFn, Meta } from '@storybook/react'

import VaultConsole from './VaultConsole'
import VaultCanvas from './VaultCanvas'

const meta: Meta<typeof VaultConsole> = {
  title: 'Vault/VaultConsole',
  component: VaultConsole
}

export default meta

export const Basic: StoryFn<typeof VaultConsole> = () => (
  <>
    <VaultCanvas />
    <VaultConsole
      className='relative z-[1]'
      stageClassName='h-96'
      messages={{
        waiting: 'approvals. Press two owners to send the payment.',
        ready: 'approvals. That is enough.',
        sent: 'approvals. Payment sent.'
      }}
    />
  </>
)
