import { useCallback, useRef, useState } from 'react'
import type { Principal, SignInCredentials } from '@platform-modules/auth'
import { useAuthContext } from './AuthProvider.js'

export function useSignIn() {
  const { client, setUser } = useAuthContext('useSignIn')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<Error | null>(null)
  const clientRef = useRef(client)
  clientRef.current = client

  const signIn = useCallback(async (creds: SignInCredentials): Promise<Principal> => {
    setPending(true)
    setError(null)
    try {
      const principal = await clientRef.current.signIn(creds)
      setUser(principal)
      setPending(false)
      return principal
    } catch (e: unknown) {
      const err = e instanceof Error ? e : new Error(String(e))
      setError(err)
      setPending(false)
      throw err
    }
  }, [setUser])

  return { signIn, pending, error }
}
