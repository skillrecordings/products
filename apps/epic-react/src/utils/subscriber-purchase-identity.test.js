import {getUserAndSubscriber} from '@/lib/users'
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

it('cannot select a purchase owner with a subscriber cookie or query', async () => {
  getToken.mockResolvedValueOnce(null)
  await expect(
    getUserAndSubscriber({req, query: {ck_subscriber_id: '13'}}),
  ).resolves.toEqual({user: null, subscriber: null})
  expect(prisma.user.findUnique).not.toHaveBeenCalled()
})

it('loads purchases for the session owner regardless of subscriber state', async () => {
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
})
