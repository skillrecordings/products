import {z} from 'zod'
import type {OutgoingResponse} from '../index'
import {SkillRecordingsHandlerParams} from '../types'
import {createVerificationUrl} from '../../server'
import {hasSkillSecret} from './skill-secret'

export async function createMagicLink({
  params,
}: {
  params: SkillRecordingsHandlerParams
}): Promise<OutgoingResponse> {
  try {
    const {req} = params
    if (!hasSkillSecret(req.headers['x-skill-secret'])) {
      return {status: 401, body: {error: 'Unauthorized'}}
    }

    const {email, expiresIn} = z
      .object({email: z.string(), expiresIn: z.coerce.number().optional()})
      .parse(req.query)

    const {nextAuthOptions} = params.options

    let expiresAt: Date | undefined = undefined

    if (expiresIn) {
      const durationInMilliseconds = expiresIn * 1000
      expiresAt = new Date(Date.now() + durationInMilliseconds)
    }

    const verificationDetails = await createVerificationUrl({
      email,
      nextAuthOptions,
      expiresAt,
    })

    if (!verificationDetails) {
      return {
        status: 200,
        body: {message: 'Unable to create the verification URL'},
      }
    }

    return {
      status: 200,
      body: {
        url: verificationDetails.url,
      },
    }
  } catch (error: any) {
    return {
      status: 500,
      body: {error: true, message: error.message},
    }
  }
}
