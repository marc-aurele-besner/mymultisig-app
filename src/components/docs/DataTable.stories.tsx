import React from 'react'
import type { StoryFn, Meta } from '@storybook/react'

import DataTable from './DataTable'

const meta: Meta<typeof DataTable> = {
  title: 'Docs/DataTable',
  component: DataTable
}

export default meta

export const Basic: StoryFn<typeof DataTable> = () => (
  <DataTable
    caption='Lost keys each setup can survive'
    head={['Setup', 'Keys you can lose']}
    rows={[
      ['2-of-2', '**0**'],
      ['2-of-3', '1']
    ]}
  />
)
