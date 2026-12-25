import {publicProcedure, router} from '@skillrecordings/skill-lesson'
import {canViewLesson} from '@skillrecordings/skill-lesson/lib/video-access'
import {getViewer} from '@skillrecordings/skill-lesson/lib/viewer'
import {z} from 'zod'
import {getExercise} from 'lib/exercises'
import {serializeBody} from 'lib/lesson-body'

export const exercisesRouter = router({
  /**
   * The text of a lesson. Null for someone who may not read it. An error says
   * nothing about access.
   */
  body: publicProcedure
    .input(z.object({slug: z.string(), id: z.string()}))
    .query(async ({ctx, input}) => {
      // The answer depends on who asked, so no shared cache may keep it.
      ctx.res.setHeader('Cache-Control', 'private, no-store')

      const lesson = await getExercise(input.slug, false, input.id)
      if (!lesson?._id || typeof lesson.body !== 'string') return null
      if (!lesson.videoResourceId) {
        console.warn(`[exercises.body] no video: ${lesson._id}`)
      }

      // The lesson that was found, which may not be the one asked for.
      const viewer = await getViewer(ctx.req)
      return (await canViewLesson(viewer, {id: lesson._id}))
        ? await serializeBody(lesson.body)
        : null
    }),
})
