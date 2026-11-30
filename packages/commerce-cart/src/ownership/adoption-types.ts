import type { OwnedCartScope } from './types.js'

/** Both scopes are authenticated by the host; original expected revisions identify the adopted draft intent. */
export interface OwnedCartAdoption {
  source: OwnedCartScope
  target: OwnedCartScope
  operationId: string
  expectedSourceRevision: number
  expectedTargetRevision: number
}
