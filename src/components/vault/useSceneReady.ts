import { useSyncExternalStore } from 'react'

import { getScene, subscribeScene } from './stages'

// True while the 3D vault is on screen, false when the drawn figures stand in.
const useSceneReady = () =>
  useSyncExternalStore(
    subscribeScene,
    () => getScene() !== null,
    () => false
  )

export default useSceneReady
