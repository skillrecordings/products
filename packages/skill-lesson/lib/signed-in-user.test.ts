import path from 'path'
import {getToken} from 'next-auth/jwt'
import {prisma} from '@skillrecordings/database'
import {findSessionRoles, readsSessionRole} from '../testing/find-session-roles'
import {getCurrentAbility} from '../utils/ability'
import {getSignedInUser} from './signed-in-user'

jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('@skillrecordings/database', () => ({
  prisma: {user: {findUnique: jest.fn()}},
}))

const readUser = prisma.user.findUnique as jest.Mock
const purchases = [{productId: 'product', status: 'Valid'}]
const cookie = (fields = {}) => ({id: 'user', name: null, purchases, ...fields})

const signIn = (token: unknown) => {
  jest.mocked(getToken).mockResolvedValue(token as any)
  return {} as any
}
const canCreate = (user: any) =>
  getCurrentAbility({user}).can('create', 'Content')

let logged: jest.SpyInstance
beforeEach(() => {
  jest.mocked(getToken).mockReset()
  readUser.mockReset()
  logged = jest.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  jest.useRealTimers()
  logged.mockRestore()
})

const roles = ['ADMIN', 'SUPERADMIN', 'Contributor']

it.each(roles)('%s stays staff', async (role) => {
  readUser.mockResolvedValue({roles: role})
  const user = await getSignedInUser(signIn(cookie({role})))
  expect(user).toMatchObject({id: 'user', role, purchases})
  expect(canCreate(user)).toBe(true)
  expect(readUser).toHaveBeenCalledWith({
    where: {id: 'user'},
    select: {roles: true},
  })
})

it.each(roles)(
  'goes by the database when the session says %s and it says User',
  async (role) => {
    readUser.mockResolvedValue({roles: 'User'})
    for (const fields of [{role}, {roles: role}, {role, roles: role}]) {
      const user = await getSignedInUser(signIn(cookie(fields)))
      expect(canCreate(user)).toBe(false)
      expect(user).toMatchObject({id: 'user', purchases})
    }
  },
)

it('goes by the database when both are staff roles', async () => {
  readUser.mockResolvedValue({roles: 'Contributor'})
  const user = await getSignedInUser(signIn(cookie({role: 'ADMIN'})))
  expect(user?.role).toBe('Contributor')
})

it('gives no staff role to an account that is gone or has no id', async () => {
  readUser.mockResolvedValue(null)
  const gone = await getSignedInUser(signIn(cookie({role: 'ADMIN'})))
  expect(canCreate(gone)).toBe(false)
  const unnamed = signIn(cookie({role: 'ADMIN', id: undefined}))
  expect(canCreate(await getSignedInUser(unnamed))).toBe(false)
})

it('gives none when the database fails, and keeps the purchases', async () => {
  readUser.mockRejectedValue(Object.assign(new Error('secret'), {code: 'P1'}))
  const user = await getSignedInUser(signIn(cookie({role: 'ADMIN'})))
  expect(canCreate(user)).toBe(false)
  expect(user?.purchases).toEqual(purchases)
  const other = await getSignedInUser(signIn(cookie({roles: 'ADMIN'})))
  expect(canCreate(other)).toBe(false)
  expect(logged.mock.calls).toEqual([
    ['[signedInUser] staff role not read, refused: P1'],
    ['[signedInUser] staff role not read, refused: P1'],
  ])
})

it('does not wait for a database that never answers', async () => {
  jest.useFakeTimers()
  readUser.mockReturnValue(new Promise(() => {}))
  const answer = getSignedInUser(signIn(cookie({role: 'ADMIN'})))
  for (let i = 0; i < 10; i++) await Promise.resolve()
  jest.advanceTimersByTime(2000)
  expect(canCreate(await answer)).toBe(false)
})

it('reads nothing for a buyer or a visitor', async () => {
  const buyer = await getSignedInUser(signIn(cookie({role: 'User'})))
  expect(buyer).toMatchObject({role: 'User', purchases})
  expect(await getSignedInUser(signIn(null))).toBeUndefined()
  expect(readUser).not.toHaveBeenCalled()
})

it('reads once for each request', async () => {
  readUser.mockResolvedValue({roles: 'ADMIN'})
  const req = signIn(cookie({role: 'ADMIN'}))
  await Promise.all([getSignedInUser(req), getSignedInUser(req)])
  await getSignedInUser(req)
  expect(readUser).toHaveBeenCalledTimes(1)
  await getSignedInUser(signIn(cookie({role: 'ADMIN'})))
  expect(readUser).toHaveBeenCalledTimes(2)
})

it.each([
  'const user = UserSchema.parse(token)',
  'if (!ROLES.includes(token?.role as string)) return',
  'const role = (token as any).role',
  "const role = token['role']",
  'const {role} = await getToken({req})',
  'const {id, roles} = sessionToken',
  'isStaff(token as any)',
  'getCurrentAbility({user: token as any})',
  'getCurrentAbility({\n  country,\n  user: sessionToken,\n})',
])('the search below finds %j', (source) => {
  expect(readsSessionRole(source)).toBe(true)
})

it('the rest of these packages read the role from the database', () => {
  const packages = path.resolve(__dirname, '../..')
  expect(findSessionRoles(path.join(packages, 'skill-lesson'))).toEqual([
    'lib/signed-in-user.ts',
  ])
  expect(findSessionRoles(path.join(packages, 'skill-api/src'))).toEqual([
    // writes the cookie
    'server/default-next-auth-options.ts',
  ])
})
