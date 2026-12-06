'use client'

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useRouter } from 'next/navigation'
import type { AdminProfileDto } from '@pressedoils/shared'
import { adminApi, AdminApiError } from '@/lib/admin-api'

const SESSION_STALE_MS = 15_000

type SessionStatus = 'idle' | 'loading' | 'ready' | 'unauthenticated' | 'error'

interface AdminSessionContextValue {
  profile: AdminProfileDto | null
  status: SessionStatus
  ensureProfile: () => Promise<AdminProfileDto | null>
  refreshProfile: () => Promise<AdminProfileDto | null>
  clearSession: () => void
}

const AdminSessionContext = createContext<AdminSessionContextValue | null>(null)

export function AdminSessionProvider({ children }: { children: ReactNode }) {
  const router = useRouter()
  const [profile, setProfile] = useState<AdminProfileDto | null>(null)
  const [status, setStatus] = useState<SessionStatus>('idle')

  const profileRef = useRef<AdminProfileDto | null>(null)
  const lastVerifiedAtRef = useRef<number>(0)
  const pendingRef = useRef<Promise<AdminProfileDto | null> | null>(null)
  const pendingSeqRef = useRef<number>(0)
  const epochRef = useRef<number>(0)

  const clearSession = useCallback(() => {
    epochRef.current += 1
    pendingRef.current = null
    lastVerifiedAtRef.current = 0
    profileRef.current = null
    setProfile(null)
    setStatus('idle')
  }, [])

  const fetchProfile = useCallback(
    async (options: { background?: boolean } = {}): Promise<AdminProfileDto | null> => {
      if (pendingRef.current) {
        return pendingRef.current
      }

      const requestEpoch = epochRef.current
      const requestSeq = ++pendingSeqRef.current
      if (!options.background && !profileRef.current) {
        setStatus('loading')
      }

      const task = (async () => {
        try {
          const me = await adminApi.getMe()
          if (epochRef.current !== requestEpoch) return null
          profileRef.current = me
          lastVerifiedAtRef.current = Date.now()
          setProfile(me)
          setStatus('ready')
          return me
        } catch (err) {
          if (epochRef.current !== requestEpoch) return null
          if (err instanceof AdminApiError && err.status === 401) {
            profileRef.current = null
            lastVerifiedAtRef.current = 0
            setProfile(null)
            setStatus('unauthenticated')
            router.replace('/login')
            return null
          }
          if (!options.background || !profileRef.current) {
            profileRef.current = null
            setProfile(null)
            setStatus('error')
          }
          return profileRef.current
        } finally {
          if (pendingSeqRef.current === requestSeq) {
            pendingRef.current = null
          }
        }
      })()

      pendingRef.current = task
      return task
    },
    [router],
  )

  const ensureProfile = useCallback(async (): Promise<AdminProfileDto | null> => {
    const cached = profileRef.current
    if (cached) {
      if (Date.now() - lastVerifiedAtRef.current > SESSION_STALE_MS) {
        void fetchProfile({ background: true })
      }
      return cached
    }
    return fetchProfile({ background: false })
  }, [fetchProfile])

  const refreshProfile = useCallback(async (): Promise<AdminProfileDto | null> => {
    lastVerifiedAtRef.current = 0
    return fetchProfile({ background: Boolean(profileRef.current) })
  }, [fetchProfile])

  const value = useMemo<AdminSessionContextValue>(
    () => ({
      profile,
      status,
      ensureProfile,
      refreshProfile,
      clearSession,
    }),
    [profile, status, ensureProfile, refreshProfile, clearSession],
  )

  return <AdminSessionContext.Provider value={value}>{children}</AdminSessionContext.Provider>
}

export function useAdminSession(): AdminSessionContextValue {
  const ctx = useContext(AdminSessionContext)
  if (!ctx) {
    throw new Error('useAdminSession must be used inside AdminSessionProvider')
  }
  return ctx
}
