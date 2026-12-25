import * as React from 'react'
import {render} from '@testing-library/react'
import {useLesson} from '@skillrecordings/skill-lesson/hooks/use-lesson'
import {LessonBody} from 'components/lesson-body'
import BonusLesson from 'pages/bonuses/[module]/[lesson]'
import TutorialLesson from 'pages/tutorials/[module]/[section]/[lesson]'
import TutorialSolution from 'pages/tutorials/[module]/[section]/[lesson]/solution'
import WorkshopLesson from 'pages/workshops/[module]/[section]/[lesson]'
import WorkshopSolution from 'pages/workshops/[module]/[section]/[lesson]/solution'

// The pages and the template are real. What they show around the text isn't.
jest.mock('components/lesson-body', () => ({LessonBody: jest.fn()}))
jest.mock('trpc/trpc.client', () => {
  const useQuery = () => ({})
  const useMutation = () => ({mutate: () => {}})
  const procedure = new Proxy({}, {get: () => ({useQuery, useMutation})})
  return {trpc: new Proxy({}, {get: () => procedure})}
})
jest.mock('next/router', () => ({useRouter: () => ({query: {}})}))
jest.mock('next-auth/react', () => ({useSession: () => ({data: null})}))
jest.mock('next-mdx-remote/serialize', () => ({}))
jest.mock('@kentcdodds/md-temp', () => ({}))
jest.mock('@sentry/nextjs', () => ({}))
jest.mock('lib/tutorials', () => ({}))
jest.mock('lib/workshops', () => ({}))
jest.mock('lib/bonuses', () => ({}))
jest.mock('lib/exercises', () => ({}))
jest.mock('lib/sections', () => ({}))
jest.mock('utils/mdx', () => ({PreWithButtons: 'the code block'}))
jest.mock('utils/get-og-image', () => ({getOgImage: () => null}))
jest.mock('@skillrecordings/skill-lesson/markdown/serialize-mdx', () => ({}))
jest.mock('@skillrecordings/next-seo', () => ({
  ArticleJsonLd: () => null,
  CourseJsonLd: () => null,
}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-mux-player', () => ({
  VideoProvider: ({children}) => <>{children}</>,
}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-video-resource', () => ({
  VideoResourceProvider: ({children}) => <>{children}</>,
  useVideoResource: () => ({}),
}))
jest.mock('@skillrecordings/skill-lesson/video/module-progress', () => ({
  ModuleProgressProvider: ({children}) => <>{children}</>,
}))
jest.mock('@skillrecordings/skill-lesson/video/video', () => ({
  Video: () => null,
}))
jest.mock('@skillrecordings/skill-lesson/video/lesson-title', () => ({
  LessonTitle: () => null,
}))
jest.mock('@skillrecordings/skill-lesson/video/video-transcript', () => ({
  VideoTranscript: () => null,
}))
jest.mock('@skillrecordings/skill-lesson/video/github-link', () => () => null)
jest.mock(
  '@skillrecordings/skill-lesson/video/lesson-completion-toggle',
  () => () => null,
)
jest.mock('@skillrecordings/skill-lesson/video/collection', () => ({
  Root: () => null,
}))
jest.mock('react-wrap-balancer', () => ({children}) => <>{children}</>)
jest.mock('components/app/layout', () => ({children}) => <>{children}</>)
jest.mock('components/exercise-overlay', () => () => null)
jest.mock('components/workshop-app', () => ({WorkshopAppBanner: () => null}))
jest.mock('components/cta/resource-cta', () => ({ResourceCTA: () => null}))
jest.mock('hooks/use-global-banner', () => ({useGlobalBanner: () => ({})}))

const preview = {compiledSource: 'the preview'}
const body = {compiledSource: 'all of it'}
const shared = {
  module: {title: 'Module', moduleType: 'workshop', slug: {current: 'module'}},
  section: {title: 'Section', slug: 'section', lessons: []},
  lesson: {_id: 'lesson', _type: 'exercise', title: 'One', slug: 'one'},
}
const lesson = {
  ...shared,
  lessonBodySerialized: body,
  lessonBodyPreviewSerialized: preview,
}
const solution = {
  ...shared,
  solution: {_key: 'key', _type: 'solution', title: 'Answer', slug: 'answer'},
  solutionBodySerialized: body,
  solutionBodyPreviewSerialized: preview,
}
let shownLesson
const textOf = (Page, props) => {
  LessonBody.mockImplementation(() => {
    shownLesson = useLesson().lesson
    return null
  })
  render(<Page {...props} />)
  return LessonBody.mock.calls[0]?.[0]
}

test('a tutorial page has only a preview to pass on', () => {
  const {lessonBodySerialized, ...props} = lesson
  const text = textOf(TutorialLesson, props)
  expect(text.preview).toBe(preview)
  expect(text.body).toBeUndefined()
  expect(text.exerciseId).toBeUndefined()
})

test('a tutorial solution page passes on whose solution it is, too', () => {
  const {solutionBodySerialized, ...props} = solution
  const text = textOf(TutorialSolution, props)
  expect(text.preview).toBe(preview)
  expect(text.body).toBeUndefined()
  expect(text.exerciseId).toBe('lesson')
  // The text is asked for by the exercise's slug.
  expect(shownLesson).toEqual({...solution.solution, slug: 'one'})
})

test('the text gets the code blocks with buttons', () => {
  const {mdxComponents} = textOf(TutorialLesson, lesson)
  expect(mdxComponents.pre).toBe('the code block')
})

test.each([
  ['workshop', WorkshopLesson, lesson],
  ['workshop solution', WorkshopSolution, solution],
  ['bonus', BonusLesson, lesson],
])('a %s page comes with all of its text', (_name, Page, props) => {
  const text = textOf(Page, props)
  expect(text.preview).toBe(preview)
  expect(text.body).toBe(body)
})

test('a lesson with no text shows no text', () => {
  const props = {...shared, lessonBodyPreviewSerialized: null}
  expect(textOf(TutorialLesson, props)).toBeUndefined()
})
