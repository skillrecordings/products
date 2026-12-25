/** @jest-environment node */
import {getSdk} from '@skillrecordings/database'
import {getToken} from 'next-auth/jwt'
import printables from '../pages/api/printables'

jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('@skillrecordings/database', () => ({getSdk: jest.fn()}), {
  virtual: true,
})

const PRO = 'test-pro'
const FILE = 'https://files.example.test/printables.zip?Signature=made-up'
const LOGIN = '/login?callbackUrl=/api/printables'

const before = {...process.env}
const getPurchasesForUser = jest.fn()

beforeEach(() => {
  jest.spyOn(console, 'error').mockImplementation(() => {})
  getSdk.mockReturnValue({getPurchasesForUser})
  Object.assign(process.env, {
    NEXT_PUBLIC_DEFAULT_PRODUCT_ID: PRO,
    NEXT_PUBLIC_SUPPORT_EMAIL: 'help@example.test',
    PRINTABLES_DOWNLOAD_URL: FILE,
  })
})
afterEach(() => {
  process.env = {...before}
  jest.resetAllMocks()
  jest.restoreAllMocks()
})

async function download(purchases, atSignIn = purchases) {
  getToken.mockResolvedValue(
    purchases && {sub: 'test-buyer', purchases: atSignIn},
  )
  getPurchasesForUser.mockResolvedValue(purchases)
  const answer = {headers: {}}
  const res = {
    setHeader: (name, value) => (answer.headers[name] = value),
    redirect: (status, to) => Object.assign(answer, {status, to}),
    status: (status) => Object.assign(answer, {status}) && res,
    send: (body) => Object.assign(answer, {body}),
  }
  await printables({headers: {}, cookies: {}}, res)
  expect(answer.headers['Cache-Control']).toBe('private, no-store')
  return answer
}
const purchase = (fields) => ({productId: PRO, status: 'Valid', ...fields})

test.each(['Valid', 'Restricted'])(
  'a %s purchase gets the file',
  async (status) => {
    const answer = await download([purchase({status})])
    expect(answer).toMatchObject({status: 302, to: FILE})
    expect(getPurchasesForUser).toHaveBeenCalledWith('test-buyer')
  },
)

test('someone signed out logs in and comes back', async () => {
  const answer = await download(null)
  expect(answer).toMatchObject({status: 302, to: LOGIN})
  expect(getPurchasesForUser).not.toHaveBeenCalled()
})

test.each([
  ['no purchase', []],
  ['another product', [purchase({productId: 'test-basic'})]],
  ['a refund', [purchase({status: 'Refunded'})]],
  [
    'only seats for a team',
    [purchase({bulkCoupon: {maxUses: 5, usedCount: 0}})],
  ],
])('%s gets a 403 page, not the file', async (_, purchases) => {
  const answer = await download(purchases)
  expect(answer.status).toBe(403)
  expect(answer.to).toBeUndefined()
  expect(answer.body).toContain('mailto:help@example.test')
  expect(answer.body).not.toContain(FILE)
})

test('a refund counts from the moment it is made, not the next sign-in', async () => {
  const answer = await download([purchase({status: 'Refunded'})], [purchase()])
  expect(answer.status).toBe(403)
})

test.each([undefined, '', '  ', 'not-an-address'])(
  'a buyer gets a page with the support address when the link is %p',
  async (url) => {
    delete process.env.PRINTABLES_DOWNLOAD_URL
    if (url !== undefined) process.env.PRINTABLES_DOWNLOAD_URL = url
    const answer = await download([purchase()])
    expect(answer.status).toBe(503)
    expect(answer.to).toBeUndefined()
    expect(answer.body).toContain('mailto:help@example.test')
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('PRINTABLES_DOWNLOAD_URL'),
    )
  },
)
