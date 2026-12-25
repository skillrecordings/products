/** @jest-environment node */
const mockCouponForPurchases = jest.fn()
const mockPropsForCommerce = jest.fn()

jest.mock('@skillrecordings/commerce-server', () => ({
  ...jest.requireActual('@skillrecordings/commerce-server'),
  propsForCommerce: (options) => mockPropsForCommerce(options),
}))
jest.mock('@skillrecordings/database', () => ({
  getSdk: () => ({
    getDefaultCoupon: async () => undefined,
    getPurchasesForUser: async () => [],
    getProduct: async () => null,
  }),
  prisma: {},
}))
jest.mock('next-auth/jwt', () => ({getToken: async () => null}))
jest.mock('@/lib/purchases', () => ({
  couponForPurchases: (...args) => mockCouponForPurchases(...args),
  eRv1PurchasedOnDate: () => undefined,
}))
jest.mock('@/lib/pricing', () => ({isPricingActive: async () => true}))
jest.mock('@/lib/users', () => ({getUserAndSubscriber: async () => ({})}))
jest.mock('@/lib/products', () => ({
  getAllActiveProducts: async () => [{productId: 'course'}],
  getProductBySlug: async () => ({productId: 'course'}),
  getPricing: async () => ({products: []}),
}))
jest.mock('@/lib/bonuses', () => ({
  getAllBonuses: async () => [],
  getBonusesForProduct: async () => [],
}))
jest.mock('@/lib/available-bonuses', () => ({
  getAvailableBonuses: async () => [],
}))
jest.mock('@/utils/sanity-client', () => ({}))
jest.mock('@skillrecordings/skill-lesson/utils/sanity-client', () => ({
  sanityClient: {fetch: async () => []},
}))
jest.mock('@/lib/workshops', () => ({getAllWorkshops: async () => []}))
jest.mock('@/lib/legacy-modules', () => ({
  getLegacyModulesForProduct: async () => [],
}))
jest.mock('../utils/read-directory-content', () => ({
  readDirectoryContents: async () => [],
}))
jest.mock('@/certificate/course-certificate.server', () => ({
  canEarnCourseCertificate: async () => false,
}))
// Only the data functions matter here, so leave out what draws the page.
for (const file of [
  '@/certificate/certificate-form',
  '@/certificate/course-certificate',
  '@/certificate/course-certificate-dialog',
  '@/components/app/footer',
  '@/components/app/layout',
  '@/components/landing-copy-v2.mdx',
  '@/components/landing/companies',
  '@/components/landing/modules-list',
  '@/components/landing/projects',
  '@/components/landing/testimonials',
  '@/components/megabundle',
  '@/components/powered-by-stripe',
  '@/components/pricing-section',
  '@/components/spinner',
  '@/components/welcome-banner',
  '@/pages/faq',
  '@/templates/product-template',
  '@/templates/purchased-product-template',
  '@/trpc/routers/cta',
  '@/trpc/trpc.client',
  '@skillrecordings/skill-lesson/path-to-purchase/pricing',
  '@skillrecordings/skill-lesson/video/module-progress',
  '../../public/assets/five-stars@2x.png',
  '../../public/kent-c-dodds.png',
  'react-wrap-balancer',
]) {
  jest.mock(file, () => ({hasMegabundleExpired: () => true}))
}

const pages = [
  ['home', () => import('../pages/index')],
  ['buy', () => import('../pages/buy')],
  ['learn', () => import('../pages/learn')],
  ['products', () => import('../pages/products/index')],
  ['product', () => import('../pages/products/[slug]')],
]

beforeEach(() => {
  mockCouponForPurchases.mockReset().mockResolvedValue(undefined)
  mockPropsForCommerce.mockReset().mockResolvedValue({props: {}})
})

test.each(pages)(
  'the %s page uses the first of two coupons',
  async (_name, load) => {
    const {getServerSideProps} = await load()
    const context = {req: {}, res: {}, params: {slug: 'course'}}
    await getServerSideProps({...context, query: {coupon: ['a', 'b']}})
    await getServerSideProps({...context, query: {code: ['c', 'd']}})
    expect(mockCouponForPurchases.mock.calls).toEqual([
      [undefined, 'a'],
      [undefined, 'c'],
    ])
    const coupons = mockPropsForCommerce.mock.calls.map(
      ([{query}]) => query.coupon,
    )
    expect(coupons).toEqual(['a', undefined])
  },
)
