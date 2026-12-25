import {z} from 'zod'
import {publicProcedure, router} from '../trpc.server'
import {getModule} from '../../lib/modules'
import {getSection} from '../../lib/sections'
import {getLesson} from '../../lib/lesson-resource'
import {defineRulesForPurchases} from '../../utils/ability'
import {getPurchasedModules, getViewer} from '../../lib/viewer'

export const modulesRouter = router({
  rules: publicProcedure
    .input(
      z.object({
        moduleSlug: z.string().nullish(),
        moduleType: z.string().optional(),
        lessonSlug: z.string().optional(),
        sectionSlug: z.string().optional(),
        isSolution: z.boolean().default(false).optional(),
        convertkitSubscriberId: z.number().optional(),
      }),
    )
    .query(async ({ctx, input}) => {
      const viewer = await getViewer(ctx.req)
      const module = input.moduleSlug && (await getModule(input.moduleSlug))

      const lesson = input.lessonSlug
        ? await getLesson(input.lessonSlug)
        : undefined
      const section = input.sectionSlug
        ? await getSection(input.sectionSlug)
        : undefined

      return defineRulesForPurchases({
        ...viewer,
        purchasedModules: await getPurchasedModules(viewer.user),
        module,
        lesson,
        section,
        isSolution: input.isSolution,
      }) as any[]
    }),
})
