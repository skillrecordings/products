import {inspect} from 'util'

const post = jest.fn()
const put = jest.fn()
jest.mock('@skillrecordings/axios', () => ({convertkitAxios: {post, put}}))
jest.mock('@skillrecordings/config', () => ({
  CK_SUBSCRIBER_KEY: 'ck_subscriber_id',
  CONVERTKIT_API_SECRET: 'made-up-secret',
  CONVERTKIT_SIGNUP_FORM: '1',
  CONVERTKIT_TOKEN: 'made-up-key',
}))

import subscribe from './subscribe'

const response = () => {
  const res: any = {setHeader: jest.fn(), json: jest.fn(), end: jest.fn()}
  res.status = jest.fn(() => res)
  return res
}
const req: any = {
  method: 'POST',
  body: {email: 'person@example.test', fields: {city: 'nowhere'}},
}

let log: jest.SpyInstance
beforeEach(() => {
  log = jest.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => {
  const text = inspect(log.mock.calls, {depth: 9})
  log.mockRestore()
  expect(text).not.toMatch(/made-up|example\.test|nowhere/)
})

it('signs the person up as before, and logs only an id', async () => {
  const subscriber = {id: '42', email_address: 'person@example.test'}
  post.mockResolvedValueOnce({data: {subscription: {subscriber}}})
  const res = response()
  await subscribe(req, res)
  expect(post).toHaveBeenCalledWith(
    expect.stringMatching(/^\/forms\/.*\/subscribe$/),
    expect.objectContaining({
      email: 'person@example.test',
      fields: {city: 'nowhere'},
      api_key: 'made-up-key',
    }),
  )
  expect(put).toHaveBeenCalledWith('/subscribers/42', {
    api_secret: 'made-up-secret',
    fields: {city: 'nowhere'},
  })
  expect(res.json).toHaveBeenCalledWith(
    expect.objectContaining({email: 'person@example.test'}),
  )
  expect(log.mock.calls).toEqual([['subscribed to Kit', '42']])
})

it('logs only the name and code of an error', async () => {
  const error = Object.assign(new Error('failed'), {
    name: 'AxiosError',
    code: 'ECONNRESET',
    config: {data: '{"api_key":"made-up-key","email":"person@example.test"}'},
  })
  post.mockRejectedValueOnce(error)
  const res = response()
  await subscribe(req, res)
  expect(res.end).toHaveBeenCalledWith('failed')
  expect(log.mock.calls).toEqual([[{name: 'AxiosError', code: 'ECONNRESET'}]])
})
