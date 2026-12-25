import groq from 'groq'
import {z} from 'zod'
import {TRPCError} from '@trpc/server'
import {getSdk} from '@skillrecordings/database'
import {publicProcedure, router} from '../trpc.server'
import {getToken, type JWT} from 'next-auth/jwt'
import {getLesson} from '../../lib/lesson-resource'
import {getListedLessonId} from '../../lib/modules'
import {LESSON_COMPLETED_EVENT} from '../../inngest/events'
import {Inngest} from 'inngest'
import {getModuleProgress} from '../../lib/module-progress'
import {sanityClient} from '../../utils/sanity-client'

async function sendInngestProgressEvent({
  user,
  lessonId,
  lessonSlug,
}: {
  user: JWT
  lessonId: string
  lessonSlug: string
}) {
  if (process.env.INNGEST_EVENT_KEY) {
    const inngest = new Inngest({
      id:
        process.env.INNGEST_APP_NAME ||
        process.env.NEXT_PUBLIC_SITE_TITLE ||
        'User Progress',
      eventKey: process.env.INNGEST_EVENT_KEY,
    })

    await inngest.send({
      name: LESSON_COMPLETED_EVENT,
      data: {lessonSanityId: lessonId, lessonSlug},
      user,
    })
  }
}

function sessionUserId(token: JWT | null) {
  if (typeof token?.id === 'string' && token.id) return token.id
  return token?.sub
}

async function lessonProgressForSession(token: JWT | null) {
  const userId = sessionUserId(token)
  if (!userId) return []
  try {
    return (await getSdk().getLessonProgressForUser(userId)) || []
  } catch (error) {
    console.error(error)
    return []
  }
}

/** Pass the module when it is known: two lessons can have the same slug. */
const LessonInputSchema = z.object({
  lessonSlug: z.string(),
  moduleSlug: z.string().optional(),
})

const findLesson = async ({
  lessonSlug,
  moduleSlug,
}: z.infer<typeof LessonInputSchema>) =>
  await getLesson(lessonSlug, await getListedLessonId(lessonSlug, moduleSlug))

/**
 * For what follows a save. The progress is already stored, so a failure here
 * must not look like one: the switch would flip back, and the next click would
 * undo the save.
 */
const afterSaving = async <T>(work: () => Promise<T>): Promise<T | null> => {
  try {
    return await work()
  } catch (error) {
    console.error('[progress] saved, but what follows failed:', error)
    return null
  }
}

function progressError(error: unknown) {
  console.error(error)
  return {error: error instanceof Error ? error.message : 'Unknown Error'}
}

export const progressRouter = router({
  add: publicProcedure
    .input(LessonInputSchema)
    .mutation(async ({ctx, input}) => {
      const token = await getToken({req: ctx.req})
      const userId = sessionUserId(token)
      if (!token || !userId) return {error: 'sign in to save progress'}
      try {
        const lesson = await findLesson(input)
        await getSdk().completeLessonProgressForUser({
          userId,
          lessonId: lesson._id,
        })
        await afterSaving(() =>
          sendInngestProgressEvent({
            user: token,
            lessonId: lesson._id,
            lessonSlug: lesson.slug,
          }),
        )
        return true
      } catch (error) {
        return progressError(error)
      }
    }),
  toggle: publicProcedure
    .input(LessonInputSchema.extend({moduleId: z.string().optional()}))
    .mutation(async ({ctx, input}) => {
      const token = await getToken({req: ctx.req})
      const userId = sessionUserId(token)
      if (!token || !userId) {
        throw new TRPCError({
          code: 'UNAUTHORIZED',
          message: 'Sign in to save progress.',
        })
      }
      try {
        const lesson = await findLesson(input)
        const progress = await getSdk().toggleLessonProgressForUser({
          userId,
          lessonId: lesson._id,
          moduleId: input.moduleId,
        })
        // Null when the caller names no module, or it can't be read right now.
        const {moduleId, moduleSlug} = input
        const moduleProgress =
          moduleId || moduleSlug
            ? await afterSaving(() =>
                getModuleProgress({
                  moduleId: moduleId ?? '',
                  moduleSlug,
                  userId,
                }),
              )
            : null
        if (progress.completedAt) {
          await afterSaving(() =>
            sendInngestProgressEvent({
              user: token,
              lessonId: lesson._id,
              lessonSlug: lesson.slug,
            }),
          )
        }
        return {progress, moduleProgress}
      } catch (cause) {
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: 'Could not save progress.',
          cause,
        })
      }
    }),
  get: publicProcedure.query(async ({ctx}) =>
    lessonProgressForSession(await getToken({req: ctx.req})),
  ),
  /** Slugs of the lessons in the signed-in person's own progress. */
  lessonSlugs: publicProcedure.query(
    async ({ctx}): Promise<{slug: string | null}[]> => {
      const progress = await lessonProgressForSession(
        await getToken({req: ctx.req}),
      )
      if (progress.length === 0) return []
      return sanityClient.fetch(
        groq`*[_id in $lessonIds]{"slug": slug.current}`,
        {lessonIds: progress.map(({lessonId}) => lessonId)},
      )
    },
  ),
  clear: publicProcedure
    .input(
      z.object({
        lessons: z.array(z.object({id: z.string(), slug: z.string()})),
      }),
    )
    .mutation(async ({ctx, input}) => {
      const userId = sessionUserId(await getToken({req: ctx.req}))
      if (!userId) return
      try {
        await getSdk().clearLessonProgressForUser({
          userId,
          lessons: input.lessons,
        })
      } catch (error) {
        return progressError(error)
      }
    }),
})
