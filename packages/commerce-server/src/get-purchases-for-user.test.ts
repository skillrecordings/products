import {
  createMockContext,
  getSdk,
  type Context,
} from '@skillrecordings/database'

it('returns no purchases and makes no Prisma query when the owner is undefined', async () => {
  const mockContext = createMockContext()
  const {getPurchasesForUser} = getSdk({ctx: mockContext as unknown as Context})

  await expect(getPurchasesForUser(undefined)).resolves.toEqual([])
  expect(mockContext.prisma.purchase.findMany).not.toHaveBeenCalled()
})

it('queries purchases using the supplied owner when present', async () => {
  const mockContext = createMockContext()
  const {getPurchasesForUser} = getSdk({ctx: mockContext as unknown as Context})
  const userId = 'synthetic-owner'
  mockContext.prisma.purchase.findMany.mockResolvedValue([])

  await expect(getPurchasesForUser(userId)).resolves.toEqual([])
  expect(mockContext.prisma.purchase.findMany).toHaveBeenCalledTimes(1)
  expect(mockContext.prisma.purchase.findMany).toHaveBeenCalledWith(
    expect.objectContaining({where: expect.objectContaining({userId})}),
  )
})
