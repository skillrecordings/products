import {
  Purchase,
  MerchantCoupon,
  Product,
  Price,
} from '@skillrecordings/database'
import type {PortableTextBlock} from '@portabletext/types'

type MerchantCouponWithCountry = MerchantCoupon & {country?: string | undefined}

export type MinimalMerchantCoupon = Omit<
  MerchantCouponWithCountry,
  'identifier' | 'merchantAccountId'
>

type ProductWithPrices = Product & {prices?: Price[]}

export type FormattedPrice = {
  id: string
  quantity: number
  unitPrice: number
  fullPrice: number
  fixedDiscountForUpgrade: number
  calculatedPrice: number
  availableCoupons: Array<
    Omit<MerchantCouponWithCountry, 'identifier'> | undefined
  >
  appliedMerchantCoupon?: MinimalMerchantCoupon
  upgradeFromPurchaseId?: string
  upgradeFromPurchase?: Purchase
  upgradedProduct?: ProductWithPrices | null
  bulk: boolean
  usedCouponId?: string
}

export type CouponForCode = NonNullable<
  Awaited<ReturnType<typeof import('../get-coupon-for-code').getCouponForCode>>
>

export type DefaultCoupon = {percentageDiscount: number; expires: string}

export type CommerceProps = {
  couponIdFromCoupon?: string
  couponFromCode?: CouponForCode
  userId?: string
  purchases?: Purchase[]
  products: SanityProduct[]
  allowPurchase?: boolean
}

export type SanityProduct = {
  productId: string
  name: string
  title?: string
  action: string
  unitAmount?: number
  allowTeamPurchase?: boolean
  sortOrder?: number
  type?: 'self-paced' | 'live'
  active?: boolean
  description?: string
  slug?: string
  image: {
    url: string
    alt: string
  }
  state?: 'draft' | 'active' | 'unavailable' | 'archived'
  summary?: PortableTextBlock
  modules: SanityProductModule[]
  upgradableTo?: SanityProduct
  lessons?: {
    title: string
    state?: 'draft' | 'published'
    image: {
      url: string
      alt: string
    }
  }[]
  features: {
    value: string
  }[]
  instructor?: {
    name: string
    image: string
  }
}

export type SanityProductModule = {
  slug: string
  moduleType: 'workshop' | 'tutorial' | 'playlist' | 'bonus' | 'legacy-module'
  title: string
  state?: 'draft' | 'published'
  description?: string
  image: {
    url: string
    alt: string
  }
  sections?: {
    _id: string
    title: string
    slug: string
    lessons?: {
      _type?: 'lesson' | 'exercise' | 'solution' | 'interview'
      title: string
      state?: 'draft' | 'published'
      slug: string
      image: {
        url: string
        alt: string
      }
    }[]
  }[]
  lessons?: {
    _type?: 'lesson' | 'exercise' | 'solution' | 'interview'
    title: string
    state?: 'draft' | 'published'
    slug: string
    image: {
      url: string
      alt: string
    }
  }[]
}
