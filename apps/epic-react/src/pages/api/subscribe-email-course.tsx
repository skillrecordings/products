import type {NextApiRequest, NextApiResponse} from 'next'
import {serialize} from 'cookie'
import {createSubscriberCookie} from '@skillrecordings/convertkit-sdk'
import axios from 'axios'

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
        return res.status(502).json({message: 'Could not subscribe'})
      }
      const cookie = createSubscriberCookie()
      if (cookie)
        res.setHeader(
          'Set-Cookie',
          serialize(cookie.name, cookie.value, cookie.options),
        )
      res.status(200).json({message: `subscribed to newsletter`})
    } catch (e: any) {
      res.status(500).json({message: e.message})
    }
  } else {
    res.setHeader('Allow', ['POST'])
    res.status(405).end(`Method ${req.method} Not Allowed`)
  }
}
