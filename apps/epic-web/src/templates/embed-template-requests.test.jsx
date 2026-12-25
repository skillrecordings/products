import * as React from 'react'
import {act, fireEvent, render, screen} from '@testing-library/react'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {TRPCClientError} from '@trpc/client'
import {observable} from '@trpc/server/observable'
import {trpc} from 'trpc/trpc.client'
import EmbedTemplate from './embed-template'

// VideoProvider and the embed ask for the same rules and the same video. Only
// the answers are made up here, so that what the two share stays real.
jest.mock('@mux/mux-player-react', () => ({playbackId}) => (
  <div>plays {playbackId}</div>
))
jest.mock('next/router', () => ({
  useRouter: () => ({asPath: '/embed', query: {lesson: 'lesson'}}),
}))
jest.mock('next-themes', () => ({useTheme: () => ({setTheme: () => {}})}))
jest.mock('next-auth/react', () => ({useSession: () => ({data: null})}))
jest.mock('components/spinner', () => () => <div>loading</div>)
jest.mock('@skillrecordings/skill-lesson/hooks/use-convertkit', () => ({
  useConvertkit: () => ({}),
}))
jest.mock('@skillrecordings/skill-lesson/video/module-progress', () => ({
  ModuleProgressProvider: ({children}) => <>{children}</>,
}))

// Half a minute goes by in small steps, which can take long on a busy machine.
jest.setTimeout(60_000)

const canWatch = [{action: 'view', subject: 'Content'}]
const playable = {_id: 'video', muxPlaybackId: 'playback'}
const refused = {_id: 'video', muxPlaybackId: null}
const DOWN = new Error('down')

/** What the server answers right now. */
let answers
const link =
  () =>
  ({op}) =>
    observable((observer) => {
      const timer = setTimeout(() => {
        const data = op.path in answers ? answers[op.path] : null
        if (data === DOWN) return observer.error(TRPCClientError.from(DOWN))
        observer.next({result: {type: 'data', data}})
        observer.complete()
      }, 1000)
      return () => clearTimeout(timer)
    })

const answer = (rules, video) => {
  answers = {'modules.rules': rules, 'videoResource.byId': video}
}

// A test that runs out of time keeps going, and would step through the next one.
let testNumber = 0
let lastStep

const step = async (ms) => {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms)
  })
}

const pass = async (ms) => {
  const startedIn = testNumber
  lastStep = step(ms)
  await lastStep
  if (startedIn !== testNumber) throw new Error('This test is over')
}

/** Everything the embed shows over the next while, in order. */
const watch = async (seconds) => {
  const seen = []
  for (let i = 0; i < seconds * 2; i++) {
    const now = screen.queryByText(/^plays/)
      ? screen.getByText(/^plays/).textContent
      : screen.queryByText('Try again')
      ? 'try again'
      : screen.queryByText(/Get access to/)
      ? 'offer'
      : screen.queryByText('loading')
      ? 'loading'
      : 'nothing'
    if (seen[seen.length - 1] !== now) seen.push(now)
    await pass(500)
  }
  return seen
}

const open = (page) => {
  const queryClient = new QueryClient({
    defaultOptions: {queries: {retry: false}},
    logger: {log: () => {}, warn: () => {}, error: () => {}},
  })
  const client = trpc.createClient({links: [link]})
  render(
    <QueryClientProvider client={queryClient}>
      <trpc.Provider client={client} queryClient={queryClient}>
        <EmbedTemplate
          module={{
            moduleType: 'workshop',
            title: 'Workshop',
            slug: {current: 'workshop'},
          }}
          lesson={{_type: 'lesson', slug: 'lesson', title: 'Lesson'}}
          videoResourceId="video"
          theme="dark"
          {...page}
        />
      </trpc.Provider>
    </QueryClientProvider>,
  )
}
const buyerPage = {abilityRules: canWatch, videoResource: playable}
const strangerPage = {abilityRules: [], videoResource: false}

beforeEach(() => jest.useFakeTimers())
afterEach(async () => {
  testNumber++
  await lastStep
  jest.useRealTimers()
})

test('keeps playing for a buyer while no request has worked yet', async () => {
  answer(DOWN, DOWN)
  open(buyerPage)
  expect(await watch(30)).toEqual(['plays playback'])
})

test('plays for a buyer whose page came without the video', async () => {
  answer(canWatch, playable)
  open({...buyerPage, videoResource: null})
  expect(await watch(10)).toEqual(['loading', 'plays playback'])
})

test('steadily offers to try again when the video never loads', async () => {
  answer(canWatch, DOWN)
  open({...buyerPage, videoResource: null})
  expect(await watch(30)).toEqual(['loading', 'try again'])

  answer(canWatch, playable)
  fireEvent.click(screen.getByText('Try again'))
  await pass(1500)
  expect(await watch(10)).toEqual(['plays playback'])
})

test('steadily offers to try again to someone who could not watch', async () => {
  answer(DOWN, refused)
  open(strangerPage)
  expect(await watch(30)).toEqual(['offer', 'try again'])

  answer([], refused)
  fireEvent.click(screen.getByText('Try again'))
  await pass(1500)
  expect(await watch(10)).toEqual(['offer'])
})

test('a newer no wins over what the page came with', async () => {
  answer([], refused)
  open(buyerPage)
  expect(await watch(10)).toEqual(['plays playback', 'offer'])
})

test('a newer refusal of the video wins over the one on the page', async () => {
  answer(canWatch, refused)
  open(buyerPage)
  expect(await watch(10)).toEqual(['plays playback', 'offer'])
})

test('starts playing when someone gains access', async () => {
  answer([], refused)
  open(strangerPage)
  await watch(6)
  answer(canWatch, playable)
  expect(await watch(15)).toEqual(['offer', 'plays playback'])
})
