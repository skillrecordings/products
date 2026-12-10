import {getUserAndSubscriber} from '@/lib/users'
import {signSubscriberCookie} from '@skillrecordings/convertkit-sdk'
import {prisma} from '@skillrecordings/database'
import {getToken} from 'next-auth/jwt'

jest.mock(
  '@skillrecordings/database',
  () => ({prisma: {user: {findUnique: jest.fn()}}}),
  {virtual: true},
)
jest.mock(
  '@skillrecordings/commerce-server',
  () => ({convertToSerializeForNextResponse: (value) => value}),
  {virtual: true},
)
jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))

const req = {
  cookies: {
    ck_subscriber_id: '13',
    ck_subscriber: JSON.stringify({
      id: 13,
      email_address: 'other@example.test',
    }),
  },
}

const cookieVariants = [
  ['legacy', req],
  [
    'signed',
    {
      cookies: {
        ...req.cookies,
        ck_subscriber: signSubscriberCookie('synthetic-test-secret'),
      },
    },
  ],
]

const previousSecret = process.env.NEXTAUTH_SECRET
beforeEach(() => {
  jest.clearAllMocks()
  process.env.NEXTAUTH_SECRET = 'synthetic-test-secret'
})
afterEach(() => {
  if (previousSecret === undefined) delete process.env.NEXTAUTH_SECRET
  else process.env.NEXTAUTH_SECRET = previousSecret
})

it.each(cookieVariants)(
  'cannot select a purchase owner with a %s subscriber cookie or query',
  async (_kind, req) => {
    getToken.mockResolvedValueOnce(null)
    await expect(
      getUserAndSubscriber({req, query: {ck_subscriber_id: '13'}}),
    ).resolves.toEqual({user: null, subscriber: null})
    expect(prisma.user.findUnique).not.toHaveBeenCalled()
  },
)

it.each(cookieVariants)(
  'loads purchases for the session owner with a %s subscriber cookie',
  async (_kind, req) => {
    const user = {id: 'session-user', purchases: [{id: 'session-purchase'}]}
    getToken.mockResolvedValueOnce({sub: user.id})
    prisma.user.findUnique.mockResolvedValueOnce(user)
    await expect(getUserAndSubscriber({req})).resolves.toEqual({
      user,
      subscriber: null,
    })
    expect(prisma.user.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({where: {id: user.id}}),
    )
  },
)
