import { useAuthContext } from './AuthProvider.js'

export function useCurrentUser() {
  const { user, loading, error, reload } = useAuthContext('useCurrentUser')
  return { user, loading, error, reload }
}
