import { describe, expect, it } from 'vitest'

import { deriveCodeChallengeS256, verifyCodeVerifierS256 } from './pkce.js'

describe('pkce', () => {
  it('derives a base64url challenge with no padding or non-url characters', async () => {
    const challenge = await deriveCodeChallengeS256('pkce-verifier-derive')

    expect(challenge).toMatch(/^[A-Za-z0-9\-_]+$/)
  })

  it('accepts the verifier that produced the challenge', async () => {
    const verifier = 'pkce-verifier-accept'

    await expect(
      verifyCodeVerifierS256(verifier, await deriveCodeChallengeS256(verifier)),
    ).resolves.toBe(true)
  })

  it('rejects a challenge that shares a long prefix with the correct one', async () => {
    const challenge = await deriveCodeChallengeS256('pkce-verifier-prefix')
    const nearMiss = `${challenge.slice(0, -1)}${challenge.endsWith('A') ? 'B' : 'A'}`

    await expect(verifyCodeVerifierS256('pkce-verifier-prefix', nearMiss)).resolves.toBe(false)
  })

  it('rejects a challenge of a different length without throwing', async () => {
    await expect(verifyCodeVerifierS256('pkce-verifier-length', 'short')).resolves.toBe(false)
  })
})
