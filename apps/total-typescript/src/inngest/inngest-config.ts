import {inngest} from '@/inngest/inngest.server'
import {userCreated} from '@/inngest/functions/user/user-created'
import {sanityProductFunctions} from '@/inngest/functions/sanity/product'
import {syncConvertkitPurchases} from '@/inngest/functions/sync-convertkit-purchases'
import {retryPurchaseTagging} from '@skillrecordings/skill-api/dist/core/services/convertkit/retry-purchase-tagging'
import {activateNormalPrice} from '@/inngest/functions/activate-normal-price'

export const inngestConfig = {
  client: inngest,
  functions: [
    userCreated,
    ...sanityProductFunctions,
    syncConvertkitPurchases,
    retryPurchaseTagging(inngest),
    activateNormalPrice,
  ],
}
