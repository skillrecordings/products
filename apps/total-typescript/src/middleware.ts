import {NextRequest, NextResponse} from 'next/server'
import {getMiddlewareResponse} from './server/get-middleware-response'
import {
  legacySectionlessRedirect,
  sectionlessPattern,
} from '@/lib/middleware.lib'

const PUBLIC_FILE = /\.(.*)$/
const TUTORIAL_COMPLETION = /^\/tutorials\/[^/]+\/completed\/?$/

export const config = {
  matcher: [
    '/',
    '/admin',
    '/tutorials/([^/]+/[^/]+(?:/exercise)?(?:/solution)?)',
  ],
}

export async function middleware(req: NextRequest) {
  const url = req.nextUrl

  // This is a real page with its own session check, not a legacy lesson URL.
  if (TUTORIAL_COMPLETION.test(url.pathname)) return NextResponse.next()

  if (sectionlessPattern.test(url.pathname)) {
    return legacySectionlessRedirect(url)
  }

  // think favicon etc as PUBLIC_FILE
  if (PUBLIC_FILE.test(req.nextUrl.pathname)) return NextResponse.next()

  return getMiddlewareResponse(req)
}
