import {inngest} from '@/inngest/inngest.server'
import {userCreated} from '@/inngest/functions/user/user-created'
import {sanityProductFunctions} from '@/inngest/functions/sanity/product'
import {retryPurchaseTagging} from '@skillrecordings/skill-api/dist/core/services/convertkit/retry-purchase-tagging'
import {activateNormalPrice} from '@/inngest/functions/activate-normal-price'

export const inngestConfig = {
  client: inngest,
  functions: [
    userCreated,
    ...sanityProductFunctions,
    retryPurchaseTagging(inngest),
    activateNormalPrice,
  ],
}
