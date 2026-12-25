/** @jest-environment node */
import {createHash} from 'crypto'
import http from 'http'
import type {AddressInfo} from 'net'
import {inspect} from 'util'

jest.mock('@amplitude/analytics-node', () => ({
  init: jest.fn(),
  track: jest.fn(),
  identify: jest.fn(),
  Identify: jest.fn(),
}))

// A plain client: the real file also loads the database and every other job.
jest.mock('@/inngest/inngest.server', () => {
  const {Inngest} = jest.requireActual('inngest')
  return {inngest: new Inngest({id: 'made-up'})}
})
// The job only takes the event's name from this package.
jest.mock('@skillrecordings/skill-lesson', () => ({
  USER_CREATED_EVENT: 'user/created',
}))

const id = (step: string) => createHash('sha1').update(step).digest('hex')
const LOOKUP = 'check if ConvertKit subscriber exists'

let server: http.Server
let kit: (res: http.ServerResponse) => void
let run: () => Promise<Response>

beforeAll(async () => {
  server = http.createServer((_, res) => kit(res))
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const {port} = server.address() as AddressInfo
  process.env.CONVERTKIT_BASE_URL = `http://127.0.0.1:${port}`
  process.env.CONVERTKIT_API_SECRET = 'made-up-secret'
  process.env.INNGEST_DEV = '1'

  const {serve} = await import('inngest/edge')
  const {inngest} = await import('@/inngest/inngest.server')
  const {userCreated} = await import('./user-created')
  const handler = serve({client: inngest, functions: [userCreated]})
  const event = {
    name: 'user/created',
    data: {},
    user: {email: 'person@example.test'},
  }
  // What Inngest sends to run the job, with the first step already done.
  run = () =>
    handler(
      new Request(
        `http://localhost/api/inngest?fnId=${userCreated.id(
          inngest.id,
        )}&stepId=step`,
        {
          method: 'POST',
          headers: {host: 'localhost', 'content-type': 'application/json'},
          body: JSON.stringify({
            version: 1,
            event,
            events: [event],
            steps: {[id('track user created')]: {type: 'data', data: null}},
            ctx: {
              run_id: 'run',
              attempt: 0,
              disable_immediate_execution: false,
              use_api: false,
              stack: {stack: [id('track user created')], current: 1},
            },
          }),
        },
      ),
    ) as Promise<Response>
})

afterAll(() => new Promise((done) => server.close(done)))

it('fails and asks for a retry when Kit is down, without the address', async () => {
  kit = (res) => res.destroy()
  const log = jest.spyOn(console, 'error').mockImplementation(() => {})
  const response = await run()
  const sent = await response.text()
  expect(sent).toContain(LOOKUP)
  expect(sent).toContain('Kit request failed: ECONNRESET')
  // Inngest prints a failed step as well as sending it.
  const printed = inspect(log.mock.calls, {depth: 9})
  log.mockRestore()
  expect(printed).toContain('Kit request failed')
  expect(sent + printed).not.toMatch(/made-up-secret|person|api_secret/)
  expect(response.headers.get('x-inngest-no-retry')).not.toBe('true')
  expect(JSON.parse(sent)[0].op).toBe('StepError')
})

it('goes on when Kit knows the person', async () => {
  kit = (res) => res.end(JSON.stringify({subscribers: [{id: 42}]}))
  const [step] = await (await run()).json()
  expect(step).toMatchObject({op: 'StepRun', displayName: LOOKUP})
  expect(JSON.stringify(step.data)).toContain('42')
})
