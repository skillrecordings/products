import type {NextApiRequest, NextApiResponse} from 'next'
import {NextResponse} from 'next/server'
import axios from 'axios'
import {
  getSubscribeClientIp,
  verifyPublicSubscribe,
} from '@skillrecordings/skill-api'

const ckFormId = process.env.NEXT_PUBLIC_CONVERTKIT_REACT_SIGNUP_FORM
const ckAxios = axios.create({
  baseURL: process.env.NEXT_PUBLIC_CONVERTKIT_BASE_URL,
})
type ResponseData = {
  message: string
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<ResponseData>,
) {
  if (req.method === 'POST') {
    const verified = await verifyPublicSubscribe(
      req.body?.email_address,
      req.headers,
      {clientIp: getSubscribeClientIp(req)},
    )
    if (!verified.ok) {
      const {status, body, headers} = verified.response
      headers.forEach(({key, value}) => res.setHeader(key, value))
      return res.status(status).json(body)
    }
    const {first_name} = req.body
    let response = NextResponse.next()

    try {
      const subscription = await ckAxios
        .post(`/forms/${ckFormId}/subscribe`, {
          api_key: process.env.NEXT_PUBLIC_CONVERTKIT_TOKEN,
          email: verified.email,
          first_name,
        })
        .then(({data}) => data.subscription)

      const hour = 3600000
      const oneYear = 365 * 24 * hour
      response.cookies.set('ck_subscriber_id', subscription.subscriber.id, {
        secure: process.env.NODE_ENV === 'production',
        httpOnly: true,
        maxAge: oneYear,
      })
      res.status(200).json({message: `subscribed to newsletter`})
    } catch {
      console.warn('subscribe_delivery_failed', {reason: 'kit_error'})
      res
        .status(502)
        .json({message: 'Signup is temporarily unavailable. Try again.'})
    }
  } else {
    res.setHeader('Allow', ['POST'])
    res.status(405).end(`Method ${req.method} Not Allowed`)
  }
}
