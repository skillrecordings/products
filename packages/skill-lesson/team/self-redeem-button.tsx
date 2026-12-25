import React from 'react'
import {handleSelfRedeem} from '../path-to-purchase/handle-self-redeem'
import type {ClaimedPurchase} from '../path-to-purchase/redeem-full-price-coupon'
import {ContactSupport} from '../path-to-purchase/redeem-problem-message'
import {Button} from '@skillrecordings/react'
import toast from 'react-hot-toast'

const SelfRedeemButton: React.FC<
  React.PropsWithChildren<{
    userEmail: string | null | undefined
    bulkCouponId: string
    onSuccess: (redeemedPurchase: ClaimedPurchase) => void
    disabled: boolean
    productId?: string
    className?: string
  }>
> = ({userEmail, bulkCouponId, onSuccess, disabled, productId, children}) => {
  const [isLoading, setIsLoading] = React.useState(false)
  return (
    <Button
      data-self-redeem-button=""
      isLoading={isLoading}
      disabled={disabled || !userEmail}
      onClick={() => {
        if (userEmail) {
          setIsLoading(true)
          handleSelfRedeem(userEmail, bulkCouponId, productId, (params) => {
            if (params.status === 'success') {
              onSuccess(params.redeemedPurchase)
            } else {
              if (params.problem === 'already-owned') {
                toast.error(
                  <span>
                    You have already redeemed a seat for yourself. If you are
                    having trouble accessing it, <ContactSupport />.
                  </span>,
                )
              } else {
                toast.error(
                  <span>
                    We were unable to redeem a seat for this account. If the
                    issue persists, <ContactSupport />.
                  </span>,
                )
              }
            }

            setIsLoading(false)
          })
        }
      }}
    >
      {children || 'Claim one seat for yourself'}
    </Button>
  )
}

export default SelfRedeemButton
