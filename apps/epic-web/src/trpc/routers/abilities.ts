import {getToken} from 'next-auth/jwt'
import {
  defineRulesForPurchases,
  UserSchema,
} from '@skillrecordings/skill-lesson/utils/ability'

import {publicProcedure, router} from '@skillrecordings/skill-lesson'

export const abilitiesRouter = router({
  getAbilities: publicProcedure.query(async ({ctx, input}) => {
    const country =
      (ctx.req.headers['x-vercel-ip-country'] as string) ||
      process.env.DEFAULT_COUNTRY ||
      'US'
    const token = await getToken({req: ctx.req})

    // These rules are about the account: invoices, team, admin. They come from
    // the session alone, so the menu keeps working when Sanity doesn't.
    return defineRulesForPurchases({
      ...(token && {user: UserSchema.parse(token)}),
      country,
    }) as any
  }),
})
