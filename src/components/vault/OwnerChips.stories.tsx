import React from 'react'
import type { StoryFn, Meta } from '@storybook/react'

import OwnerChips from './OwnerChips'
import { OWNERS } from './script'

const meta: Meta<typeof OwnerChips> = {
  title: 'Vault/OwnerChips',
  component: OwnerChips
}

export default meta

export const Basic: StoryFn<typeof OwnerChips> = () => <OwnerChips owners={OWNERS} approved={[true, true, false]} />
