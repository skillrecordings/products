import {OutgoingResponse} from '../index'
import {SkillRecordingsHandlerParams} from '../types'
import {hasSkillSecret} from './skill-secret'
import {textParam} from './text-param'
import {prisma} from '@skillrecordings/database'

export async function claimedSeats({
  params,
}: {
  params: SkillRecordingsHandlerParams
}): Promise<OutgoingResponse> {
  try {
    const {req} = params
    if (!hasSkillSecret(req.headers['x-skill-secret'])) {
      return {
        status: 401,
        body: {
          error: 'Unauthorized',
        },
      }
    }

    const bulkCouponId = textParam(req, 'bulkCouponId')

    if (!bulkCouponId) {
      return {
        status: 400,
        body: {
          error: true,
          message: 'Missing required parameter: bulkCouponId',
        },
      }
    }

    const users = await prisma.user.findMany({
      where: {
        purchases: {
          some: {
            redeemedBulkCouponId: bulkCouponId,
          },
        },
      },
      select: {
        name: true,
        email: true,
      },
    })

    return {
      status: 200,
      body: users,
    }
  } catch (error: any) {
    return {
      status: 500,
      body: {error: true, message: error.message},
    }
  }
}
