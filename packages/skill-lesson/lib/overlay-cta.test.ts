const mockFetch = jest.fn()
jest.mock('../utils/sanity-client', () => ({
  sanityClient: {fetch: (...args: unknown[]) => mockFetch(...args)},
}))

import {getOverlayCtaBody, OverlayCtaSlugSchema} from './overlay-cta'

it('returns only the body', async () => {
  mockFetch.mockResolvedValue([{_id: 'cta', body: 'Subscribe'}])
  await expect(getOverlayCtaBody('subscribe')).resolves.toBe('Subscribe')
  expect(mockFetch).toHaveBeenCalledWith(
    expect.stringContaining("_type == 'cta'"),
    {slug: 'subscribe'},
  )
})

it('returns null when the site has no such call to action', async () => {
  mockFetch.mockResolvedValue([])
  await expect(getOverlayCtaBody('free-tutorial')).resolves.toBeNull()
})

it('accepts no other slug', () => {
  expect(OverlayCtaSlugSchema.safeParse('paid-lesson').success).toBe(false)
})
