import {getSubscriberByEmail} from '@skillrecordings/convertkit-sdk'
import {prisma} from '@skillrecordings/database'
import {z} from 'zod'
import type {SkillRecordingsHandlerParams} from '../../types'

export async function getSessionSubscriber(
  token: SkillRecordingsHandlerParams['token'],
) {
  const id = token && 'sub' in token ? token.sub : undefined
  if (!id) return
  const user = await prisma.user.findUnique({
    where: {id},
    select: {email: true},
  })
  if (!user) return
  const subscriber = z
    .object({
      id: z.number().int().positive(),
      email_address: z.string().email(),
      first_name: z.string().nullish(),
      fields: z.record(z.string().nullable()).default({}),
    })
    .safeParse(await getSubscriberByEmail<unknown>(user.email))
  if (!subscriber.success) return
  if (subscriber.data.email_address.toLowerCase() !== user.email.toLowerCase())
    return
  return subscriber.data
}
