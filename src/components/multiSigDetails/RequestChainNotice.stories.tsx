import React from 'react'
import type { StoryFn, Meta } from '@storybook/react'

import RequestChainNotice from './RequestChainNotice'

const meta: Meta<typeof RequestChainNotice> = {
  title: 'MultiSigDetails/RequestChainNotice',
  component: RequestChainNotice
}

export default meta

const Template: StoryFn<typeof RequestChainNotice> = (args: React.ComponentProps<typeof RequestChainNotice>) => (
  <RequestChainNotice {...args} />
)

export const OtherNetwork = Template.bind({})
OtherNetwork.args = { requestChainId: 137 }

export const NotRecorded = Template.bind({})
NotRecorded.args = { requestChainId: undefined }
