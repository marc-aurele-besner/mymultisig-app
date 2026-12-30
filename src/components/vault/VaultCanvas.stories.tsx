import React from 'react'
import type { StoryFn, Meta } from '@storybook/react'

import VaultCanvas from './VaultCanvas'
import VaultStage from './VaultStage'
import { IDLE_LOOK, OWNERS } from './script'

const meta: Meta<typeof VaultCanvas> = {
  title: 'Vault/VaultCanvas',
  component: VaultCanvas
}

export default meta

const idleLook = () => IDLE_LOOK

export const Basic: StoryFn<typeof VaultCanvas> = () => (
  <>
    <VaultCanvas />
    <VaultStage owners={OWNERS} approved={[false, false, false]} look={idleLook} className='relative z-[1] h-96' />
  </>
)
