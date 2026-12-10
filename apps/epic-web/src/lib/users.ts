import {convertToSerializeForNextResponse} from '@skillrecordings/commerce-server'
import {prisma} from '@skillrecordings/database'
import type {Subscriber} from '@skillrecordings/skill-lesson/schemas/subscriber'
import type {IncomingMessage, ServerResponse} from 'http'
import type {ParsedUrlQuery} from 'querystring'
import {getToken} from 'next-auth/jwt'
import type {NextApiRequestCookies} from 'next/dist/server/api-utils'

export async function loadUserForToken({
  token,
  deviceToken,
}: {
  token?: any
  deviceToken?: string
}) {
  let userId
  if (token) {
    userId = token.id
  } else if (deviceToken) {
    const deviceAccessToken = await prisma.deviceAccessToken.findFirst({
      where: {
        token: deviceToken,
      },
      select: {
        userId: true,
      },
    })
    if (deviceAccessToken?.userId) {
      userId = deviceAccessToken.userId
    }
  }

  if (userId) {
    return await prisma.user.findUnique({
      where: {
        id: userId,
      },
      include: {
        purchases: true,
      },
    })
  }
}

export async function getUserAndSubscriber({
  req,
  res,
}: {
  req: IncomingMessage & {cookies: NextApiRequestCookies}
  res?: ServerResponse
  query?: ParsedUrlQuery
}) {
  res?.setHeader('Cache-Control', 'private, no-store')
  const token = await getToken({req})
  const id = typeof token?.id === 'string' ? token.id : token?.sub
  const user = id
    ? await prisma.user.findUnique({
        where: {id},
        select: {
          id: true,
          email: true,
          emailVerified: true,
          name: true,
          image: true,
          roles: true,
          purchases: {
            select: {
              id: true,
              status: true,
              country: true,
              merchantChargeId: true,
              productId: true,
              createdAt: true,
              totalAmount: true,
              bulkCouponId: true,
              bulkCoupon: {select: {maxUses: true, usedCount: true}},
              product: {select: {id: true, name: true}},
            },
          },
        },
      })
    : null
  const subscriber: Subscriber | null = null
  return {user: convertToSerializeForNextResponse(user), subscriber}
}
