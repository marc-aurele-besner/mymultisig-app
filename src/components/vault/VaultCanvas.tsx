import { useEffect } from 'react'

import useMediaQuery, { REDUCED_MOTION_QUERY } from './useMediaQuery'

const savesData = () => {
  const { connection } = navigator as Navigator & { connection?: { saveData?: boolean } }
  return connection?.saveData === true
}

const whenIdle = (run: () => void) => {
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(run, { timeout: 2000 })
    return () => window.cancelIdleCallback(id)
  }
  const id = setTimeout(run, 300)
  return () => clearTimeout(id)
}

/**
 * Puts the 3D vault behind the page, once the page itself is up. three.js is
 * its own chunk, never requested under reduced motion or data saving.
 *
 * The canvas goes on <body>: inside the page it would sit under a transformed
 * ancestor (the route transition), which breaks `position: fixed`.
 */
const VaultCanvas: React.FC = () => {
  const reducedMotion = useMediaQuery(REDUCED_MOTION_QUERY)

  useEffect(() => {
    if (reducedMotion || savesData()) return
    let stop: (() => void) | undefined
    let cancelled = false
    const canvas = document.createElement('canvas')
    canvas.setAttribute('aria-hidden', 'true')
    canvas.dataset.vault = ''
    // Above the shell's ambient glow (z-0, earlier in the document), below its content (z-1)
    canvas.className = 'pointer-events-none fixed left-0 top-0 z-0 h-lvh w-full'

    const cancelIdle = whenIdle(() => {
      import('./scene')
        .then(({ startVault }) => {
          if (cancelled) return
          document.body.appendChild(canvas)
          stop = startVault(canvas, () => canvas.remove())
        })
        // No WebGL, or the chunk did not load: the drawn figures stay
        .catch(() => canvas.remove())
    })

    return () => {
      cancelled = true
      cancelIdle()
      stop?.()
      canvas.remove()
    }
  }, [reducedMotion])

  return null
}

export default VaultCanvas
