import React from 'react'
import type { StoryFn, Meta } from '@storybook/react'

import FactoryNotice from './FactoryNotice'
import { PREDICTED_FACTORY_ADDRESS } from '../../utils/factoryDeploy'

const meta: Meta<typeof FactoryNotice> = {
  title: 'Components/FactoryNotice',
  component: FactoryNotice
}

export default meta

export const Own: StoryFn<typeof FactoryNotice> = () => (
  <FactoryNotice
    state={{
      status: 'own',
      factory: {
        chainId: 10,
        chainName: 'OP Mainnet',
        address: PREDICTED_FACTORY_ADDRESS,
        name: 'MyMultiSigFactory',
        version: '0.5.3',
        multiSigCount: 0
      }
    }}
    onRecheck={() => {}}
  />
)

export const Checking: StoryFn<typeof FactoryNotice> = () => (
  <FactoryNotice state={{ status: 'checking' }} onRecheck={() => {}} />
)

export const Refused: StoryFn<typeof FactoryNotice> = () => (
  <FactoryNotice
    state={{ status: 'refused', reason: 'Your factory could not be checked because the network did not answer.' }}
    onRecheck={() => {}}
  />
)

export const None: StoryFn<typeof FactoryNotice> = () => (
  <FactoryNotice state={{ status: 'none' }} onRecheck={() => {}} />
)
