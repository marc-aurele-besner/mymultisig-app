import React from 'react'
import type { StoryFn, Meta } from '@storybook/react'

import SignaturesLockedNotice from './SignaturesLockedNotice'

const meta: Meta<typeof SignaturesLockedNotice> = {
  title: 'MultiSigDetails/SignaturesLockedNotice',
  component: SignaturesLockedNotice
}

export default meta

const Template: StoryFn<typeof SignaturesLockedNotice> = (
  args: React.ComponentProps<typeof SignaturesLockedNotice>
) => <SignaturesLockedNotice {...args} />

export const Owner = Template.bind({})
const request = { requestId: 'request', multiSigAddress: '0x1111111111111111111111111111111111111111' } as const

Owner.args = { isOwner: true, ...request }

export const NotAnOwner = Template.bind({})
NotAnOwner.args = { isOwner: false, ...request }
