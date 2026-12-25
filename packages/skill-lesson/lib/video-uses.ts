import groq from 'groq'
import * as mysql from 'mysql2/promise'
import {getModule} from './modules'
import {sanityClient} from '../utils/sanity-client'

/** A module that holds a lesson, in the shape the ability rules read. */
export type VideoUseModule = {
  _id: string
  moduleType: string | null
  slug: {current: string} | null
  state: string | null
  /** Only the first lesson matters here: it is free to watch. */
  lessons: {_id: string}[] | null
  /** Other modules with this slug. A page looks its module up by slug. */
  sameSlugIds: string[]
}

/** One lesson, tip or talk that shows a video, or whose solution does. */
export type VideoUse = {
  lesson: {
    _id: string
    _type: string
    visibility?: string | null
    state?: string | null
  }
  isSolution: boolean
  solutionVisibility?: string | null
  modules: VideoUseModule[]
}

export type VideoUses = {
  uses: VideoUse[]
  /** False when one of the content stores could not be read. */
  complete: boolean
}

const LESSON_TYPES = [
  'lesson',
  'exercise',
  'explainer',
  'interview',
  'tip',
  'talk',
]

/**
 * Testing JavaScript shows every interview under this module, whether or not
 * the module lists it.
 */
const INTERVIEWS_MODULE_SLUG = 'expert-interviews-module'

const moduleFields = `{
  _id,
  moduleType,
  slug,
  state,
  "lessons": resources[@->._type in ['lesson', 'exercise', 'explainer', 'interview']][0...1]->{_id},
  "sameSlugIds": *[_type == 'module' && !(_id in path('drafts.**')) && slug.current == ^.slug.current && _id != ^._id]._id
}`

export const videoUsesQuery = groq`{
  "lessons": *[
    _type in $lessonTypes
    && !(_id in path('drafts.**'))
    && references($id)
  ]{
    _id,
    _type,
    visibility,
    state,
    "isDirect": $id in resources[]._ref,
    "solutions": resources[_type == 'solution' && $id in resources[]._ref]{visibility},
    "modules": *[
      _type == 'module' && !(_id in path('drafts.**')) && references(^._id) && ^._id in resources[]._ref
    ]${moduleFields},
    "sections": *[
      _type == 'section' && !(_id in path('drafts.**')) && references(^._id) && ^._id in resources[]._ref
    ]{
      "modules": *[
        _type == 'module' && !(_id in path('drafts.**')) && references(^._id) && ^._id in resources[]._ref
      ]${moduleFields}
    }
  },
  "interviewModules": *[
    _type == 'module' && !(_id in path('drafts.**')) && slug.current == $interviewsSlug
  ]${moduleFields}
}`

type SanityLesson = {
  _id: string
  _type: string
  visibility: string | null
  state: string | null
  isDirect: boolean | null
  solutions: {visibility: string | null}[] | null
  modules: VideoUseModule[]
  sections: {modules: VideoUseModule[]}[]
}

const uniqueById = (modules: VideoUseModule[]) =>
  Array.from(new Map(modules.map((module) => [module._id, module])).values())

const getSanityUses = async (id: string): Promise<VideoUse[]> => {
  const {lessons, interviewModules} = (await sanityClient.fetch(
    videoUsesQuery,
    {
      id,
      lessonTypes: LESSON_TYPES,
      interviewsSlug: INTERVIEWS_MODULE_SLUG,
    },
  )) as {lessons: SanityLesson[]; interviewModules: VideoUseModule[]}

  return lessons.flatMap((lesson) => {
    const {_id, _type, visibility, state} = lesson
    let modules = uniqueById([
      ...lesson.modules,
      ...lesson.sections.flatMap((section) => section.modules),
    ])
    if (_type === 'interview' && modules.length === 0) {
      modules = interviewModules
    }
    const use = {lesson: {_id, _type, visibility, state}, modules}

    return [
      ...(lesson.isDirect ? [{...use, isSolution: false}] : []),
      ...(lesson.solutions || []).map((solution) => ({
        ...use,
        isSolution: true,
        solutionVisibility: solution.visibility,
      })),
    ]
  })
}

type DatabaseResource = {id: string; type: string; fields: any}

const DATABASE_LESSON_TYPES = [
  'post',
  'lesson',
  'exercise',
  'explainer',
  'interview',
  'tip',
  'talk',
  'article',
]
/** Groups of posts. They don't put a price on what they hold. */
const DATABASE_OPEN_GROUP_TYPES = ['list', 'videoResource']
const DATABASE_MAX_DEPTH = 6

const parseFields = (fields: unknown) =>
  (typeof fields === 'string' ? JSON.parse(fields) : fields) || {}

/** Every resource above `id`, keyed by the child it holds. */
const getDatabaseParents = async (id: string) => {
  const parents = new Map<string, DatabaseResource[]>()
  const connection = await mysql.createConnection({
    uri: process.env.COURSE_BUILDER_DATABASE_URL,
  })
  try {
    let level = [id]
    for (let depth = 0; level.length && depth < DATABASE_MAX_DEPTH; depth++) {
      const [result] = await connection.execute(
        `SELECT crr.resourceId AS childId, parent.id, parent.type, parent.fields
         FROM zEW_ContentResourceResource crr
         JOIN zEW_ContentResource parent ON crr.resourceOfId = parent.id
         WHERE crr.resourceId IN (${level.map(() => '?').join(', ')})
         AND crr.deletedAt IS NULL
         AND parent.deletedAt IS NULL`,
        level,
      )
      const rows = result as (DatabaseResource & {childId: string})[]
      level.forEach((childId) => parents.set(childId, []))
      for (const {childId, id, type, fields} of rows) {
        parents.get(childId)?.push({id, type, fields: parseFields(fields)})
      }
      level = Array.from(new Set(rows.map((row) => row.id))).filter(
        (parentId) => !parents.has(parentId),
      )
    }
  } finally {
    await connection.end()
  }
  return parents
}

const getDatabaseUses = async (id: string): Promise<VideoUse[]> => {
  const parents = await getDatabaseParents(id)
  const parentsOf = (childId: string) => parents.get(childId) || []

  const modulesAbove = (
    childId: string,
    seen = new Set<string>(),
  ): DatabaseResource[] =>
    parentsOf(childId).flatMap((parent) => {
      if (seen.has(parent.id)) return []
      seen.add(parent.id)
      if (DATABASE_OPEN_GROUP_TYPES.includes(parent.type)) return []
      return parent.type === 'section' ||
        DATABASE_LESSON_TYPES.includes(parent.type)
        ? modulesAbove(parent.id, seen)
        : [parent]
    })

  const toModule = async (
    module: DatabaseResource,
    needsLessons: boolean,
  ): Promise<VideoUseModule> => {
    const slug = module.fields.slug || null
    let lessons: {_id: string}[] | null = null
    if (needsLessons) {
      const tutorial = await getModule(slug)
      if (tutorial?._id !== module.id) {
        throw new Error('The tutorial for this video could not be read')
      }
      lessons = tutorial.lessons
    }
    return {
      _id: module.id,
      moduleType: module.type,
      slug: slug && {current: slug},
      state: module.fields.state || null,
      lessons,
      sameSlugIds: [],
    }
  }

  const toUses = async (
    lesson: DatabaseResource,
    isSolution: boolean,
  ): Promise<VideoUse[]> => {
    const isTip = lesson.type === 'tip' || lesson.fields.postType === 'tip'
    const visibility = lesson.fields.visibility || 'public'
    const use = {
      isSolution,
      lesson: {
        _id: lesson.id,
        _type: isTip ? 'tip' : lesson.type === 'post' ? 'lesson' : lesson.type,
        state: lesson.fields.state,
      },
    }
    const modules = modulesAbove(lesson.id)
    if (modules.length === 0) return [{...use, modules: []}]

    return await Promise.all(
      modules.map(async (module) => {
        // A tutorial treats a lesson as free unless it says otherwise. In
        // anything sold, `public` says who can find a lesson, not who can
        // watch it.
        const isTutorial = module.type === 'tutorial'
        return {
          ...use,
          lesson: {...use.lesson, visibility: isTutorial ? visibility : null},
          modules: [
            await toModule(module, isTutorial && visibility !== 'public'),
          ],
        }
      }),
    )
  }

  const uses = await Promise.all(
    parentsOf(id).flatMap((parent) => {
      if (parent.type === 'solution') {
        return parentsOf(parent.id).map((lesson) => toUses(lesson, true))
      }
      return DATABASE_LESSON_TYPES.includes(parent.type)
        ? [toUses(parent, false)]
        : []
    }),
  )
  return uses.flat()
}

const loadVideoUses = async (id: string): Promise<VideoUses> => {
  const lookups = await Promise.allSettled([
    getSanityUses(id),
    ...(process.env.COURSE_BUILDER_DATABASE_URL ? [getDatabaseUses(id)] : []),
  ])
  for (const lookup of lookups) {
    if (lookup.status === 'rejected') {
      console.error('[getVideoUses] lookup failed:', lookup.reason)
    }
  }
  return {
    uses: lookups.flatMap((lookup) =>
      lookup.status === 'fulfilled' ? lookup.value : [],
    ),
    complete: lookups.every((lookup) => lookup.status === 'fulfilled'),
  }
}

const CACHE_TTL_MS = 60 * 1000
const CACHE_MAX_ENTRIES = 1000
const cache = new Map<string, {expiresAt: number; uses: Promise<VideoUses>}>()

export const clearVideoUsesCache = () => cache.clear()

/**
 * Every lesson, solution, tip and talk that shows this video. The answer is
 * about the content, not the viewer, so it is safe to remember for a minute.
 */
export const getVideoUses = async (id: string): Promise<VideoUses> => {
  const cached = cache.get(id)
  if (cached && cached.expiresAt > Date.now()) return await cached.uses

  const uses = loadVideoUses(id)
  cache.delete(id)
  cache.set(id, {expiresAt: Date.now() + CACHE_TTL_MS, uses})
  if (cache.size > CACHE_MAX_ENTRIES) {
    cache.delete(cache.keys().next().value as string)
  }

  const result = await uses
  // Don't remember a lookup that only half worked.
  if (!result.complete && cache.get(id)?.uses === uses) cache.delete(id)
  return result
}
