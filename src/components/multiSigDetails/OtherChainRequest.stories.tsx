import React from 'react'
import type { StoryFn, Meta } from '@storybook/react'

import OtherChainRequest from './OtherChainRequest'

const meta: Meta<typeof OtherChainRequest> = {
  title: 'MultiSigDetails/OtherChainRequest',
  component: OtherChainRequest
}

export default meta

export const Basic: StoryFn<typeof OtherChainRequest> = (args: React.ComponentProps<typeof OtherChainRequest>) => (
  <OtherChainRequest {...args} />
)
Basic.args = {
  request: {
    id: '7f3c1b2e-9a4d-4e8b-9c2f-1a2b3c4d5e6f',
    multiSigAddress: '0x2222222222222222222222222222222222222222',
    request: {
      to: '0x3333333333333333333333333333333333333333',
      value: '1000000000000000000',
      data: '0x',
      txnGas: '35000',
      signatures: '',
      chainId: 137
    },
    description: 'Send 1 POL',
    submitter: '0x2222222222222222222222222222222222222222',
    signatures: [],
    ownerSigners: [],
    dateSubmitted: '1767139200000',
    dateExecuted: '',
    isActive: true,
    isExecuted: false,
    isCancelled: false,
    isConfirmed: false,
    isSuccessful: false,
    dateCancelled: '',
    cancelledBy: ''
  },
  onDelete: () => {}
}
