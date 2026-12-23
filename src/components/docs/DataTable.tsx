import React from 'react'

import { cn } from '@/lib/utils'
import { anchorOf } from '../../content/markup'
import InlineText from './InlineText'

export interface DataTableProps {
  caption: string
  head: string[]
  rows: string[][]
  // Gives each row an anchor made from its first cell
  rowIds?: boolean
}

// A real <table>, so search engines, answer engines and screen readers get the
// row and column relations. Scrolls sideways inside its frame on small screens.
const DataTable: React.FC<DataTableProps> = ({ caption, head, rows, rowIds = false }) => (
  <div className='overflow-x-auto rounded-xl border border-border' tabIndex={0} role='region' aria-label={caption}>
    <table className='w-full min-w-[34rem] border-collapse text-left text-sm'>
      <caption className='border-b border-border bg-muted/30 px-4 py-2.5 text-left text-xs text-muted-foreground'>
        {caption}
      </caption>
      <thead>
        <tr className='border-b border-border'>
          {head.map((cell, index) => (
            <th key={index} scope='col' className='px-4 py-2.5 align-bottom text-xs font-semibold text-foreground'>
              {cell !== '' ? cell : <span className='sr-only'>Aspect</span>}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((cells, rowIndex) => (
          <tr
            key={rowIndex}
            id={rowIds ? anchorOf(cells[0]) : undefined}
            className='scroll-mt-24 border-b border-border last:border-b-0 target:bg-primary/10'
          >
            {cells.map((cell, index) => {
              const Cell = index === 0 ? 'th' : 'td'
              return (
                <Cell
                  key={index}
                  scope={index === 0 ? 'row' : undefined}
                  className={cn(
                    'px-4 py-2.5 align-top leading-relaxed [&_a]:text-primary [&_a]:underline-offset-4 [&_a:hover]:underline [&_strong]:font-semibold [&_strong]:text-foreground',
                    index === 0 ? 'font-medium text-foreground' : 'text-muted-foreground',
                    // Keeps "2-of-3" and other short labels on one line
                    cell.length <= 12 && 'whitespace-nowrap'
                  )}
                >
                  <InlineText>{cell}</InlineText>
                </Cell>
              )
            })}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
)

export default DataTable
