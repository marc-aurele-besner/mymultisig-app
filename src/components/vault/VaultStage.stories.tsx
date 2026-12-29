import React from 'react'
import type { StoryFn, Meta } from '@storybook/react'

import VaultStage from './VaultStage'
import VaultCanvas from './VaultCanvas'
import { IDLE_LOOK, OWNERS } from './script'

const meta: Meta<typeof VaultStage> = {
  title: 'Vault/VaultStage',
  component: VaultStage
}

export default meta

const openedLook = () => ({ ...IDLE_LOOK, explode: 1 })

export const Basic: StoryFn<typeof VaultStage> = () => (
  <>
    <VaultCanvas />
    <VaultStage owners={OWNERS} approved={[false, false, false]} look={openedLook} className='relative z-[1] h-96' />
  </>
)
