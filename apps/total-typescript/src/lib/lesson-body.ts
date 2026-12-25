import serializeMDX from '@skillrecordings/skill-lesson/markdown/serialize-mdx'
import pick from 'lodash/pick'
import truncateMarkdown from 'markdown-truncate'
import {type Exercise} from './exercises'

const theme = 'dark-plus'
const PREVIEW_LENGTH = 300

export const serializeBody = (body: string) =>
  serializeMDX(body, {
    syntaxHighlighterOptions: {theme, showCopyButton: true},
  })

/** Cuts between blocks of Markdown. */
const truncate = (text: string): string =>
  truncateMarkdown(text, {limit: PREVIEW_LENGTH, ellipsis: false})

/** Cuts by characters, wherever that falls. Bonus pages do. */
export const cut = (text: string) => text.substring(0, PREVIEW_LENGTH)

/** The start of a lesson's text, or null when it has none. */
export const serializeBodyPreview = async (body: unknown, shorten = truncate) =>
  typeof body === 'string'
    ? await serializeMDX(shorten(body), {syntaxHighlighterOptions: {theme}})
    : null

/**
 * What a page needs to know about its lesson or solution. The text isn't part
 * of it: a page gets the preview, and `LessonBody` asks for the rest.
 */
export const getPageLesson = (
  lesson: Exercise | NonNullable<Exercise['solution']>,
) =>
  pick(lesson, [
    '_id',
    '_key',
    '_type',
    '_updatedAt',
    'title',
    'description',
    'slug',
  ])
