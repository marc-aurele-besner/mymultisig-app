import React from 'react'
import type { StoryFn, Meta } from '@storybook/react'

import AdminActionForm from './AdminActionForm'

const meta: Meta<typeof AdminActionForm> = {
  title: 'Forms/AdminActionForm',
  component: AdminActionForm,
}

export default meta

export const Basic: StoryFn<typeof AdminActionForm> = (args: React.ComponentProps<typeof AdminActionForm>) => (
  <AdminActionForm {...args} />
)
Basic.args = {
  multiSigAddress: '0x2222222222222222222222222222222222222222',
}

// "Enable a module" is offered for 0.5.0 Extended wallets only: point the story
// at one on the connected chain. A known module (the session-key module) can be
// signed directly; any other address shows the override checkbox, which is
// reviewed on its own under Common/UnknownModuleOverride.
export const EnableModule: StoryFn<typeof AdminActionForm> = (args: React.ComponentProps<typeof AdminActionForm>) => (
  <AdminActionForm {...args} />
)
EnableModule.args = {
  multiSigAddress: '0x2222222222222222222222222222222222222222',
}
EnableModule.parameters = {
  docs: {
    description: {
      story:
        'Pick “Enable a module” under Modules, then enter an unknown address: signing is blocked until the override is ticked, and changing the address clears it.'
    }
  }
}
