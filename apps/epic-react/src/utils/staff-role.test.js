/** @jest-environment node */
import path from 'path'
import {findSessionRoles} from '@skillrecordings/skill-lesson/testing/find-session-roles'
import {getToken} from 'next-auth/jwt'
import {getSdk, prisma} from '@skillrecordings/database'
import {sanityWriteClient} from '@skillrecordings/skill-lesson/utils/sanity-server'
import {createAppAbility} from '@skillrecordings/skill-lesson/utils/ability'
import {getServerSideProps as admin} from '@/pages/admin'
import {abilitiesRouter} from '@/trpc/routers/abilities'
import {tipsRouter} from '@/trpc/routers/tips'

jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('@skillrecordings/database', () => ({
  getSdk: jest.fn(),
  prisma: {user: {findUnique: jest.fn()}, coupon: {create: jest.fn()}},
}))
jest.mock('@skillrecordings/skill-lesson', () => ({
  ...jest.requireActual('@skillrecordings/skill-lesson/trpc/trpc.server'),
  ...jest.requireActual('@skillrecordings/skill-lesson/utils/ability'),
}))
jest.mock('@skillrecordings/commerce-server', () => ({
  convertToSerializeForNextResponse: (value) => value,
}))
jest.mock('@/trpc/trpc.client', () => ({trpc: {}}))
jest.mock('@/components/app/layout', () => () => null)
jest.mock('@skillrecordings/skill-lesson/admin', () => ({}))
jest.mock('@skillrecordings/skill-lesson/utils/sanity-server', () => ({
  sanityWriteClient: {},
}))
jest.mock('@sindresorhus/slugify', () => (text) => text)
jest.mock('nanoid', () => ({customAlphabet: () => () => 'id'}))
jest.mock('uuid', () => ({v4: () => 'id'}))
jest.mock('@/lib/tips', () => ({TipSchema: {}}))

const res = () => {
  const res = {statusCode: 200}
  res.status = (code) => Object.assign(res, {statusCode: code})
  res.json = res.send = (body) => Object.assign(res, {body})
  res.end = () => res
  return res
}
/** Someone with this role in the session, and that one in the database. */
const signIn = (role, now) => {
  getToken.mockResolvedValue(role ? {id: 'user', name: null, role} : null)
  prisma.user.findUnique.mockImplementation(async () => {
    if (now === 'no answer') throw new Error('unavailable')
    return {roles: now}
  })
  return {headers: {}, cookies: {}}
}

beforeEach(() => {
  jest.spyOn(console, 'error').mockImplementation(() => {})
  prisma.coupon.create.mockResolvedValue({id: 'coupon'})
  getSdk.mockReturnValue({
    getProduct: async () => ({id: 'product'}),
    getLessonProgressCountsByDate: async () => [],
  })
})
afterEach(() => jest.restoreAllMocks())

/** What a save sends to Sanity. Nothing, for someone who may not. */
const save = async (req, name) => {
  const writes = []
  const stop = (what) => {
    writes.push(what)
    throw new Error('saved')
  }
  Object.assign(sanityWriteClient, {
    create: async (doc) => stop(doc),
    patch: (id) => stop(id),
  })
  const input = {
    s3Url: 'url',
    fileName: 'file',
    title: 'Tip',
    slug: 'tip',
    _id: 'tip',
  }
  const error = await tipsRouter
    .createCaller({req})
    [name](input)
    .catch((e) => e)
  expect(error.message).toBe(writes.length ? 'saved' : 'Unauthorized')
  return writes.length === 1
}

const doors = {
  'the staff links in the menu': {
    roles: ['ADMIN', 'SUPERADMIN', 'Contributor'],
    open: async (req) =>
      createAppAbility(
        await abilitiesRouter.createCaller({req}).getAbilities(),
      ).can('create', 'Content'),
  },
  'making a tip': {
    roles: ['ADMIN', 'SUPERADMIN', 'Contributor'],
    open: (req) => save(req, 'create'),
  },
  'changing a tip': {
    roles: ['ADMIN', 'SUPERADMIN', 'Contributor'],
    open: (req) => save(req, 'update'),
  },
  'the admin page': {
    roles: ['ADMIN', 'SUPERADMIN', 'Contributor'],
    open: async (req) => {
      const {props, redirect} = await admin({req})
      if (!props) expect(redirect.destination).toBe('/login')
      return Boolean(props)
    },
  },
}

describe.each(Object.keys(doors))('%s', (name) => {
  const {open, roles} = doors[name]

  test.each(roles)('is open to %s', async (role) => {
    expect(await open(signIn(role, role))).toBe(true)
  })

  test.each([
    ['a visitor', undefined, undefined],
    ['a buyer', 'User', 'User'],
    ...roles.map((role) => [
      `${role} in the session, User in the database`,
      role,
      'User',
    ]),
    ['staff when the database does not answer', 'ADMIN', 'no answer'],
  ])('is closed to %s', async (_, role, now) => {
    expect(await open(signIn(role, now))).toBe(false)
  })
})

/** `getSignedInUser` has the role. These files read the session themselves. */
test('the staff role is read from the database', () => {
  expect(findSessionRoles(path.resolve(__dirname, '..'))).toEqual([
    // passes it to a button
    'app/launch/page.tsx',
    // asks only about their team
    'pages/team/index.tsx',
  ])
})
