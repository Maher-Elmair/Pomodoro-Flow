// PHASE-1 SEAM — no Supabase types; same `{ session, user, loading }` shape.
import { useEffect } from 'react'
import { useAuth, useAuthStore, type SeamUser } from '@/app/store/auth/authStore'

export interface AuthState {
  session: null
  user: SeamUser | null
  loading: boolean
}

export function useAuthSession(): AuthState {
  useEffect(() => {
    return useAuthStore.getState().initialize()
  }, [])
  return useAuth()
}
