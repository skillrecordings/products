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

test('completion goes to its session-scoped SSR handler, not the legacy resolver', async () => {
  const response = await middleware(request('/tutorials/fixture/completed'))
  expect(response.headers.get('x-middleware-next')).toBe('1')
  expect(response.headers.get('location')).toBeNull()
  expect(getTutorial).not.toHaveBeenCalled()
})

test('a real legacy lesson with an exercise still redirects to the section', async () => {
  const previousUrl = process.env.NEXT_PUBLIC_URL
  process.env.NEXT_PUBLIC_URL = 'https://example.test'
  getTutorial.mockResolvedValue({
    sections: [{slug: 'section', lessons: [{slug: 'lesson'}]}],
  })
  try {
    const response = await middleware(
      request('/tutorials/fixture/lesson/exercise'),
    )
    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe(
      'https://example.test/tutorials/fixture/section/lesson/exercise',
    )
    expect(getTutorial).toHaveBeenCalledWith('fixture')
  } finally {
    if (previousUrl === undefined) delete process.env.NEXT_PUBLIC_URL
    else process.env.NEXT_PUBLIC_URL = previousUrl
  }
})
