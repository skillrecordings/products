/** @jest-environment node */
import {createRequire} from 'module'
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import {getStaticProps as getLessonProps} from '@/pages/lessons/[lesson]'
import {getStaticProps as getInterviewProps} from '@/pages/interviews/[interview]'

const {evaluate, parse} = createRequire(
  require.resolve('@skillrecordings/skill-lesson/utils/sanity-client'),
)('groq-js')

jest.mock('@skillrecordings/skill-lesson/utils/sanity-client', () => ({
  sanityClient: {fetch: jest.fn()},
}))
jest.mock('@/components/layout', () => () => null)
jest.mock('@/templates/lesson-template', () => () => null)
jest.mock('@/templates/interview-template', () => () => null)
jest.mock('@skillrecordings/skill-lesson/hooks/use-video-resource', () => ({}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-lesson', () => ({}))

const ref = (_ref) => ({_type: 'reference', _ref})
const slug = (current) => ({current})
const doc = (_id, _type, fields) => ({
  _id,
  _type,
  title: _id,
  description: 'About it',
  slug: slug(_id),
  _updatedAt: '2024-01-01T00:00:00Z',
  ...fields,
})
const dataset = [
  doc('video', 'videoResource', {
    duration: 60,
    castingwords: {transcript: 'spoken words'},
  }),
  doc('lesson', 'explainer', {body: 'the text', resources: [ref('video')]}),
  doc('interview', 'interview', {
    resources: [ref('video')],
    portraits: {
      image1: {_type: 'externalImage', alt: '', url: ''},
    },
  }),
  doc('section', 'section', {resources: [ref('lesson')]}),
  doc('playlist', 'module', {
    moduleType: 'workshop',
    resources: [ref('section')],
  }),
  doc('interviews', 'module', {slug: slug('expert-interviews-module')}),
]

beforeEach(() => {
  jest
    .mocked(sanityClient.fetch)
    .mockImplementation(async (query, params = {}) =>
      (await evaluate(parse(query, {params}), {dataset, params})).get(),
    )
})

test('a lesson page leaves the transcript to the video request', async () => {
  const {props} = await getLessonProps({params: {lesson: 'lesson'}})
  expect(props.videoResourceId).toBe('video')
  expect(props.lesson).toMatchObject({
    _id: 'lesson',
    body: 'the text',
    durationInSeconds: 60,
    module: {slug: slug('playlist')},
  })
  expect(JSON.stringify(props)).not.toMatch(/transcript|spoken words/)
})

test('so does an interview page', async () => {
  const {props} = await getInterviewProps({params: {interview: 'interview'}})
  expect(props.videoResourceId).toBe('video')
  expect(JSON.stringify(props)).not.toMatch(/transcript|spoken words/)
})
