/**
 * Someone paid for an upgrade that can't be saved, because their old purchase
 * was already upgraded once. Trying again can't help: refund the payment.
 */
export class UpgradeNotSavedError extends Error {
  constructor(
    readonly productId: string,
    readonly upgradedFromPurchaseId: string,
  ) {
    super('Paid upgrade not saved: the old purchase was already upgraded')
    this.name = 'UpgradeNotSavedError'
  }
}
