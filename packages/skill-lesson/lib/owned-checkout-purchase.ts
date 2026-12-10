import type {Purchase} from '@skillrecordings/database'

export type OwnedCheckoutPurchase = {
  id: string
  merchantChargeId: string | null
  totalAmount: number
  createdAt: string
}

export function projectOwnedCheckoutPurchase(
  purchase: Pick<
    Purchase,
    'id' | 'userId' | 'merchantChargeId' | 'totalAmount' | 'createdAt'
  >,
  subject: string | undefined,
): OwnedCheckoutPurchase | null {
  if (!subject || subject !== purchase.userId) return null

  return {
    id: purchase.id,
    merchantChargeId: purchase.merchantChargeId,
    totalAmount: purchase.totalAmount.toNumber(),
    createdAt: purchase.createdAt.toISOString(),
  }
}
