import {inspect} from 'util'

const get = jest.fn()
jest.mock('@skillrecordings/axios', () => ({convertkitAxios: {get}}))
jest.mock('@skillrecordings/config', () => ({
  CK_SUBSCRIBER_KEY: 'ck_subscriber_id',
  CONVERTKIT_API_SECRET: 'made-up-secret',
  CONVERTKIT_TOKEN: 'made-up-key',
}))

import fetchSubscriber from './fetch-convertkit-subscriber'

const failed = (url: string) =>
  Object.assign(new Error('Request failed with status code 500'), {
    name: 'AxiosError',
    code: 'ERR_BAD_RESPONSE',
    config: {url},
    response: {status: 500, config: {url}},
  })
const subscriber = {data: {subscriber: {id: '42'}}}

it.each([
  [
    'subscriber',
    () =>
      get.mockImplementationOnce(async (url) => {
        throw failed(url)
      }),
  ],
  [
    'tags',
    () =>
      get
        .mockResolvedValueOnce(subscriber)
        .mockImplementationOnce(async (url) => {
          throw failed(url)
        }),
  ],
])('a failed %s read throws without the address', async (_, setUp) => {
  setUp()
  const error: any = await fetchSubscriber('ck_subscriber_id=42').catch(
    (e) => e,
  )
  expect(error).toBeInstanceOf(Error)
  expect(error).toMatchObject({
    name: 'AxiosError',
    code: 'ERR_BAD_RESPONSE',
    status: 500,
    message: 'Request failed with status code 500',
  })
  expect(inspect(error, {depth: 9, showHidden: true})).not.toMatch(/made-up/)
})

it('still loads a subscriber and their tags', async () => {
  get
    .mockResolvedValueOnce(subscriber)
    .mockResolvedValueOnce({data: {tags: [{id: 1}]}})
  const [found] = await fetchSubscriber('ck_subscriber_id=42')
  expect(found).toEqual({id: '42', tags: [{id: 1}]})
})
