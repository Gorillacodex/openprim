export type IssueApiKeyInput = {
  owner: string
  issuedBy: {
    owner: string
  }
  scopes: string[]
  expiresAt?: Date | null
}

export type IssuedApiKey = {
  id: string
  key: string
}

export type VerifiedApiKey = {
  id: string
  owner: string
  scopes: string[]
}

export type VerifyApiKeyOptions = {
  /**
   * Whether the owner may still use their keys. A key is refused unless this returns true, and an error is passed on.
   * Without it, call `revokeApiKeysForOwner` wherever you disable an account.
   */
  isOwnerActive?: (owner: string) => boolean | Promise<boolean>
  now?: Date
  onLastUsedAtUpdateError?: (error: import('./errors.js').ApiKeyLastUsedAtUpdateError) => void
}
