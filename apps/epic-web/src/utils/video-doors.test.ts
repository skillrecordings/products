/** @jest-environment node */
// Subtitles and download addresses follow the video they belong to.
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import {canViewVideo} from '@skillrecordings/skill-lesson/lib/video-access'
import {loadUserForToken} from 'lib/users'
import {isSignedSrtRequest, signedSrtUrl} from 'lib/srt-url'
import srt from 'pages/api/videoResource/[id]/srt'
import download from 'pages/api/video/[playbackId]'
import {searchRouter} from 'trpc/routers/search'

jest.mock('@skillrecordings/skill-lesson/utils/sanity-client', () => ({
  sanityClient: {fetch: jest.fn()},
}))
jest.mock('@skillrecordings/skill-lesson/lib/video-access', () => ({
  canViewVideo: jest.fn(),
}))
jest.mock('@skillrecordings/skill-lesson/lib/viewer', () => ({
  getViewer: async () => ({subscribed: false, country: 'US'}),
}))
jest.mock('@skillrecordings/skill-lesson', () => {
  const t = jest.requireActual('@trpc/server').initTRPC.create()
  return {router: t.router, publicProcedure: t.procedure}
})
jest.mock('next-auth/jwt', () => ({getToken: async () => null}))
jest.mock('lib/users', () => ({loadUserForToken: jest.fn()}))
jest.mock('lib/tutorials', () => ({getAllTutorials: jest.fn()}))

const secret = 'synthetic-test-secret'
const request = (query: Record<string, string>, headers = {}) =>
  ({method: 'GET', query, headers, cookies: {}} as any)
const response = () => {
  const res: any = {headers: {} as Record<string, string>, statusCode: 200}
  res.setHeader = (name: string, value: string) => (res.headers[name] = value)
  res.status = (code: number) => {
    res.statusCode = code
    return res
  }
  res.json = res.send = (body: unknown) => {
    res.body = body
    return res
  }
  res.end = () => res
  return res
}

const saved = {...process.env}
const fetchContent = jest.mocked(sanityClient.fetch as jest.Mock)
const fetchMux = jest.fn()
const savedFetch = globalThis.fetch
beforeEach(() => {
  process.env.NEXTAUTH_SECRET = secret
  delete process.env.COURSE_BUILDER_DATABASE_URL
  globalThis.fetch = fetchMux as any
})
afterEach(() => {
  process.env = {...saved}
  globalThis.fetch = savedFetch
})

describe('subtitles', () => {
  const query = (url: string) =>
    Object.fromEntries(new URL(url).searchParams) as Record<string, string>
  beforeEach(() => {
    // Sanity finds an id only when it is spelled exactly
    fetchContent.mockImplementation(async (_query, {id}) =>
      ['v1', 'v2', 'drafts.v1'].includes(id)
        ? {
            _id: id,
            transcript: {srt: 'subtitles'},
            muxAsset: {muxPlaybackId: `playback-${id}`},
          }
        : null,
    )
  })

  test('are refused to a stranger and never cached for others', async () => {
    jest.mocked(canViewVideo).mockResolvedValue(false)
    const res = response()
    await srt(request({id: 'v1'}), res)
    expect(res.statusCode).toBe(403)
    expect(res.body).toBeUndefined()
    expect(res.headers['Cache-Control']).toBe('private, no-store')
    expect(canViewVideo).toHaveBeenCalledWith(expect.anything(), {
      _id: 'v1',
      muxPlaybackId: 'playback-v1',
    })
  })

  test.each(['V1', 'v1 ', 'drafts.v1', 'versions.r1.v1', 'missing'])(
    'are not found for %j, whoever asks',
    async (id) => {
      jest.mocked(canViewVideo).mockResolvedValue(true)
      const url = signedSrtUrl('https://example.test', id)
      const res = response()
      await srt(request({id, ...query(url)}), res)
      expect(res.statusCode).toBe(404)
      expect(res.body).toBeUndefined()
    },
  )

  test('are given to someone who may watch', async () => {
    jest.mocked(canViewVideo).mockResolvedValue(true)
    const res = response()
    await srt(request({id: 'v1'}), res)
    expect(res.body).toBe('subtitles')
  })

  test('are given to Mux at its signed address, for that video only', async () => {
    jest.mocked(canViewVideo).mockResolvedValue(false)
    const url = signedSrtUrl('https://example.test', 'v1')
    expect(url).toContain('https://example.test/api/videoResource/v1/srt?')

    const res = response()
    await srt(request({id: 'v1', ...query(url)}), res)
    expect(res.body).toBe('subtitles')

    const other = response()
    await srt(request({id: 'v2', ...query(url)}), other)
    expect(other.statusCode).toBe(403)
  })

  test('refuse an expired, altered or unsigned address', () => {
    const now = 1_000_000
    const signed = query(signedSrtUrl('https://e.test', 'v1', secret, now))
    const check = (q: any, s: string | undefined = secret, at = now) =>
      isSignedSrtRequest('v1', q, s, at)
    expect(check(signed)).toBe(true)
    expect(check(signed, secret, now + 24 * 60 * 60 + 1)).toBe(false)
    expect(check({...signed, exp: String(now + 999_999)})).toBe(false)
    expect(check({...signed, sig: 'f'.repeat(64)})).toBe(false)
    expect(check({...signed, sig: [signed.sig]})).toBe(false)
    expect(check(signed, 'another secret')).toBe(false)
    expect(check({})).toBe(false)
    expect(isSignedSrtRequest('v1', signed, '', now)).toBe(false)
    expect(() => signedSrtUrl('https://e.test', 'v1', '')).toThrow(
      'NEXTAUTH_SECRET',
    )
  })
})

describe('download addresses', () => {
  beforeEach(() => {
    fetchContent.mockResolvedValue({
      hasContent: true,
      sanityIds: ['drafts.v1', 'v1', 'v1-copy'],
    })
    jest.mocked(loadUserForToken).mockResolvedValue(undefined)
  })

  test('are refused to a stranger before Mux is asked', async () => {
    jest.mocked(canViewVideo).mockResolvedValue(false)
    const res = response()
    await download(request({playbackId: 'playback'}), res)
    expect(res.statusCode).toBe(401)
    expect(JSON.stringify(res.body)).not.toContain('stream.mux.com')
    expect(fetchMux).not.toHaveBeenCalled()
    expect(jest.mocked(canViewVideo).mock.calls.map((call) => call[1])).toEqual(
      [
        {_id: 'v1', muxPlaybackId: 'playback'},
        {_id: 'v1-copy', muxPlaybackId: 'playback'},
      ],
    )
  })

  test('are refused to a signed-in device without access', async () => {
    jest.mocked(canViewVideo).mockResolvedValue(false)
    const user = {id: 'user', purchases: []}
    jest.mocked(loadUserForToken).mockResolvedValue(user as any)
    const res = response()
    await download(
      request({playbackId: 'playback'}, {authorization: 'Bearer device'}),
      res,
    )
    expect(res.statusCode).toBe(403)
    expect(loadUserForToken).toHaveBeenCalledWith({
      token: null,
      deviceToken: 'device',
    })
    expect(jest.mocked(canViewVideo).mock.calls[0][0]).toMatchObject({user})
  })

  test('are given to a device that may watch', async () => {
    jest.mocked(canViewVideo).mockResolvedValue(true)
    const json = (data: unknown) => ({ok: true, json: async () => ({data})})
    fetchMux
      .mockResolvedValueOnce(
        json({id: 'p', policy: 'public', object: {id: 'a', type: 'asset'}}),
      )
      .mockResolvedValueOnce(
        json({
          id: 'a',
          status: 'ready',
          static_renditions: {files: [{name: 'high.mp4', ext: 'mp4'}]},
        }),
      )
    const res = response()
    await download(request({playbackId: 'playback'}), res)
    expect(res.statusCode).toBe(200)
    expect(res.headers['Cache-Control']).toBe('private, no-store')
    expect(res.body.downloads[0].url).toBe(
      'https://stream.mux.com/playback/high.mp4',
    )
  })

  test.each([[[]], [['drafts.v1']]])('are not found for %j', async (ids) => {
    fetchContent.mockResolvedValue({hasContent: true, sanityIds: ids})
    const res = response()
    await download(request({playbackId: 'playback'}), res)
    expect(res.statusCode).toBe(404)
  })

  test('are an error to retry when Sanity shows nothing at all', async () => {
    fetchContent.mockResolvedValue({hasContent: false, sanityIds: []})
    const res = response()
    await download(request({playbackId: 'playback'}), res)
    expect(res.statusCode).toBe(500)
  })
})

test('search text never becomes part of the query', async () => {
  fetchContent.mockResolvedValue([])
  const injected = 'x"]]{"title": transcript.text}//'
  await searchRouter.createCaller({} as any).resultsForQuery({
    query: 'react',
    resourceType: injected,
    moduleTypes: [injected],
    contributor: injected,
  })
  const [query, params] = fetchContent.mock.calls[0]
  expect(query).not.toContain('transcript.text')
  expect(params).toMatchObject({
    types: [injected],
    moduleTypes: [injected],
    contributor: injected,
  })
})
