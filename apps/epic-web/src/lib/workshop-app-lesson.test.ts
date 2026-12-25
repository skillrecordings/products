/** @jest-environment node */
import {getSdk} from '@skillrecordings/database'
import {getLesson} from '@skillrecordings/skill-lesson/lib/lesson-resource'
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import {getWorkshopAppLesson} from './workshop-app-lesson'

jest.mock('@skillrecordings/database', () => ({getSdk: jest.fn()}))
jest.mock('@skillrecordings/skill-lesson/lib/lesson-resource', () => ({
  getLesson: jest.fn(),
}))
jest.mock('@skillrecordings/skill-lesson/utils/sanity-client', () => ({
  sanityClient: {fetch: jest.fn()},
}))

const lesson = (_id: string, ...inSections: string[]) => ({
  _id,
  modules: [{lessonIds: ['section'], sectionLessonIds: [_id, ...inSections]}],
})
const withSlug = sanityClient.fetch as jest.Mock
const progress = jest.fn()
beforeEach(() => {
  jest
    .mocked(getLesson)
    .mockImplementation(async (_slug, id) => ({_id: id || 'first'} as any))
  jest.mocked(getSdk).mockReturnValue({
    getLessonProgressForUser: progress,
  } as any)
  withSlug.mockResolvedValue([
    lesson('a-outro', 'a-1'),
    lesson('b-outro', 'b-1'),
  ])
  jest.spyOn(console, 'error').mockImplementation(() => {})
})
const savesTo = async (...lessonIds: string[]) => {
  progress.mockResolvedValue(lessonIds.map((lessonId) => ({lessonId})))
  return (await getWorkshopAppLesson('outro', 'user'))._id
}

it('takes the lesson from the workshop they used last', async () => {
  expect(await savesTo('b-1', 'a-1')).toBe('b-outro')
  expect(await savesTo('elsewhere', 'a-1', 'b-1')).toBe('a-outro')
})

it('ignores where these lessons were saved before', async () => {
  expect(await savesTo('a-outro', 'b-1')).toBe('b-outro')
})

const unticks = async (
  ...progressRows: {lessonId: string; completedAt: Date | null}[]
) => {
  progress.mockResolvedValue(progressRows)
  const found = await getWorkshopAppLesson('outro', 'user', {isUnticking: true})
  return found._id
}
const tick = (lessonId: string) => ({lessonId, completedAt: new Date()})

it('unticks the one that is ticked, whatever they used last', async () => {
  expect(await unticks(tick('b-1'), tick('a-outro'))).toBe('a-outro')
  expect(
    await unticks(
      tick('b-1'),
      {lessonId: 'b-outro', completedAt: null},
      tick('a-outro'),
    ),
  ).toBe('a-outro')
})

it('unticks in the workshop they used last when both are ticked', async () => {
  expect(await unticks(tick('a-outro'), tick('b-1'), tick('b-outro'))).toBe(
    'b-outro',
  )
})

it('unticks the newest when nothing else tells them apart', async () => {
  expect(await unticks(tick('b-outro'), tick('a-outro'))).toBe('b-outro')
  expect(await unticks(tick('b-1'))).toBe('first')
})

it('finds a tick on a lesson that no workshop lists any more', async () => {
  withSlug.mockResolvedValue([lesson('only'), {_id: 'in-none', modules: []}])
  expect(await unticks(tick('in-none'))).toBe('in-none')
})

it('goes by slug when nothing tells them apart', async () => {
  expect(await savesTo()).toBe('first')
  expect(await savesTo('elsewhere')).toBe('first')
})

it('asks for no progress when one lesson has the slug', async () => {
  withSlug.mockResolvedValue([lesson('only'), {_id: 'in-none', modules: []}])
  progress.mockClear()
  expect((await getWorkshopAppLesson('outro', 'user'))._id).toBe('first')
  expect(progress).not.toHaveBeenCalled()
})

it('still saves when it cannot tell', async () => {
  withSlug.mockRejectedValue(new Error('down'))
  expect(await savesTo('b-1')).toBe('first')
})
