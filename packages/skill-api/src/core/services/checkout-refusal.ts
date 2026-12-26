import {OutgoingResponse} from '../index'

/**
 * A plain page for a checkout we didn't start. It is HTML because the buyer
 * gets here from a form, and the sites have no error page in common.
 */
const refuseCheckout = (
  status: number,
  title: string,
  message: string,
): OutgoingResponse => ({
  status,
  headers: [
    {key: 'Content-Type', value: 'text/html; charset=utf-8'},
    {key: 'Cache-Control', value: 'private, no-store'},
  ],
  body: `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<body style="max-width: 32rem; margin: 20vh auto; padding: 0 1.5rem; font: 1.125rem/1.6 system-ui, sans-serif">
<h1 style="font-size: 1.75rem; line-height: 1.25">${title}</h1>
<p>${message}</p>
<p><a href="/">Back to ${
    process.env.NEXT_PUBLIC_SITE_TITLE || 'the site'
  }</a></p>
</body>
</html>`,
})

const contactSupport = () => {
  const email = process.env.NEXT_PUBLIC_SUPPORT_EMAIL
  return email
    ? `email <a href="mailto:${email}">${email}</a>`
    : 'reply to any email you have had from us'
}

export const alreadyUpgraded = () =>
  refuseCheckout(
    409,
    'We can sort this out by email',
    `You haven't been charged. This purchase was already upgraded once, and our checkout can't do it a second time. To sort it out, ${contactSupport()}.`,
  )

export const signInToUpgrade = (backTo: string) =>
  refuseCheckout(
    401,
    'Sign in to upgrade',
    `You haven't been charged. Your upgrade price goes with the account you bought with, and you're not signed in to it right now. <a href="/login?callbackUrl=${encodeURIComponent(
      backTo,
    )}">Sign in</a>, then choose the upgrade again.`,
  )

export const upgradeNotChecked = () =>
  refuseCheckout(
    503,
    "That didn't work",
    `You haven't been charged. We couldn't start your upgrade just now. Go back and try again in a minute. If it still doesn't work, ${contactSupport()}.`,
  )
