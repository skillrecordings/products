import {IncomingMessage, ServerResponse} from 'node:http'
import {Socket} from 'node:net'
import {getLoginPageProps} from './login-page-props'

const mockHandle = jest.fn()
jest.mock('next-auth', () => ({
  __esModule: true,
  default: () => mockHandle,
}))

test.each(['non-200', 'throw'])(
  'keeps the page renderable on CSRF %s',
  async (failure) => {
    mockHandle.mockImplementationOnce((_req, capture) => {
      capture.setHeader('Set-Cookie', ['csrf=discard-me'])
      capture.send({csrfToken: 'discard-me'})
      if (failure === 'throw') {
        capture.status(200)
        throw new Error('injected handler failure')
      }
      capture.status(401)
    })
    const req = Object.assign(new IncomingMessage(new Socket()), {cookies: {}})
    const res = new ServerResponse(req)
    res.setHeader('Set-Cookie', 'keep=1; Path=/')

    const props = await getLoginPageProps(
      {req, res, query: {}, resolvedUrl: '/login'},
      {providers: []},
    )

    expect(props).toEqual({providers: {}, csrfToken: null})
    expect(res.getHeader('Set-Cookie')).toBe('keep=1; Path=/')
    expect(res.getHeader('Cache-Control')).toBe('private, no-store')
    expect(res.writableEnded).toBe(false)
  },
)
