import serializeMDX from '@skillrecordings/skill-lesson/markdown/serialize-mdx'
import pick from 'lodash/pick'

const theme = 'material-palenight'
const PREVIEW_LENGTH = 300

export const serializeBody = (body: string) =>
  serializeMDX(body, {
    syntaxHighlighterOptions: {theme, showCopyButton: true},
  })

/** The start of a lesson's text, or null when it has none. */
export const serializeBodyPreview = async (body: unknown) =>
  typeof body === 'string'
    ? await serializeMDX(body.substring(0, PREVIEW_LENGTH), {
        syntaxHighlighterOptions: {theme},
      })
    : null

type PageLesson = {
  _id?: string
  _key?: string
  _type: string
  _updatedAt?: string
  title: string
  description?: string | null
  slug: string
}

/**
 * What a page needs to know about its lesson or solution. The text isn't part
 * of it: a page gets the preview, and `LessonBody` asks for the rest.
 */
export const getPageLesson = (lesson: PageLesson) =>
  pick(lesson, [
    '_id',
    '_key',
    '_type',
    '_updatedAt',
    'title',
    'description',
    'slug',
  ])
