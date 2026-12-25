import React, { useId, useState } from 'react'

import { cn } from '@/lib/utils'
import { analyseThreshold, formatChance, MAX_OWNERS, type ThresholdResult } from '../../utils/thresholdMath'

const RISK_OPTIONS = [0.01, 0.05, 0.1, 0.2]

const verdictOf = (owners: number, threshold: number, result: ThresholdResult): string => {
  if (owners === 1) return 'This is a normal single-key wallet: one lost or stolen key is enough to lose everything.'
  if (threshold === 1)
    return 'Any single owner can spend everything. This protects against a lost key, not against theft or a dishonest owner.'
  if (result.canLose === 0)
    return 'Every owner has to sign, so losing any one key freezes the funds for good. Add an owner or lower the threshold.'
  if (result.splitPossible)
    return 'Two separate groups of owners can each reach the threshold without the other. Raise it above half of the owners to prevent that.'
  return 'Balanced: the wallet survives a lost key, no single key can spend, and any two approving groups share at least one owner.'
}

const Stepper: React.FC<{
  label: string
  value: number
  min: number
  max: number
  onChange: (value: number) => void
}> = ({ label, value, min, max, onChange }) => {
  const id = useId()
  return (
    <div className='flex flex-col gap-2'>
      <div className='flex items-baseline justify-between gap-2'>
        <label htmlFor={id} className='text-sm font-medium text-foreground'>
          {label}
        </label>
        <output htmlFor={id} className='font-mono text-lg font-semibold text-primary'>
          {value}
        </output>
      </div>
      <input
        id={id}
        type='range'
        min={min}
        max={max}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className='h-6 w-full cursor-pointer accent-primary'
      />
    </div>
  )
}

const RiskSelect: React.FC<{ label: string; value: number; onChange: (value: number) => void }> = ({
  label,
  value,
  onChange
}) => {
  const id = useId()
  return (
    <div className='flex flex-col gap-2'>
      <label htmlFor={id} className='text-sm font-medium text-foreground'>
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className='h-10 rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
      >
        {RISK_OPTIONS.map((option) => (
          <option key={option} value={option}>
            {formatChance(option)}
          </option>
        ))}
      </select>
    </div>
  )
}

// Owners and threshold in, consequences out. The first render (2 of 3) is in
// the static HTML, so the page reads the same without JavaScript.
const ThresholdCalculator: React.FC = () => {
  const [owners, setOwners] = useState(3)
  const [threshold, setThreshold] = useState(2)
  const [lossChance, setLossChance] = useState(0.05)
  const [compromiseChance, setCompromiseChance] = useState(0.05)

  const changeOwners = (value: number) => {
    setOwners(value)
    setThreshold((current) => Math.min(current, value))
  }

  const result = analyseThreshold(owners, threshold, lossChance, compromiseChance)
  const facts: { label: string; value: string }[] = [
    { label: 'Keys you can lose', value: String(result.canLose) },
    { label: 'Keys an attacker needs', value: String(result.toSteal) },
    { label: 'Groups that can approve', value: result.approvingGroups.toLocaleString('en-US') },
    { label: 'Chance of frozen funds', value: formatChance(result.freezeChance) },
    { label: 'Chance of theft', value: formatChance(result.theftChance) }
  ]

  return (
    <div className='grid gap-6 rounded-xl border border-border bg-card p-5 md:grid-cols-2 md:p-6'>
      <div className='flex flex-col gap-5'>
        <Stepper label='Owners' value={owners} min={1} max={MAX_OWNERS} onChange={changeOwners} />
        <Stepper label='Approvals needed' value={threshold} min={1} max={owners} onChange={setThreshold} />
        <div className='grid grid-cols-1 gap-4 sm:grid-cols-2'>
          <RiskSelect label='Chance a key is lost' value={lossChance} onChange={setLossChance} />
          <RiskSelect label='Chance a key is stolen' value={compromiseChance} onChange={setCompromiseChance} />
        </div>
      </div>

      <div className='flex flex-col gap-4 rounded-lg border border-border bg-muted/30 p-4' aria-live='polite'>
        <p className='font-display text-2xl font-bold tracking-tight text-foreground'>
          {threshold}-of-{owners}
        </p>
        <dl className='flex flex-col'>
          {facts.map((fact, index) => (
            <div
              key={fact.label}
              className={cn('flex items-baseline justify-between gap-3 py-2', index > 0 && 'border-t border-border')}
            >
              <dt className='text-sm text-muted-foreground'>{fact.label}</dt>
              <dd className='font-mono text-sm font-semibold text-foreground'>{fact.value}</dd>
            </div>
          ))}
        </dl>
        <p className='text-sm leading-relaxed text-foreground'>{verdictOf(owners, threshold, result)}</p>
      </div>
    </div>
  )
}

export default ThresholdCalculator
