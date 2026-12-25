import {publicProcedure, router} from '@skillrecordings/skill-lesson'
import {canViewVideo} from '@skillrecordings/skill-lesson/lib/video-access'
import {getVideoResource} from '@skillrecordings/skill-lesson/lib/video-resources'
import {getViewer} from '@skillrecordings/skill-lesson/lib/viewer'
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import groq from 'groq'
import {z} from 'zod'
import {getExercise} from '../../lib/exercises'
import {serializeBody} from '../../lib/lesson-body'

export const exercisesRouter = router({
  /**
   * The text of a lesson, or of its solution. Null for someone who may not
   * watch its video. An error says nothing about access.
   */
  body: publicProcedure
    .input(z.object({id: z.string(), isSolution: z.boolean()}))
    .query(async ({ctx, input}) => {
      // The answer depends on who asked, so no shared cache may keep it.
      ctx.res.setHeader('Cache-Control', 'private, no-store')

      const exercise = await getExercise(input.id)
      const lesson = input.isSolution ? exercise?.solution : exercise
      if (!lesson?.videoResourceId || typeof lesson.body !== 'string') {
        return null
      }

      const [viewer, video] = await Promise.all([
        getViewer(ctx.req),
        getVideoResource(lesson.videoResourceId),
      ])
      return (await canViewVideo(viewer, video))
        ? await serializeBody(lesson.body)
        : null
    }),
  getExerciseForBook: publicProcedure
    .input(
      z.object({
        resourceId: z.string(),
      }),
    )
    .query(async ({ctx, input}) => {
      const {resourceId} = input
      const exercise = await sanityClient.fetch(
        groq`*[_type in ['exercise', 'explainer', 'interview'] && slug.current == $slugOrId || _id == $slugOrId][0]{
            title,
            "slug": slug.current,
            "videoResourceId": resources[@->._type == 'videoResource'][0]->_id,
            "section": *[_type == 'section' && references(^._id)][0]{
                _id,
                "slug": slug.current,
                "workshop": *[_type == 'module' && references(^._id)][0]{
                    title,
                    "slug": slug.current,
                },
            },
          }`,
        {
          slugOrId: resourceId,
        },
      )

      return exercise
    }),
})
