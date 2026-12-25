import {publicProcedure, router} from '@skillrecordings/skill-lesson'
import {canViewLesson} from '@skillrecordings/skill-lesson/lib/video-access'
import {getViewer} from '@skillrecordings/skill-lesson/lib/viewer'
import {z} from 'zod'
import {getExercise} from 'lib/exercises'
import {serializeBody} from 'lib/lesson-body'

export const exercisesRouter = router({
  /**
   * The text of a lesson, or of its solution. Null for someone who may not
   * read it. An error says nothing about access.
   */
  body: publicProcedure
    .input(
      z.object({
        slug: z.string(),
        id: z.string(),
        isSolution: z.boolean().default(false),
      }),
    )
    .query(async ({ctx, input}) => {
      // The answer depends on who asked, so no shared cache may keep it.
      ctx.res.setHeader('Cache-Control', 'private, no-store')

      const {slug, id, isSolution} = input
      const exercise = await getExercise(slug, false, id)
      const lesson = isSolution ? exercise?.solution : exercise
      if (!exercise?._id || typeof lesson?.body !== 'string') return null
      if (!lesson.videoResourceId) {
        console.warn(
          `[exercises.body] no video: ${exercise._id}${
            isSolution ? ' solution' : ''
          }`,
        )
      }

      // The lesson that was found, which may not be the one asked for.
      const viewer = await getViewer(ctx.req)
      return (await canViewLesson(viewer, {id: exercise._id, isSolution}))
        ? await serializeBody(lesson.body)
        : null
    }),
})
