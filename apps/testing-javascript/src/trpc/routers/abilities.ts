import {getSignedInUser} from '@skillrecordings/skill-lesson/lib/signed-in-user'
import {defineRulesForPurchases} from '@skillrecordings/skill-lesson/utils/ability'

import {publicProcedure, router} from '@skillrecordings/skill-lesson'

export const abilitiesRouter = router({
  getAbilities: publicProcedure.query(async ({ctx, input}) => {
    return defineRulesForPurchases({
      user: await getSignedInUser(ctx.req),
    }) as any
  }),
})
