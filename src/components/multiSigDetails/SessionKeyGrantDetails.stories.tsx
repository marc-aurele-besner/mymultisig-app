import React from 'react'
import type { StoryFn, Meta } from '@storybook/react'

import SessionKeyGrantDetails from './SessionKeyGrantDetails'

const meta: Meta<typeof SessionKeyGrantDetails> = {
  title: 'MultiSigDetails/SessionKeyGrantDetails',
  component: SessionKeyGrantDetails
}

export default meta

export const Basic: StoryFn<typeof SessionKeyGrantDetails> = (
  args: React.ComponentProps<typeof SessionKeyGrantDetails>
) => <SessionKeyGrantDetails {...args} />
Basic.args = {
  grant: {
    key: '0x4444444444444444444444444444444444444444',
    validAfter: 0,
    validUntil: 4102444800,
    ethBudget: 10n ** 17n,
    targets: ['0x3333333333333333333333333333333333333333'],
    selectors: ['0xa9059cbb']
  },
  multiSigAddress: '0x2222222222222222222222222222222222222222',
  value: '0',
  data: '0x'
}
