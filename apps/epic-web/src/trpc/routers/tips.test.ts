/** @jest-environment node */
import {getAllTips} from '../../lib/tips.server'
import {tipsRouter} from './tips'

jest.mock('@skillrecordings/skill-lesson', () => ({
  // the real check for staff
  ...jest.requireActual('@skillrecordings/skill-lesson/trpc/trpc.server'),
  getCurrentAbility: jest.fn(),
  UserSchema: {},
}))
jest.mock('@skillrecordings/skill-lesson/utils/sanity-server', () => ({}))
jest.mock('@sindresorhus/slugify', () => (text: string) => text)
jest.mock('nanoid', () => ({customAlphabet: () => () => 'id'}))
jest.mock('uuid', () => ({v4: () => 'id'}))
jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('../../lib/tips.server', () => ({
  TipSchema: {parse: (tip: unknown) => tip},
  getAllTips: jest.fn(),
  getTip: async (_slug: string, onlyPublished = true) =>
    onlyPublished ? null : {slug: 'new', state: 'draft'},
}))

beforeEach(() => {
  const tips: any = [{slug: 'new', state: 'draft'}]
  jest.mocked(getAllTips).mockResolvedValue(tips)
})

const callerFor = (role?: string) =>
  tipsRouter.createCaller({session: role ? {user: {role}} : null} as any)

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

test('staff see which tips are not listed', async () => {
  jest.mocked(getAllTips).mockResolvedValue([
    {slug: 'public', state: 'published', visibility: 'public'},
    {slug: 'old', state: 'published'},
    {slug: 'unlisted', state: 'published', visibility: 'unlisted'},
    {slug: 'private', state: 'published', visibility: 'private'},
    {slug: 'draft', state: 'draft', visibility: 'unlisted'},
  ] as any)
  const groups = await callerFor('ADMIN').all()
  expect(
    Object.fromEntries(
      groups.map(({state, tips}) => [state, tips.map(({slug}) => slug)]),
    ),
  ).toEqual({
    published: ['public', 'old'],
    unlisted: ['unlisted'],
    private: ['private'],
    draft: ['draft'],
  })
})
