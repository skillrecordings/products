import type {NextApiRequest, NextApiResponse} from 'next'
import {getToken} from 'next-auth/jwt'
import {getCurrentAbility} from '@skillrecordings/ability'
import {getSdk} from '@skillrecordings/database'
import {hasProTesting} from '@/utils/has-pro-testing'

const page = (message: string) => {
  const email = process.env.NEXT_PUBLIC_SUPPORT_EMAIL
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Printables | Testing JavaScript</title>
<body style="max-width: 32rem; margin: 20vh auto; padding: 0 1.5rem; font: 1.125rem/1.6 system-ui, sans-serif">
<h1 style="font-size: 1.75rem">Printables</h1>
<p>${message} Email <a href="mailto:${email}">${email}</a> and we'll sort it out.</p>
<p><a href="/">Back to Testing JavaScript</a></p>
</body>
</html>`
}

export default async function printables(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  res.setHeader('Cache-Control', 'private, no-store')

  const token = await getToken({req})
  if (!token?.sub) {
    return res.redirect(302, '/login?callbackUrl=/api/printables')
  }

  const canViewContent = getCurrentAbility(token as any).can('view', 'Content')
  const purchases = await getSdk().getPurchasesForUser(token.sub)
  res.setHeader('Content-Type', 'text/html; charset=utf-8')

  if (!hasProTesting(canViewContent, purchases)) {
    return res
      .status(403)
      .send(page(`This account doesn't include the printables. Not right?`))
  }

  const url = process.env.PRINTABLES_DOWNLOAD_URL?.trim()
  if (!url?.startsWith('https://')) {
    console.error('PRINTABLES_DOWNLOAD_URL is missing or not an https address')
    return res
      .status(503)
      .send(page(`The download isn't working right now. Sorry about that.`))
  }

  return res.redirect(302, url)
}
