import {getToken} from 'next-auth/jwt'
import {
  defineRulesForPurchases,
  UserSchema,
} from '@skillrecordings/skill-lesson/utils/ability'

import {publicProcedure, router} from '@skillrecordings/skill-lesson'
import {getProducts} from '@skillrecordings/skill-lesson/lib/products'

export const abilitiesRouter = router({
  getAbilities: publicProcedure.query(async ({ctx, input}) => {
    const country =
      (ctx.req.headers['x-vercel-ip-country'] as string) ||
      process.env.DEFAULT_COUNTRY ||
      'US'
    const token = await getToken({req: ctx.req})

    let purchasedModules = []

    if (token) {
      const user = UserSchema.parse(token)
      const productsPurchased =
        user.purchases?.map((purchase) => purchase.productId) || []
      purchasedModules = await getProducts(productsPurchased)
    }

    return defineRulesForPurchases({
      ...(token && {user: UserSchema.parse(token)}),
      purchasedModules,
      country,
    }) as any
  }),
})
