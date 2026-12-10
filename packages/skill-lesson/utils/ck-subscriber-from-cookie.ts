import type {NextApiRequest} from 'next'
import {getToken} from 'next-auth/jwt'
import {prisma} from '@skillrecordings/database'
import {getSubscriberByEmail} from '@skillrecordings/convertkit-sdk'
import {SubscriberSchema} from '../schemas/subscriber'

// Kept at the existing import path; the subscriber cookie is not an identity.
export async function getSubscriberFromCookie(req: NextApiRequest) {
  const token = await getToken({req})
  if (!token?.sub) return null
  try {
    const user = await prisma.user.findUnique({
      where: {id: token.sub},
      select: {email: true},
    })
    if (!user) return null
    const parsed = SubscriberSchema.safeParse(
      await getSubscriberByEmail(user.email),
    )
    if (
      !parsed.success ||
      parsed.data.email_address?.toLowerCase() !== user.email.toLowerCase()
    )
      return null
    return parsed.data
  } catch {
    return null
  }
}
