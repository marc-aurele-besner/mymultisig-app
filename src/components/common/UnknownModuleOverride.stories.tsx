import React from 'react'
import type { StoryFn, Meta } from '@storybook/react'

import UnknownModuleOverride from './UnknownModuleOverride'

const meta: Meta<typeof UnknownModuleOverride> = {
  title: 'Common/UnknownModuleOverride',
  component: UnknownModuleOverride
}

export default meta

export const Basic: StoryFn<typeof UnknownModuleOverride> = (args: React.ComponentProps<typeof UnknownModuleOverride>) => (
  <UnknownModuleOverride {...args} />
)
Basic.args = {
  modules: ['0x3333333333333333333333333333333333333333'],
  checked: false
}
