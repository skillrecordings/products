jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('@skillrecordings/database', () => ({
  prisma: {user: {findUnique: jest.fn()}},
}))
jest.mock('@skillrecordings/convertkit-sdk', () => ({
  getSubscriberByEmail: jest.fn(),
}))

const {getToken} = require('next-auth/jwt')
const {prisma} = require('@skillrecordings/database')
const {getSubscriberByEmail} = require('@skillrecordings/convertkit-sdk')
const {getSessionSubscriber} = require('./get-session-subscriber')

const req = {
  cookies: {
    ck_subscriber_id: '99',
    ck_subscriber: JSON.stringify({
      id: 99,
      email_address: 'other@example.test',
    }),
  },
  query: {ck_subscriber_id: '99', learner: 'other-user'},
  body: {subscriber: {id: 99, email_address: 'other@example.test'}},
}

it('uses only the session email, rejects mismatched Kit records and ignores client identity hints', async () => {
  getToken.mockResolvedValueOnce(null)
  await expect(getSessionSubscriber(req)).resolves.toBeNull()
  expect(prisma.user.findUnique).not.toHaveBeenCalled()
  expect(getSubscriberByEmail).not.toHaveBeenCalled()

  const sessionEmail = 'owner@example.test'
  const subscriber = {
    id: 12,
    email_address: sessionEmail,
    fields: {source: 'session'},
  }
  getToken.mockResolvedValue({sub: 'session-user'})
  prisma.user.findUnique.mockResolvedValue({email: sessionEmail})
  getSubscriberByEmail
    .mockResolvedValueOnce({...subscriber, email_address: 'other@example.test'})
    .mockResolvedValueOnce(subscriber)

  await expect(getSessionSubscriber(req)).resolves.toBeNull()
  await expect(getSessionSubscriber(req)).resolves.toEqual(subscriber)
  expect(getToken).toHaveBeenLastCalledWith({req})
  expect(prisma.user.findUnique.mock.calls).toEqual(
    Array(2).fill([{where: {id: 'session-user'}, select: {email: true}}]),
  )
  expect(getSubscriberByEmail.mock.calls).toEqual([
    [sessionEmail],
    [sessionEmail],
  ])
})
