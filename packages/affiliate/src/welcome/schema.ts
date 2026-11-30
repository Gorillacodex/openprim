import { promotionLifecycleSchema, type PromotionLifecycleSchema } from '@platform-modules/commerce-promotions/lifecycle'
import { programConversionsSchema, type ProgramConversionsSchema } from '../conversions/schema.js'
import { welcomeGrant, welcomeReview } from './tables.js'

export { welcomeGrant, welcomeReview } from './tables.js'
export type WelcomeDbSchema = ProgramConversionsSchema & PromotionLifecycleSchema & {
  welcomeGrant: typeof welcomeGrant
  welcomeReview: typeof welcomeReview
}
export const welcomeDbSchema: WelcomeDbSchema = { ...programConversionsSchema, ...promotionLifecycleSchema, welcomeGrant, welcomeReview }
