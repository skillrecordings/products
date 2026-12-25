import * as React from 'react'
import {render} from '@testing-library/react'
import {LessonBody} from '@/components/lesson-body'
import BonusLesson from '@/pages/bonuses/[module]/[lesson]'
import TutorialLesson from '@/pages/tutorials/[module]/[section]/[lesson]'
import TutorialSolution from '@/pages/tutorials/[module]/[section]/[lesson]/solution'
import WorkshopLesson from '@/pages/workshops/[module]/[section]/[lesson]'
import WorkshopSolution from '@/pages/workshops/[module]/[section]/[lesson]/solution'

// The pages and the template are real. What they show around the text isn't.
jest.mock('@/components/lesson-body', () => ({LessonBody: jest.fn()}))
jest.mock('@/trpc/trpc.client', () => {
  const useQuery = () => ({})
  const useMutation = () => ({mutate: () => {}})
  const procedure = new Proxy({}, {get: () => ({useQuery, useMutation})})
  return {trpc: new Proxy({}, {get: () => procedure})}
})
jest.mock('next/router', () => ({useRouter: () => ({query: {}})}))
jest.mock('next-auth/react', () => ({useSession: () => ({data: null})}))
jest.mock('@skillrecordings/skill-lesson/utils/sanity-client', () => ({}))
jest.mock('@skillrecordings/skill-lesson/markdown/serialize-mdx', () => ({}))
jest.mock('markdown-truncate', () => ({}))
jest.mock('@skillrecordings/next-seo', () => ({ArticleJsonLd: () => null}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-mux-player', () => ({
  VideoProvider: ({children}) => <>{children}</>,
  useMuxPlayer: () => ({}),
}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-video-resource', () => ({
  VideoResourceProvider: ({children}) => <>{children}</>,
  useVideoResource: () => ({}),
}))
jest.mock('@skillrecordings/skill-lesson/video/module-progress', () => ({
  ModuleProgressProvider: ({children}) => <>{children}</>,
  useModuleProgress: () => ({}),
}))
jest.mock('@/components/app/layout', () => ({children}) => <>{children}</>)
jest.mock('@skillrecordings/skill-lesson/video/video', () => ({
  Video: () => null,
}))
jest.mock('@skillrecordings/skill-lesson/video/lesson-title', () => ({
  LessonTitle: () => null,
}))
jest.mock('@skillrecordings/skill-lesson/video/video-transcript', () => ({
  VideoTranscript: () => null,
}))
jest.mock(
  '@skillrecordings/skill-lesson/video/module-lesson-list/large-screen-module-lesson-list',
  () => ({LargeScreenModuleLessonList: () => null}),
)
jest.mock(
  '@skillrecordings/skill-lesson/video/module-lesson-list/mobile-module-lesson-list',
  () => ({MobileModuleLessonList: () => null}),
)
jest.mock(
  '@skillrecordings/skill-lesson/video/module-lesson-list/lesson-list',
  () => ({}),
)
jest.mock('@skillrecordings/skill-lesson/video/github-link', () => () => null)
jest.mock(
  '@skillrecordings/skill-lesson/video/lesson-completion-toggle',
  () => () => null,
)
jest.mock('../../public/assets/landing/bg-divider-6.png', () => ({}))
jest.mock('@/components/app/navigation', () => () => null)
jest.mock('@/components/exercise-overlay', () => () => null)
jest.mock('@/components/blocked-overlay', () => ({BlockedOverlay: () => null}))
jest.mock('@/components/book/pro-essentials-banner', () => ({
  ProEssentialsBanner: () => null,
}))
jest.mock('@/certificate/module-certificate', () => () => null)
jest.mock('@/exercise/get-exercise-github-url', () => ({
  getExerciseGitHubUrl: () => ({}),
}))

const preview = {compiledSource: 'the preview'}
const shared = {
  module: {title: 'Module', moduleType: 'workshop', slug: {current: 'module'}},
  section: {title: 'Section', slug: 'section', lessons: []},
}
const lesson = {
  ...shared,
  lesson: {_id: 'exercise', _type: 'exercise', title: 'One', slug: 'one'},
  lessonBodyPreview: preview,
}
const solution = {
  ...shared,
  exerciseId: 'exercise',
  solution: {_key: 'key', _type: 'solution', title: 'One', slug: 'solution'},
  solutionBodyPreview: preview,
}

test.each([
  ['workshop', WorkshopLesson, lesson],
  ['workshop solution', WorkshopSolution, solution],
  ['tutorial', TutorialLesson, lesson],
  ['tutorial solution', TutorialSolution, solution],
  ['bonus', BonusLesson, lesson],
])('a %s page asks for its own text and has a preview', (_n, Page, props) => {
  LessonBody.mockReturnValue(null)
  render(<Page {...props} />)
  expect(LessonBody.mock.calls[0][0]).toEqual({
    exerciseId: 'exercise',
    preview,
  })
})
