import React from 'react'
import type { Meta, StoryFn } from '@storybook/react'

import WalletTypeNotice from './WalletTypeNotice'

const meta: Meta<typeof WalletTypeNotice> = {
  title: 'Common/WalletTypeNotice',
  component: WalletTypeNotice
}

export default meta

const noop = () => {}

export const Checking: StoryFn<typeof WalletTypeNotice> = () => <WalletTypeNotice status='checking' onRetry={noop} />

export const Failed: StoryFn<typeof WalletTypeNotice> = () => <WalletTypeNotice status='failed' onRetry={noop} />
