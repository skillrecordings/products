/** @jest-environment ./src/purchase-transfer/jest-jsdom.cjs */
// Someone who may watch must never see the offer to buy because a request failed.
import React from 'react'
import {createRoot} from 'react-dom/client'
import {act} from 'react-dom/test-utils'
import {Video} from '@skillrecordings/skill-lesson/video/video'
import EmbedTemplate from '@/templates/embed-template'

const mockVideo = {}
const mockPlayer = {}
const mockRules = {}
const mockQuery = {}
const mockRefetch = jest.fn()
const mockUseVideoQuery = jest.fn()

jest.mock('@mux/mux-player-react/lazy', () => () => 'the player', {
  virtual: true,
})
jest.mock('@mux/mux-player-react', () => () => 'the player')
jest.mock('@skillrecordings/skill-lesson/hooks/use-video-resource', () => ({
  useVideoResource: () => mockVideo,
  VideoResourceProvider: ({children}) => children,
}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-mux-player', () => ({
  useMuxPlayer: () => mockPlayer,
  VideoProvider: ({children}) => children,
}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-lesson', () => ({
  useLesson: () => ({lesson: {_type: 'lesson', title: 'Lesson'}}),
  LessonProvider: ({children}) => children,
}))
jest.mock('@skillrecordings/skill-lesson/video/module-progress', () => ({
  ModuleProgressProvider: ({children}) => children,
}))
jest.mock('@skillrecordings/skill-lesson/video/video-overlays', () => ({
  LoadingOverlay: () => 'loading',
  OverlayWrapper: ({children}) => children,
}))
jest.mock(
  '@skillrecordings/skill-lesson/path-to-purchase/pricing-check-context',
  () => ({PriceCheckProvider: ({children}) => children}),
)
jest.mock('@skillrecordings/skill-lesson/hooks/use-convertkit', () => ({
  useConvertkit: () => ({}),
}))
jest.mock('@skillrecordings/skill-lesson/convertkit', () => ({
  SubscribeToConvertkitForm: () => 'the offer',
}))
jest.mock('@skillrecordings/skill-lesson/utils/analytics', () => ({}))
jest.mock('@skillrecordings/ui', () => ({
  Button: ({children, onClick}) => (
    <button onClick={onClick}>{children}</button>
  ),
}))
jest.mock('@amplitude/analytics-browser', () => ({}))
jest.mock('@/components/spinner', () => () => 'loading')
jest.mock('react-markdown', () => () => null)
jest.mock(
  'next/link',
  () =>
    ({children}) =>
      children,
)
jest.mock('next/router', () => ({useRouter: () => ({query: {}})}))
jest.mock('next-themes', () => ({useTheme: () => ({setTheme: () => {}})}))
jest.mock('next-auth/react', () => ({
  useSession: () => ({data: {user: {}}}),
}))
jest.mock('@/trpc/trpc.client', () => ({
  trpc: {
    progress: {add: {useMutation: () => ({})}},
    modules: {rules: {useQuery: () => mockRules}},
    videoResource: {
      byId: {
        useQuery: (...args) => {
          mockUseVideoQuery(...args)
          return mockQuery
        },
      },
    },
  },
}))

let root
let container
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
})
const show = async (element) => {
  await act(async () => root.render(element))
  return container.textContent
}
const retry = () =>
  act(async () => {
    container.querySelector('button').click()
  })
const FAILED = "We couldn't load this video.Try again"

describe('the player on a page', () => {
  const page = async (canShowVideo, video) => {
    Object.assign(mockPlayer, {canShowVideo, loadingUserStatus: false})
    Object.assign(mockVideo, {
      videoResource: undefined,
      loadingVideoResource: false,
      videoResourceFailed: false,
      refetchVideoResource: mockRefetch,
      ...video,
    })
    return await show(<Video blockedOverlayRenderer={() => 'the offer'} />)
  }

  it('offers another try when the video failed to load', async () => {
    expect(await page(true, {videoResourceFailed: true})).toBe(FAILED)
    await retry()
    expect(mockRefetch).toHaveBeenCalledTimes(1)
    expect(await page(true, {loadingVideoResource: true})).toBe('loading')
    expect(await page(true, {videoResource: {muxPlaybackId: 'p'}})).toBe(
      'the player',
    )
  })

  it('still makes the offer to someone without access', async () => {
    expect(await page(false, {videoResourceFailed: true})).toBe('the offer')
    expect(await page(false, {videoResource: {muxPlaybackId: null}})).toBe(
      'the offer',
    )
  })
})

describe('the player in an embed', () => {
  const embed = async (canShowVideo, query, videoResource) => {
    Object.assign(mockRules, {
      status: 'success',
      isFetched: true,
      data: canShowVideo ? [{action: 'view', subject: 'Content'}] : [],
    })
    Object.assign(mockQuery, {
      data: undefined,
      isFetched: query.status !== 'loading',
      refetch: mockRefetch,
      ...query,
    })
    return await show(
      <EmbedTemplate
        module={{slug: {current: 'module'}, moduleType: 'workshop'}}
        lesson={{_type: 'lesson', slug: 'lesson', title: 'Lesson'}}
        videoResourceId="v"
        videoResource={videoResource}
        abilityRules={[]}
      />,
    )
  }

  it('offers another try when the video failed to load', async () => {
    expect(await embed(true, {status: 'loading'}, null)).toBe('loading')
    // nothing from the page is not an answer, so the query asks at once
    const [, options] = mockUseVideoQuery.mock.calls[0]
    expect(options.initialData).toBeUndefined()
    expect(options.placeholderData).toBeUndefined()

    expect(await embed(true, {status: 'error'}, null)).toBe(FAILED)
    await retry()
    expect(mockRefetch).toHaveBeenCalledTimes(1)
  })

  it('still says so to someone without access', async () => {
    const refused = {status: 'success', data: {_id: 'v', muxPlaybackId: null}}
    expect(await embed(true, refused, null)).toContain("don't have access")
    expect(await embed(false, {status: 'loading'}, null)).toContain(
      "don't have access",
    )
  })
})
