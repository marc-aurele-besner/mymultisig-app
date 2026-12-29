import { useCallback, useSyncExternalStore } from 'react'

// Same condition as the `pin:` variant in globals.css
export const PIN_QUERY = '(min-height: 640px) and (prefers-reduced-motion: no-preference)'
export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

const useMediaQuery = (query: string) => {
  const subscribe = useCallback(
    (listener: () => void) => {
      const list = window.matchMedia(query)
      list.addEventListener('change', listener)
      return () => list.removeEventListener('change', listener)
    },
    [query]
  )
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false
  )
}

export default useMediaQuery
