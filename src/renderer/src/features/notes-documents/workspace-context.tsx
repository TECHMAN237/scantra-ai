import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'

/** Save state of the page editor, lifted to the workspace toolbar so it is visible on every step. */
export type SaveState = 'idle' | 'saved' | 'dirty' | 'saving' | 'error'

interface WorkspaceStore {
  saveState: SaveState
  setSaveState: (state: SaveState) => void
}

const WorkspaceContext = createContext<WorkspaceStore>({ saveState: 'idle', setSaveState: () => undefined })

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [saveState, setSaveState] = useState<SaveState>('idle')
  const value = useMemo(() => ({ saveState, setSaveState }), [saveState])
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>
}

export const useWorkspaceStore = () => useContext(WorkspaceContext)
