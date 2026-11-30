import type { ReactNode } from 'react'
import { ReviewsContext, type ReviewsClient } from './client.js'

export function ReviewsProvider({
  client,
  children,
}: {
  client: ReviewsClient
  children: ReactNode
}) {
  return <ReviewsContext.Provider value={client}>{children}</ReviewsContext.Provider>
}
