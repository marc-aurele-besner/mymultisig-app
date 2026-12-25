import React from 'react'

interface UnknownModuleOverrideProps {
  modules: readonly string[]
  checked: boolean
  onChange: (checked: boolean) => void
}

// The explicit acknowledgement required to enable a module the app does not
// know for this network.
const UnknownModuleOverride: React.FC<UnknownModuleOverrideProps> = ({ modules, checked, onChange }) => (
  <label className='flex items-start gap-3 rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive'>
    <input
      type='checkbox'
      className='mt-0.5 h-4 w-4 shrink-0 accent-destructive'
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
    />
    <span>
      I understand that {modules.length > 1 ? 'these modules' : 'this module'} can move the wallet&apos;s funds without
      owner signatures. Not on the known list for this network:{' '}
      <span className='break-all font-mono'>{modules.join(', ')}</span>
    </span>
  </label>
)

export default UnknownModuleOverride
