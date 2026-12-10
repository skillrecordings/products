/** @jest-environment node */
import handler from '../pages/api/subscribe-email-course'
import {verifyPublicSubscribe} from '@skillrecordings/skill-api'
import axios from 'axios'

jest.mock('next/server', () => ({NextResponse: {next: jest.fn()}}))
jest.mock('@skillrecordings/skill-api', () => ({
  verifyPublicSubscribe: jest.fn(),
  getSubscribeClientIp: () => '192.0.2.1',
}))
jest.mock('axios', () => {
  const client = {post: jest.fn()}
  return {create: () => client, post: client.post}
})

beforeEach(() => jest.clearAllMocks())

test('the email course bridge stops before Kit when the shared guard refuses', async () => {
  const headers = {host: 'example.test'}
  const body = {code: 'verification-failed', message: 'Try again.'}
  verifyPublicSubscribe.mockResolvedValue({
    ok: false,
    response: {
      status: 403,
      body,
      headers: [{key: 'Cache-Control', value: 'private, no-store'}],
    },
  })
  const res = {
    setHeader: jest.fn(),
    status: jest.fn().mockReturnThis(),
    json: jest.fn(),
  }
  await handler(
    {method: 'POST', body: {email_address: 'reader@example.test'}, headers},
    res,
  )
  expect(verifyPublicSubscribe).toHaveBeenCalledWith(
    'reader@example.test',
    headers,
    {clientIp: '192.0.2.1'},
  )
  expect(res.setHeader).toHaveBeenCalledWith(
    'Cache-Control',
    'private, no-store',
  )
  expect(res.status).toHaveBeenCalledWith(403)
  expect(res.json).toHaveBeenCalledWith(body)
  expect(axios.post).not.toHaveBeenCalled()
})
