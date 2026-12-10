export const transferRefusal = {
  unverified: 'TRANSFER_EMAIL_UNVERIFIED',
  wrongAccount: 'TRANSFER_WRONG_ACCOUNT',
  expired: 'TRANSFER_EXPIRED',
  unavailable: 'TRANSFER_UNAVAILABLE',
} as const

export const transferInviteGuidance =
  'Use the link in this email to sign in and accept your transfer, even if you usually sign in with GitHub or Discord.'

export const transferWrongAccountMessage =
  'In order to accept this invitation, you must be signed in as the person it was emailed to. Please sign in to the account tied to that email and revisit this URL to accept the transfer.'

type TransferError = {message: string; data?: {code?: string} | null}

const transferEmailLinkMessage =
  'Open your transfer invitation email and click Accept License to verify your email and accept the transfer.'

export function transferAcceptanceMessage(error: TransferError) {
  if (error.data?.code === 'UNAUTHORIZED') return transferEmailLinkMessage
  switch (error.message) {
    case transferRefusal.unverified:
      return transferEmailLinkMessage
    case transferRefusal.wrongAccount:
      return transferWrongAccountMessage
    case transferRefusal.expired:
      return 'This invitation has expired. Ask the purchaser to send a new one.'
    case transferRefusal.unavailable:
      return 'This transfer is no longer available.'
    default:
      return "Something went wrong accepting this transfer. Please contact support and we'll sort it out."
  }
}

export function transferCancellationMessage(error: TransferError) {
  switch (error.message) {
    case transferRefusal.wrongAccount:
      return 'Sign in to the account that purchased this license to cancel the transfer.'
    case transferRefusal.expired:
      return 'This invitation has expired and can no longer be canceled.'
    case transferRefusal.unavailable:
      return 'This transfer is no longer available.'
    default:
      if (error.data?.code === 'UNAUTHORIZED') {
        return 'Sign in to the account that purchased this license to cancel the transfer.'
      }
      return "Something went wrong canceling this transfer. Please contact support and we'll sort it out."
  }
}
