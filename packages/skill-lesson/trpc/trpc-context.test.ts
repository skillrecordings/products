import {getServerSession} from 'next-auth'
import {prisma} from '@skillrecordings/database'
import {getPurchasesLoader} from '../lib/fresh-purchases'
import {createContext} from './trpc-context'

jest.mock('next-auth', () => ({getServerSession: jest.fn()}))
jest.mock('@skillrecordings/database', () => ({
  prisma: {purchase: {findMany: jest.fn()}},
  PrismaClient: class {},
}))

const read = prisma.purchase.findMany as jest.Mock
const fromDatabase = [{productId: 'read again'}]

/** The purchases that the rest of a request with this session gets. */
const purchasesWith = async (session: unknown) => {
  jest.mocked(getServerSession).mockResolvedValue(session as any)
  const req = {} as any
  await createContext({req, res: {} as any, nextAuthOptions: {} as any} as any)
  return await getPurchasesLoader(req)('user')
}

beforeEach(() => read.mockReset().mockResolvedValue(fromDatabase))

it.each([
  ['some', [{productId: 'product'}]],
  ['none', []],
])('reads %s only once, for the session', async (_, purchases) => {
  expect(await purchasesWith({user: {purchases}})).toEqual(purchases)
  expect(read).not.toHaveBeenCalled()
})

it.each([
  ['nobody signed in', null],
  ['an account that is gone', {user: {}}],
])('leaves the read to who needs it, for %s', async (_, session) => {
  expect(await purchasesWith(session)).toEqual(fromDatabase)
})
