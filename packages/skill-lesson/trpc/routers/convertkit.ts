import {z} from 'zod'
import {answerSurvey, markLessonComplete} from '../../lib/convertkit'
import {
  formatDate,
  setConvertkitSubscriberFields,
  subscribeToEndpoint,
  updateSubscriber,
} from '@skillrecordings/convertkit-sdk'
import {SubscriberSchema} from '../../schemas/subscriber'
import {getSubscriberFromCookie} from '../../utils/ck-subscriber-from-cookie'
import {publicProcedure, router} from '../trpc.server'
import {isArray, snakeCase} from 'lodash'

const missingSubscriber = {error: 'no subscriber found'}
const moduleInput = z.object({
  module: z.object({slug: z.string(), moduleType: z.string()}),
})

export const convertkitRouter = router({
  updateName: publicProcedure
    .input(
      z.object({
        first_name: z.string().optional(),
        last_name: z.string().optional(),
      }),
    )
    .mutation(async ({ctx, input: {first_name, last_name}}) => {
      const subscriber = await getSubscriberFromCookie(ctx.req)
      if (!subscriber) return missingSubscriber
      return updateSubscriber({
        id: subscriber.id,
        first_name,
        fields: {...(last_name && {last_name})},
      })
    }),
  completeLesson: publicProcedure
    .input(z.object({moduleSlug: z.string(), lessonSlug: z.string()}))
    .mutation(async ({ctx, input}) => {
      const subscriber = await getSubscriberFromCookie(ctx.req)
      if (!subscriber) return missingSubscriber
      return markLessonComplete({subscriber, ...input})
    }),
  answerSurveyMultiple: publicProcedure
    .input(
      z.object({
        answers: z.record(z.string(), z.any()),
        email: z.string().optional(),
        surveyId: z.string().optional(),
      }),
    )
    .mutation(async ({ctx, input}) => {
      const fields: Record<string, string> = {
        last_surveyed_on: formatDate(new Date()),
        ...(input.surveyId && {
          [`completed_${input.surveyId}_survey_on`]: formatDate(new Date()),
        }),
      }
      for (const [question, answer] of Object.entries(input.answers)) {
        fields[question] = isArray(answer) ? answer.join(', ') : answer
      }
      const subscriber = await getSubscriberFromCookie(ctx.req)
      if (subscriber) return setConvertkitSubscriberFields(subscriber, fields)
      if (!input.email) return missingSubscriber
      await subscribeToEndpoint(
        `/forms/${process.env.NEXT_PUBLIC_CONVERTKIT_SIGNUP_FORM}/subscribe`,
        {email: input.email, fields},
      )
      return {success: true}
    }),
  answerSurvey: publicProcedure
    .input(z.object({question: z.string(), answer: z.string()}))
    .mutation(async ({ctx, input}) => {
      const subscriber = await getSubscriberFromCookie(ctx.req)
      if (!subscriber) return missingSubscriber
      return answerSurvey({subscriber, ...input})
    }),
  completeModule: publicProcedure
    .input(moduleInput)
    .mutation(async ({ctx, input: {module}}) => {
      const subscriber = await getSubscriberFromCookie(ctx.req)
      if (!subscriber) return missingSubscriber
      await setConvertkitSubscriberFields(subscriber, {
        [`completed_${snakeCase(module.slug)}_${
          module.moduleType
        }`.toLowerCase()]: new Date().toISOString().slice(0, 10),
      })
    }),
  startModule: publicProcedure
    .input(moduleInput)
    .mutation(async ({ctx, input: {module}}) => {
      const subscriber = await getSubscriberFromCookie(ctx.req)
      if (!subscriber) return missingSubscriber
      await setConvertkitSubscriberFields(subscriber, {
        [`started_${snakeCase(module.slug)}_${
          module.moduleType
        }`.toLowerCase()]: new Date().toISOString().slice(0, 10),
      })
    }),
  addFields: publicProcedure
    .input(
      z.object({subscriber: SubscriberSchema, fields: z.record(z.string())}),
    )
    .mutation(async ({ctx, input}) => {
      const subscriber = await getSubscriberFromCookie(ctx.req)
      if (!subscriber) return {success: false}
      try {
        await setConvertkitSubscriberFields(
          {id: subscriber.id, fields: subscriber.fields},
          input.fields,
        )
        return {success: true}
      } catch {
        return {success: false}
      }
    }),
})
