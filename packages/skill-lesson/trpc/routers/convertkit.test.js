jest.mock('@skillrecordings/convertkit-sdk', () => ({
  ...jest.requireActual('@skillrecordings/convertkit-sdk'),
  saveSubscriberFields: jest.fn(),
  setConvertkitSubscriberFields: jest.fn(),
  subscribeToEndpoint: jest.fn(),
}))
jest.mock('../../utils/get-session-subscriber', () => ({
  getSessionSubscriber: jest.fn(),
}))
jest.mock('../trpc.server', () => {
  const t = jest.requireActual('@trpc/server').initTRPC.create()
  return {router: t.router, publicProcedure: t.procedure}
})

const {
  hasSignedSubscriberCookie,
  saveSubscriberFields,
  setConvertkitSubscriberFields,
  subscribeToEndpoint,
} = require('@skillrecordings/convertkit-sdk')
const {getSessionSubscriber} = require('../../utils/get-session-subscriber')
const {convertkitRouter} = require('./convertkit')

const originalSecret = process.env.NEXTAUTH_SECRET
const originalNodeEnv = process.env.NODE_ENV
const input = {
  answers: {topics: ['types', 'tests']},
  email: 'reader@example.test',
}

function caller(cookies = {}) {
  const res = {
    getHeader: jest.fn().mockReturnValue(['another-cookie=keep']),
    setHeader: jest.fn(),
  }
  const {answerSurvey, answerSurveyMultiple, addFields} =
    convertkitRouter.createCaller({req: {cookies}, res})
  return {res, answerSurvey, survey: answerSurveyMultiple, addFields}
}

beforeEach(() => {
  jest.resetAllMocks()
  getSessionSubscriber.mockResolvedValue(null)
  process.env.NEXTAUTH_SECRET = 'synthetic-test-secret'
})

afterEach(() => {
  if (originalSecret === undefined) delete process.env.NEXTAUTH_SECRET
  else process.env.NEXTAUTH_SECRET = originalSecret
  process.env.NODE_ENV = originalNodeEnv
})

it('sets a signed marker with production flags after signed-out signup and preserves prior cookies', async () => {
  process.env.NODE_ENV = 'production'
  subscribeToEndpoint.mockResolvedValue({id: 42})
  const {survey, res} = caller({ck_subscriber_id: '999'})
  await expect(survey(input)).resolves.toEqual({success: true})
  expect(subscribeToEndpoint).toHaveBeenCalledWith(
    expect.stringMatching(/^\/forms\/.*\/subscribe$/),
    {
      email: input.email,
      fields: {topics: 'types, tests', last_surveyed_on: expect.any(String)},
    },
  )
  const [name, headers] = res.setHeader.mock.calls[0]
  expect(name).toBe('Set-Cookie')
  expect(headers).toEqual(['another-cookie=keep', expect.any(String)])
  const [value, ...flags] = headers[1].split('; ')
  expect(value).toMatch(/^ck_subscriber=v1\./)
  expect(hasSignedSubscriberCookie(value.slice('ck_subscriber='.length))).toBe(
    true,
  )
  expect(flags).toEqual(
    expect.arrayContaining(['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/']),
  )
})

it('does not mint a marker on an invalid signup response', async () => {
  const {survey, res} = caller()
  subscribeToEndpoint.mockResolvedValue({id: 0})
  await expect(survey(input)).resolves.toEqual({success: false})
  expect(res.setHeader).not.toHaveBeenCalled()
})

it('does not mint a marker on a failed signup', async () => {
  const {survey, res} = caller()
  subscribeToEndpoint.mockRejectedValue(new Error('Signup failed'))
  await expect(survey(input)).rejects.toThrow('Signup failed')
  expect(res.setHeader).not.toHaveBeenCalled()
})

it('does not issue state for legacy input or updates to an existing session subscriber', async () => {
  const {survey, res} = caller({ck_subscriber_id: '999'})
  await expect(survey({answers: input.answers})).resolves.toEqual({
    error: 'no subscriber found',
  })
  getSessionSubscriber.mockResolvedValue({id: 12})
  await survey(input)
  expect(setConvertkitSubscriberFields).toHaveBeenCalledWith(
    {id: 12},
    expect.any(Object),
  )
  expect(subscribeToEndpoint).not.toHaveBeenCalled()
  expect(res.setHeader).not.toHaveBeenCalled()
})

it.each([
  ['no subscriber input', {}],
  [
    'legacy subscriber input for a different subscriber',
    {subscriber: {id: 99, fields: {source: 'different'}}},
  ],
])(
  'addFields targets the session subscriber with %s',
  async (_name, legacy) => {
    const {addFields} = caller({ck_subscriber_id: '99'})
    const sessionSubscriber = {id: 12, fields: {source: 'session'}}
    getSessionSubscriber.mockResolvedValue(sessionSubscriber)
    const fields = {waitlist: 'yes'}
    saveSubscriberFields.mockResolvedValue(true)
    await expect(addFields({fields, ...legacy})).resolves.toEqual({
      success: true,
    })
    expect(saveSubscriberFields).toHaveBeenCalledTimes(1)
    expect(saveSubscriberFields).toHaveBeenCalledWith(sessionSubscriber, fields)
  },
)

it('addFields does not accept subscriber input as a substitute for a session', async () => {
  const {addFields} = caller()
  await expect(
    addFields({fields: {waitlist: 'yes'}, subscriber: {id: 99}}),
  ).resolves.toEqual({success: false})
  expect(saveSubscriberFields).not.toHaveBeenCalled()
})

describe('one survey answer', () => {
  const answer = {question: 'color', answer: 'blue'}

  it('is saved for the session subscriber, and says so', async () => {
    getSessionSubscriber.mockResolvedValue({id: 12, email_address: 'private'})
    saveSubscriberFields.mockResolvedValue(true)
    await expect(caller().answerSurvey(answer)).resolves.toEqual({
      success: true,
    })
    expect(saveSubscriberFields.mock.calls).toEqual([
      [{id: 12}, {color: 'blue', last_surveyed_on: expect.any(String)}],
    ])
  })

  it('says when Kit could not be reached', async () => {
    getSessionSubscriber.mockResolvedValue({id: 12})
    saveSubscriberFields.mockRejectedValue(new Error('Kit is down'))
    await expect(caller().answerSurvey(answer)).resolves.toEqual({
      success: false,
    })
  })

  it('is saved for nobody without a session', async () => {
    await expect(caller().answerSurvey(answer)).resolves.toEqual({
      error: 'no subscriber found',
    })
    expect(saveSubscriberFields).not.toHaveBeenCalled()
  })
})

it('says when Kit refuses the answer or the fields', async () => {
  getSessionSubscriber.mockResolvedValue({id: 12})
  saveSubscriberFields.mockResolvedValue(false)
  const {answerSurvey, addFields} = caller()
  await expect(
    answerSurvey({question: 'color', answer: 'blue'}),
  ).resolves.toEqual({success: false})
  await expect(addFields({fields: {waitlist: 'yes'}})).resolves.toEqual({
    success: false,
  })
})
