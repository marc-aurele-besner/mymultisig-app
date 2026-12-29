import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'

import { MultiSigFactory, MultiSig, MultiSigTransactionRequest } from '../models/MultiSigs'
import multiSigFactories from '../constants/multiSigFactory'

export type CascadeTrigger = 'executed' | 'failed' | 'reset' | 'cancelled'

export type LastCascade = {
  sourceId: string
  trigger: CascadeTrigger
  cancelledIds: string[]
  at: string
}

interface MultiSigDefaultState {
  multiSigFactory: MultiSigFactory[]
  multiSigs: MultiSig[]
  selectedMultiSigAddress: `0x${string}` | null
  multiSigTransactionRequests: MultiSigTransactionRequest[]
  selectedMultiSigTransactionRequest: string | null
  // Transient banner info for the cascade that just ran. Not persisted
  // — the banner auto-dismisses after 60s and we don't want stale
  // notifications to survive a page reload.
  lastCascade: LastCascade | null
}

interface MultiSigState extends MultiSigDefaultState {
  setMultiSigFactory: (multiSigFactory: MultiSigFactory[]) => void
  saveMultiSigFactory: (multiSigFactory: MultiSigFactory, account: string) => void
  setMultiSigs: (multiSigs: MultiSig[]) => void
  addMultiSig: (multiSig: MultiSig) => void
  updateMultiSig: (address: `0x${string}`, patch: Partial<MultiSig>) => void
  clearAllMultiSig: () => void
  setSelectedMultiSigAddress: (selectedMultiSigAddress: `0x${string}` | null) => void
  setMultiSigTransactionRequests: (multiSigTransactionRequests: MultiSigTransactionRequest[]) => void
  addMultiSigTransactionRequest: (multiSigTransactionRequest: MultiSigTransactionRequest) => void
  updateMultiSigTransactionRequest: (id: string, multiSigTransactionRequest: MultiSigTransactionRequest) => void
  removeMultiSigTransactionRequest: (id: string) => void
  setSelectedMultiSigTransactionRequest: (selectedMultiSigTransactionRequest: string | null) => void
  clearAllMultiSigTransactionRequests: () => void
  setLastCascade: (lastCascade: LastCascade | null) => void
}

const initialState: MultiSigDefaultState = {
  multiSigFactory: multiSigFactories,
  multiSigs: [],
  selectedMultiSigAddress: null,
  multiSigTransactionRequests: [],
  selectedMultiSigTransactionRequest: null,
  lastCascade: null
}

const useMultiSigs = create<MultiSigState>()(
  persist(
    (set) => ({
      ...initialState,
      setMultiSigFactory: (multiSigFactory) => set(() => ({ multiSigFactory })),
      // Adds the factory, or records that this account saved it too.
      saveMultiSigFactory: (multiSigFactory, account) =>
        set((state) => {
          const owner = account.toLowerCase()
          const isSame = (item: MultiSigFactory) =>
            item.chainId === multiSigFactory.chainId &&
            item.address.toLowerCase() === multiSigFactory.address.toLowerCase()
          return {
            multiSigFactory: state.multiSigFactory.some(isSame)
              ? state.multiSigFactory.map((item) =>
                  isSame(item) ? { ...item, savedBy: [...new Set([...(item.savedBy ?? []), owner])] } : item
                )
              : [...state.multiSigFactory, { ...multiSigFactory, savedBy: [owner] }]
          }
        }),
      setMultiSigs: (multiSigs) => set(() => ({ multiSigs })),
      addMultiSig: (multiSig) =>
        set((state) => ({
          multiSigs: [...state.multiSigs, multiSig]
        })),
      updateMultiSig: (address, patch) =>
        set((state) => ({
          multiSigs: state.multiSigs.map((item) =>
            item.address.toLowerCase() === address.toLowerCase() ? { ...item, ...patch } : item
          )
        })),
      clearAllMultiSig: () => set(() => ({ ...initialState })),
      setSelectedMultiSigAddress: (selectedMultiSigAddress) => set(() => ({ selectedMultiSigAddress })),
      setMultiSigTransactionRequests: (multiSigTransactionRequests) => set(() => ({ multiSigTransactionRequests })),
      addMultiSigTransactionRequest: (multiSigTransactionRequest) =>
        set((state) => ({
          multiSigTransactionRequests: [...state.multiSigTransactionRequests, multiSigTransactionRequest]
        })),
      updateMultiSigTransactionRequest: (id, multiSigTransactionRequest) =>
        set((state) => ({
          multiSigTransactionRequests: state.multiSigTransactionRequests.map((item) =>
            item.id === id ? multiSigTransactionRequest : item
          )
        })),
      removeMultiSigTransactionRequest: (id) =>
        set((state) => ({
          multiSigTransactionRequests: state.multiSigTransactionRequests.filter((item) => item.id !== id)
        })),
      setSelectedMultiSigTransactionRequest: (selectedMultiSigTransactionRequest) =>
        set(() => ({ selectedMultiSigTransactionRequest })),
      clearAllMultiSigTransactionRequests: () => set(() => ({ ...initialState })),
      setLastCascade: (lastCascade) => set(() => ({ lastCascade }))
    }),
    {
      name: 'multiSigs-storage',
      storage: createJSONStorage(() => localStorage),
      // Factories shipped with the contract package must show up even for
      // users with an older persisted list (e.g. the new sepolia factory),
      // while keeping factories the user deployed or imported themselves.
      merge: (persistedState, currentState) => {
        const persisted = (persistedState ?? {}) as Partial<MultiSigDefaultState>
        const persistedFactories = persisted.multiSigFactory ?? []
        const sameFactory = (a: MultiSigFactory, b: MultiSigFactory) =>
          a.chainId === b.chainId && a.address.toLowerCase() === b.address.toLowerCase()
        const multiSigFactory = [
          ...multiSigFactories.map(
            (factory) => persistedFactories.find((candidate) => sameFactory(candidate, factory)) ?? factory
          ),
          ...persistedFactories.filter(
            (candidate) => !multiSigFactories.some((factory) => sameFactory(candidate, factory))
          )
        ]
        return { ...currentState, ...persisted, multiSigFactory, lastCascade: null }
      }
    }
  )
)

export default useMultiSigs
