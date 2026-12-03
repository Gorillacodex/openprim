export function isForbiddenTransferCredential(key: string, value: unknown): boolean {
  return /password|credential/i.test(key) && (key !== 'passwordProtected' || typeof value !== 'boolean')
}
