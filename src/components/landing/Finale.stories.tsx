import React from 'react'
import type { StoryFn, Meta } from '@storybook/react'

import Finale from './Finale'

const meta: Meta<typeof Finale> = {
  title: 'Landing/Finale',
  component: Finale
}

export default meta

export const Basic: StoryFn<typeof Finale> = () => <Finale />
