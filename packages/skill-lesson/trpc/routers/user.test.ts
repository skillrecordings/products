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
  const accounts = ['github', 'discord'].map((provider) => ({
    provider,
    access_token: `fixture-${provider}-access`,
    refresh_token: `fixture-${provider}-refresh`,
    id_token: `fixture-${provider}-id`,
    oauth_token: `fixture-${provider}-token`,
    oauth_token_secret: `fixture-${provider}-secret`,
  }))
  const row = {
    ...profile,
    emailVerified: new Date(0),
    createdAt: new Date(0),
    updatedAt: new Date(0),
    accounts,
  }
  const findUnique = jest.fn(
    ({
      select,
    }: {
      select?: Record<string, boolean | {select?: {provider: boolean}}>
    }) =>
      select
        ? Object.fromEntries(
            Object.entries(row).flatMap<[string, unknown]>(([key, value]) => {
              const selection = select[key]
              if (selection === true) return [[key, value]]
              if (
                key === 'accounts' &&
                selection &&
                selection.select?.provider
              ) {
                return [[key, accounts.map(({provider}) => ({provider}))]]
              }
              return []
            }),
          )
        : row,
  )
  const caller = userRouter.createCaller({
    prisma: {user: {findUnique}},
  } as unknown as TrpcContext)

  await expect(caller.currentUser()).resolves.toEqual({
    ...profile,
    accounts: [{provider: 'github'}, {provider: 'discord'}],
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

test('updateName returns only the name used by profile and certificate callers', async () => {
  jest.mocked(getToken).mockResolvedValue({id: 'test-user'})
  const update = jest.fn(
    ({data, select}: {data: {name: string}; select?: {name: boolean}}) =>
      select?.name ? {name: data.name} : {...data, emailVerified: new Date(0)},
  )
  const caller = userRouter.createCaller({
    prisma: {user: {update}},
  } as unknown as TrpcContext)
  await expect(caller.updateName({name: 'Fixture Learner'})).resolves.toEqual({
    name: 'Fixture Learner',
  })
  expect(update).toHaveBeenCalledWith({
    where: {id: 'test-user'},
    data: {name: 'Fixture Learner'},
    select: {name: true},
  })
})
