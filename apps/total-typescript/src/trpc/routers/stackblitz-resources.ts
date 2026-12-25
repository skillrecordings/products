import {publicProcedure, router} from '@skillrecordings/skill-lesson'
import {getListedLessonId} from '@skillrecordings/skill-lesson/lib/modules'
import {z} from 'zod'
import {getExercise} from '../../lib/exercises'

export const stackblitzResourceRouter = router({
  byExerciseSlug: publicProcedure
    .input(
      z.object({
        type: z.string(),
        slug: z.string(),
        moduleSlug: z.string().optional(),
      }),
    )
    .query(async ({ctx, input}) => {
      const {slug, moduleSlug} = input
      const lessonId = await getListedLessonId(slug, moduleSlug)
      const lesson = await getExercise(lessonId || slug)

      if (!lesson) {
        return null
      }

      return input.type === 'solution'
        ? lesson.solution?.stackblitz
        : lesson.stackblitz
    }),
})
