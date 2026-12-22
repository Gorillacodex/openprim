import { base64url, hmacSign, hmacVerify } from '@openprim/util/crypto'
import { generateOpaqueToken } from '@openprim/util/tokens'

const VERSION = 'r1'
// A JWT signing input never contains ':', so a signature made for one use cannot pass for the other.
const signingInput = (session: string, random: string) => `openprim:refresh:${VERSION}:${session}.${random}`

function decodeSessionId(value: string): string | null {
  try {
    const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'))
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)))
  } catch {
    return null
  }
}

/** A random refresh token that names its session and is signed, so it stays recognisable after any number of rotations. */
export async function issueRefreshToken(sessionId: string, secret: string): Promise<string> {
  const session = base64url(new TextEncoder().encode(sessionId))
  const random = generateOpaqueToken()
  return `${VERSION}.${session}.${random}.${await hmacSign(signingInput(session, random), secret)}`
}

/** The session a genuine refresh token was issued for; null for tokens of the older format and for forged ones. */
export async function refreshTokenSession(token: string, secrets: readonly string[]): Promise<string | null> {
  // Untyped callers may pass a missing cookie.
  if (typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 4 || parts[0] !== VERSION) return null
  const [, session, random, signature] = parts as [string, string, string, string]
  for (const secret of secrets) {
    if (await hmacVerify(signingInput(session, random), secret, signature)) return decodeSessionId(session)
  }
  return null
}
