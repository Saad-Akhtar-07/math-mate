import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { clearProgressCache } from '../api/progressCache.js'
import { authConfigured, supabase } from './supabase.js'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null)
  const [loading, setLoading] = useState(authConfigured)
  const userId = session?.user?.id || null

  // Progress kept in memory belongs to one account; drop it when the account changes.
  useEffect(() => { clearProgressCache() }, [userId])

  useEffect(() => {
    if (!supabase) return undefined
    let active = true
    supabase.auth.getSession().then(({ data }) => {
      if (active) {
        setSession(data.session)
        setLoading(false)
      }
    })
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (active) {
        setSession(nextSession)
        setLoading(false)
      }
    })
    return () => {
      active = false
      listener.subscription.unsubscribe()
    }
  }, [])

  const value = useMemo(() => ({
    configured: authConfigured,
    session,
    user: session?.user || null,
    loading,
    signOut: () => supabase?.auth.signOut(),
  }), [session, loading])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used inside AuthProvider')
  return value
}
