// PHASE-1 SEAM — guest-only auth store (no Supabase). Same exports the app uses.
import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'

export interface SeamUser {
  id: string
  user_metadata?: Record<string, unknown>
}

export interface AuthStoreState {
  session: null
  user: SeamUser | null
  loading: boolean
  initialized: boolean
  error: string | null
}
export interface AuthStoreActions {
  initialize: () => () => void
  refresh: () => Promise<void>
  signOut: () => Promise<void>
  _setSession: (session: null) => void
}
export type AuthStore = AuthStoreState & AuthStoreActions

export const useAuthStore = create<AuthStore>()(() => ({
  session: null,
  user: null,
  loading: false,
  initialized: true,
  error: null,
  initialize: () => () => {},
  refresh: async () => {},
  signOut: async () => {},
  _setSession: () => {},
}))

export const useAuth = () =>
  useAuthStore(
    useShallow((s) => ({
      user: s.user,
      session: s.session,
      loading: s.loading,
    })),
  )