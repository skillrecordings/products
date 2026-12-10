/** @jest-environment node */
import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {getToken} from 'next-auth/jwt'
import {prisma} from '@skillrecordings/database'
import {getTutorial} from '@/lib/tutorials'
import Completion0, {
  getServerSideProps as load0,
} from '../pages/tutorials/[module]/completed'

jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('@skillrecordings/database', () => ({
  prisma: {user: {findUnique: jest.fn()}},
}))
jest.mock('@/lib/tutorials', () => ({getTutorial: jest.fn()}), {virtual: true})
jest.mock(
  '@/components/app/layout',
  () => ({
    __esModule: true,
    default: ({children}) => children,
  }),
  {virtual: true},
)
jest.mock(
  '@/components/spinner',
  () => ({
    __esModule: true,
    default: () => null,
  }),
  {virtual: true},
)
jest.mock(
  '../../public/assets/landing/bg-divider-5.png',
  () => 'fixture-divider.png',
)
jest.mock('next/image', () => ({
  __esModule: true,
  default: ({alt}) => <span>{alt}</span>,
}))
jest.mock('@skillrecordings/skill-lesson/utils/analytics', () => ({
  track: jest.fn(),
}))
jest.mock('query-string', () => ({
  __esModule: true,
  default: {
    stringifyUrl: ({url, query}) =>
      url + '?' + new URLSearchParams(query).toString(),
  },
}))
jest.mock('@skillrecordings/react', () => {
  const Share = ({link, children}) => <a data-share-url={link}>{children}</a>
  return {
    CopyToClipboard: Share,
    Twitter: Share,
    LinkedIn: Share,
    Facebook: Share,
  }
})

const tutorial = {
  slug: {current: 'fixture-tutorial'},
  title: 'Fixture Tutorial',
  image: 'https://example.test/cover.png',
}
const req = {
  cookies: {
    ck_subscriber: 'untrusted fixture',
    ck_subscriber_id: 'unrelated-subscriber',
  },
}

describe.each([['tutorials', Completion0, load0]])(
  '%s completion page',
  (_section, Completion, load) => {
    beforeEach(() => {
      jest.clearAllMocks()
      getTutorial.mockResolvedValue(tutorial)
    })

    function request(query = {}) {
      const res = {setHeader: jest.fn()}
      return {
        res,
        result: load({
          params: {module: tutorial.slug.current},
          query: {module: tutorial.slug.current, ...query},
          req,
          res,
        }),
      }
    }

    test('signed out with untrusted subscriber cookies cannot look up a user or cache a redirect', async () => {
      getToken.mockResolvedValue(null)
      const {res, result} = request()
      await expect(result).resolves.toStrictEqual({
        redirect: {
          destination: '/tutorials/fixture-tutorial',
          permanent: false,
        },
      })
      expect(prisma.user.findUnique).not.toHaveBeenCalled()
      expect(res.setHeader).toHaveBeenCalledTimes(1)
      expect(res.setHeader).toHaveBeenCalledWith(
        'Cache-Control',
        'private, no-store',
      )
    })

    test('uses only the session subject, serializes only the name and shares an ID-free link', async () => {
      getToken.mockResolvedValue({sub: 'session-user'})
      prisma.user.findUnique.mockResolvedValue({
        name: 'Fixture Learner',
        email: 'do-not-serialize@example.test',
      })
      const {res, result} = request()
      const payload = await result
      expect(prisma.user.findUnique).toHaveBeenCalledTimes(1)
      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: {id: 'session-user'},
        select: {name: true},
      })
      expect(payload).toStrictEqual({
        props: {tutorial, certificateName: 'Fixture Learner'},
      })
      expect(res.setHeader).toHaveBeenCalledTimes(1)
      expect(res.setHeader).toHaveBeenCalledWith(
        'Cache-Control',
        'private, no-store',
      )

      const oldBase = process.env.NEXT_PUBLIC_URL
      process.env.NEXT_PUBLIC_URL = 'https://example.test'
      try {
        const html = renderToStaticMarkup(<Completion {...payload.props} />)
        expect(html).toContain('Changes only this certificate.')
        expect(
          html.match(/aria-describedby="certificate-name-note"/g),
        ).toHaveLength(2)
        const links = [...html.matchAll(/data-share-url="([^"]+)"/g)].map(
          (match) => match[1],
        )
        expect(links).toEqual(
          Array(4).fill('https://example.test/tutorials/fixture-tutorial'),
        )
      } finally {
        if (oldBase === undefined) delete process.env.NEXT_PUBLIC_URL
        else process.env.NEXT_PUBLIC_URL = oldBase
      }
    })

    test('ignores conflicting user-selection query fields', async () => {
      getToken.mockResolvedValue({sub: 'session-user'})
      prisma.user.findUnique.mockResolvedValue({name: 'Fixture Learner'})
      const {res, result} = request({
        userId: 'other-user',
        email: 'other@example.test',
        learner: 'legacy-user',
      })
      await expect(result).resolves.toStrictEqual({
        props: {tutorial, certificateName: 'Fixture Learner'},
      })
      expect(prisma.user.findUnique).toHaveBeenCalledTimes(1)
      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: {id: 'session-user'},
        select: {name: true},
      })
      expect(res.setHeader).toHaveBeenCalledWith(
        'Cache-Control',
        'private, no-store',
      )
    })

    test('a token without a subject is treated exactly like signed out', async () => {
      getToken
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({email: 'other@example.test'})
      const signedOut = await request().result
      const {res, result} = request({userId: 'other-user'})
      await expect(result).resolves.toStrictEqual(signedOut)
      expect(prisma.user.findUnique).not.toHaveBeenCalled()
      expect(res.setHeader).toHaveBeenCalledWith(
        'Cache-Control',
        'private, no-store',
      )
    })

    test('a verified session for a deleted user returns a redirect and no props', async () => {
      getToken
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({sub: 'deleted-user'})
      prisma.user.findUnique.mockResolvedValue(null)
      const signedOut = await request().result
      const {res, result} = request()
      await expect(result).resolves.toStrictEqual(signedOut)
      expect(prisma.user.findUnique).toHaveBeenCalledTimes(1)
      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: {id: 'deleted-user'},
        select: {name: true},
      })
      expect(res.setHeader).toHaveBeenCalledWith(
        'Cache-Control',
        'private, no-store',
      )
    })

    test('missing content is not cacheable either', async () => {
      getTutorial.mockResolvedValue(null)
      const {res, result} = request()
      await expect(result).resolves.toStrictEqual({notFound: true})
      expect(prisma.user.findUnique).not.toHaveBeenCalled()
      expect(res.setHeader).toHaveBeenCalledWith(
        'Cache-Control',
        'private, no-store',
      )
    })
  },
)
