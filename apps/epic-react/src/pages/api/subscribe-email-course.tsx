import type {NextApiRequest, NextApiResponse} from 'next'
import {serialize} from 'cookie'
import {createSubscriberCookie} from '@skillrecordings/convertkit-sdk'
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
  if (req.method !== 'POST') {
    res.setHeader('Allow', ['POST'])
    return res.status(405).end(`Method ${req.method} Not Allowed`)
  }
  const verified = await verifyPublicSubscribe(
    req.body?.email_address,
    req.headers,
    {
      site: 'epic-react-v1',
      route: '/api/subscribe-email-course',
      quota: {clientIp: getSubscribeClientIp(req)},
    },
  )
  if (!verified.ok) {
    const {status, body, headers} = verified.response
    headers.forEach(({key, value}) => res.setHeader(key, value))
    return res.status(status).json(body)
  }
  const {first_name, email_address} = req.body
  try {
    const subscription = await ckAxios
      .post(`/forms/${ckFormId}/subscribe`, {
        api_key: process.env.NEXT_PUBLIC_CONVERTKIT_TOKEN,
        email: email_address,
        first_name,
      })
      .then(({data}) => data.subscription)

    const id = subscription?.subscriber?.id
    if (!Number.isSafeInteger(id) || id <= 0) {
      verified.record('kit_error')
      return res.status(502).json({message: 'Could not subscribe'})
    }
    const cookie = createSubscriberCookie()
    if (cookie) {
      res.setHeader(
        'Set-Cookie',
        serialize(cookie.name, cookie.value, cookie.options),
      )
    }
  } catch (error: any) {
    verified.record('kit_error')
    return res.status(500).json({
      message:
        verified.mode === 'observe'
          ? error.message
          : 'Signup is temporarily unavailable. Try again.',
    })
  }
  verified.record('kit_2xx')
  return res.status(200).json({message: 'subscribed to newsletter'})
}
