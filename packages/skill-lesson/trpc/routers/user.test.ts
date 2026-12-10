import {getToken} from 'next-auth/jwt'
import type {TrpcContext} from '../trpc-context'
import {userRouter} from './user'

jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))

test('currentUser returns profile fields and provider names only', async () => {
  jest.mocked(getToken).mockResolvedValue({id: 'test-user'})
  const profile = {
    id: 'test-user',
    name: 'Test Learner',
    email: 'learner@example.test',
    image: null,
  }
  const account = {
    provider: 'github',
    access_token: 'fixture-access',
    refresh_token: 'fixture-refresh',
    id_token: 'fixture-id',
  }
  const findUnique = jest.fn(
    ({select}: {select?: {accounts: {select?: {provider: boolean}}}}) => ({
      ...profile,
      accounts: [
        select?.accounts.select?.provider
          ? {provider: account.provider}
          : account,
      ],
    }),
  )
  const caller = userRouter.createCaller({
    prisma: {user: {findUnique}},
  } as unknown as TrpcContext)

  await expect(caller.currentUser()).resolves.toEqual({
    ...profile,
    accounts: [{provider: 'github'}],
  })
  expect(findUnique).toHaveBeenCalledWith({
    where: {id: profile.id},
    select: {
      id: true,
      name: true,
      email: true,
      image: true,
      accounts: {select: {provider: true}},
    },
  })
})
