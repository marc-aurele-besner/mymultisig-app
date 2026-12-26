import { useState } from 'react'

import { keepModuleAck, moduleAckToken } from '../utils/moduleSafety'

// The "I understand" tick for enabling unknown modules. It is tied to the
// chain, wallet and modules it was given for, and cleared when they change.
const useModuleAck = (chainId: number | undefined, wallet: string, unknownModules: readonly string[]) => {
  const token = moduleAckToken(chainId, wallet, unknownModules)
  const [ack, setAck] = useState('')
  // Adjusting state during render: React re-renders before painting.
  if (keepModuleAck(ack, token) !== ack) setAck('')

  return {
    ack,
    checked: token !== '' && ack === token,
    setChecked: (checked: boolean) => setAck(checked ? token : '')
  }
}

export default useModuleAck
