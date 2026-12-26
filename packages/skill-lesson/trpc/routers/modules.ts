import {z} from 'zod'
import {publicProcedure, router} from '../trpc.server'
import {getModule} from '../../lib/modules'
import {getSection} from '../../lib/sections'
import {getLesson} from '../../lib/lesson-resource'
import {findInModule} from '../../utils/find-in-module'
import {defineRulesForPurchases, getCurrentAbility} from '../../utils/ability'
import {
  getPurchasedModules,
  getViewer,
  withFreshPurchases,
  withoutPurchases,
} from '../../lib/viewer'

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
      const asker = await getViewer(ctx.req)
      // The page of a tip or a talk passes a stand-in, not a module that exists.
      const isStandIn = ['tip', 'talk'].includes(input.moduleType || '')
      const module =
        input.moduleSlug && !isStandIn
          ? await getModule(input.moduleSlug)
          : undefined

      const {sectionId, lessonId} = findInModule(module, {
        section: input.sectionSlug,
        lesson: input.lessonSlug,
      })
      const lesson = input.lessonSlug
        ? await getLesson(input.lessonSlug, lessonId)
        : undefined
      const section = input.sectionSlug
        ? await getSection(input.sectionSlug, sectionId)
        : undefined

      const place = {module, lesson, section, isSolution: input.isSolution}
      // The page shows a video only when these rules and the video itself
      // agree, so both go by the same purchases.
      const isFree = getCurrentAbility({
        ...withoutPurchases(asker),
        ...place,
      }).can('view', 'Content')
      const viewer = module && !isFree ? await withFreshPurchases(asker) : asker

      return defineRulesForPurchases({
        ...viewer,
        purchasedModules: await getPurchasedModules(viewer.user),
        ...place,
      }) as any[]
    }),
})
