import {publicProcedure, router} from '@skillrecordings/skill-lesson'
import {z} from 'zod'
import {getWorkshop} from '../../lib/workshops'

export const workshop = router({
  bySlug: publicProcedure
    .input(
      z.object({
        slug: z.string(),
      }),
    )
    .query(async ({ctx, input}) => {
      return await getWorkshop(input.slug)
    }),
})
