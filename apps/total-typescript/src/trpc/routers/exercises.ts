import {publicProcedure, router} from '@skillrecordings/skill-lesson'
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import groq from 'groq'
import {z} from 'zod'

export const exercisesRouter = router({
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
