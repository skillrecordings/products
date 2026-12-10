import {getToken} from 'next-auth/jwt'
import {
  defineRulesForPurchases,
  UserSchema,
} from '@skillrecordings/skill-lesson/utils/ability'

import {publicProcedure, router} from '@skillrecordings/skill-lesson'

export const abilitiesRouter = router({
  getAbilities: publicProcedure.query(async ({ctx, input}) => {
    const token = await getToken({req: ctx.req})

    return defineRulesForPurchases({
      ...(token && {user: UserSchema.parse(token)}),
    }) as any
  }),
})
