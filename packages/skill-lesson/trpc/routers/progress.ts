import groq from 'groq'
import {z} from 'zod'
import {TRPCError} from '@trpc/server'
import {getSdk} from '@skillrecordings/database'
import {publicProcedure, router} from '../trpc.server'
import {getToken, type JWT} from 'next-auth/jwt'
import {getLesson} from '../../lib/lesson-resource'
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

function progressError(error: unknown) {
  console.error(error)
  return {error: error instanceof Error ? error.message : 'Unknown Error'}
}

export const progressRouter = router({
  add: publicProcedure
    .input(z.object({lessonSlug: z.string()}))
    .mutation(async ({ctx, input}) => {
      const token = await getToken({req: ctx.req})
      const userId = sessionUserId(token)
      if (!token || !userId) return {error: 'sign in to save progress'}
      try {
        const lesson = await getLesson(input.lessonSlug)
        await getSdk().completeLessonProgressForUser({
          userId,
          lessonId: lesson._id,
        })
        await sendInngestProgressEvent({
          user: token,
          lessonId: lesson._id,
          lessonSlug: lesson.slug,
        })
        return true
      } catch (error) {
        return progressError(error)
      }
    }),
  toggle: publicProcedure
    .input(z.object({lessonSlug: z.string(), moduleId: z.string().optional()}))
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
        const lesson = await getLesson(input.lessonSlug)
        const progress = await getSdk().toggleLessonProgressForUser({
          userId,
          lessonId: lesson._id,
          moduleId: input.moduleId,
        })
        const moduleProgress = await getModuleProgress({
          moduleId: input.moduleId ?? '',
          userId,
        })
        if (progress.completedAt) {
          await sendInngestProgressEvent({
            user: token,
            lessonId: lesson._id,
            lessonSlug: lesson.slug,
          })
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
