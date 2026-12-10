/** @jest-environment node */
import {middleware} from '../../middleware'
import {getTutorial} from '@/lib/tutorials'

jest.mock('@/lib/tutorials', () => ({getTutorial: jest.fn()}), {virtual: true})
jest.mock('../../server/get-middleware-response', () => ({
  getMiddlewareResponse: jest.fn(),
}))

beforeEach(() => jest.clearAllMocks())

function request(path) {
  return {nextUrl: new URL(path, 'https://example.test')}
}

test.each(['/tutorials/fixture/completed', '/tutorials/fixture/completed/'])(
  'middleware leaves the exact completion path %s to Next',
  async (path) => {
    const response = await middleware(request(path))
    expect(response.headers.get('x-middleware-next')).toBe('1')
    expect(response.headers.get('location')).toBeNull()
    expect(getTutorial).not.toHaveBeenCalled()
  },
)

test.each([
  ['lesson', '', '/tutorials/fixture/section/lesson'],
  ['lesson', '/exercise', '/tutorials/fixture/section/lesson/exercise'],
  ['completed', '/exercise', '/tutorials/fixture/section/completed/exercise'],
])(
  'legacy lesson %s%s still redirects to its section',
  async (lesson, suffix, destination) => {
    const previousUrl = process.env.NEXT_PUBLIC_URL
    process.env.NEXT_PUBLIC_URL = 'https://example.test'
    getTutorial.mockResolvedValue({
      sections: [{slug: 'section', lessons: [{slug: lesson}]}],
    })
    try {
      const response = await middleware(
        request(`/tutorials/fixture/${lesson}${suffix}`),
      )
      expect(response.status).toBe(307)
      expect(response.headers.get('x-middleware-next')).toBeNull()
      expect(response.headers.get('location')).toBe(
        `https://example.test${destination}`,
      )
      expect(getTutorial).toHaveBeenCalledWith('fixture')
    } finally {
      if (previousUrl === undefined) delete process.env.NEXT_PUBLIC_URL
      else process.env.NEXT_PUBLIC_URL = previousUrl
    }
  },
)
