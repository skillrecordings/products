/** @jest-environment node */
import {tipsRouter} from './tips'

jest.mock('@skillrecordings/skill-lesson', () => ({
  // the real check for staff
  ...jest.requireActual('@skillrecordings/skill-lesson/trpc/trpc.server'),
  getCurrentAbility: jest.fn(),
  UserSchema: {},
}))
jest.mock('@skillrecordings/skill-lesson/utils/sanity-server', () => ({}))
jest.mock('@sindresorhus/slugify', () => (text) => text)
jest.mock('nanoid', () => ({customAlphabet: () => () => 'id'}))
jest.mock('uuid', () => ({v4: () => 'id'}))
jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('@skillrecordings/database', () => ({}))
jest.mock('../../lib/tips', () => ({
  TipSchema: {parse: (tip) => tip},
  getAllTips: async () => [{slug: 'new', state: 'draft'}],
  getTip: async () => ({slug: 'new', state: 'draft'}),
}))

const callerFor = (role) =>
  tipsRouter.createCaller({session: role ? {user: {role}} : null})

test.each([undefined, 'user', 'User'])(
  'tips that are not out are not for role %s',
  async (role) => {
    await expect(callerFor(role).all()).rejects.toThrow('UNAUTHORIZED')
    await expect(callerFor(role).bySlug({slug: 'new'})).rejects.toThrow(
      'UNAUTHORIZED',
    )
  },
)

test.each(['ADMIN', 'SUPERADMIN', 'Contributor'])(
  '%s can list and edit them',
  async (role) => {
    expect(await callerFor(role).all()).toHaveLength(1)
    expect(await callerFor(role).bySlug({slug: 'new'})).toMatchObject({
      slug: 'new',
    })
  },
)
