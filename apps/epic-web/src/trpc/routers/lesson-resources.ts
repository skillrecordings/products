import {publicProcedure, router} from '@skillrecordings/skill-lesson'
import {getListedLessonId} from '@skillrecordings/skill-lesson/lib/modules'
import {z} from 'zod'
import {getExercise} from '../../lib/exercises'

export const lessonResourcesRouter = router({
  byLessonSlug: publicProcedure
    .input(
      z.object({
        slug: z.string(),
        moduleSlug: z.string().optional(),
      }),
    )
    .query(async ({ctx, input}) => {
      const {slug, moduleSlug} = input
      const lessonId = await getListedLessonId(slug, moduleSlug)
      const lesson = await getExercise(slug, true, lessonId)

      const github = lesson?.github || undefined
      const workshopApp = lesson?.workshopApp || undefined

      return {github, workshopApp}
    }),
})
