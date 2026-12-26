import {getSignedInUser} from '@skillrecordings/skill-lesson/lib/signed-in-user'
import {defineRulesForPurchases} from '@skillrecordings/skill-lesson/utils/ability'

import {publicProcedure, router} from '@skillrecordings/skill-lesson'

export const abilitiesRouter = router({
  getAbilities: publicProcedure.query(async ({ctx, input}) => {
    const country =
      (ctx.req.headers['x-vercel-ip-country'] as string) ||
      process.env.DEFAULT_COUNTRY ||
      'US'

    // These rules are about the account: invoices, team, admin. They come from
    // the session alone, so the menu keeps working when Sanity doesn't.
    return defineRulesForPurchases({
      user: await getSignedInUser(ctx.req),
      country,
    }) as any
  }),
})
