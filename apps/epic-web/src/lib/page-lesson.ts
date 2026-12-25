import pick from 'lodash/pick'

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
