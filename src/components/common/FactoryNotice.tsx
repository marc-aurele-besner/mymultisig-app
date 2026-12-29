import React from 'react'
import { ShieldCheckIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LoadingDots } from '@/components/ui/loading-dots'

import ErrorCard from '../cards/ErrorCard'
import AddressRow from './AddressRow'
import type { FactoryState } from '../../hooks/useFactory'

interface FactoryNoticeProps {
  state: FactoryState
  onRecheck: () => void
}

// Says which factory a page is about to use, or why there is none to use.
// Nothing to say for the bundled one.
const FactoryNotice: React.FC<FactoryNoticeProps> = ({ state, onRecheck }) => {
  if (state.status === 'bundled') return null
  if (state.status === 'checking') return <LoadingDots label="Checking your factory on chain..." />
  if (state.status === 'none')
    return <ErrorCard>No MultiSig Factory contract detected on this network</ErrorCard>
  if (state.status === 'refused')
    return (
      <div className="flex w-full flex-col items-start gap-2">
        <ErrorCard>{state.reason}</ErrorCard>
        <Button variant="outline" size="sm" className="mx-2" onClick={onRecheck}>
          Check again
        </Button>
      </div>
    )
  return (
    <div className="flex w-full flex-col gap-2 rounded-xl border border-primary/40 bg-primary/10 p-4">
      <span className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <ShieldCheckIcon className="h-4 w-4 shrink-0 text-primary" />
        Factory you deployed
      </span>
      <p className="text-sm text-muted-foreground">
        This network has no factory bundled with MyMultiSig, so this page uses the one you deployed. It was checked on
        chain.
      </p>
      <AddressRow address={state.factory.address} full />
    </div>
  )
}

export default FactoryNotice
