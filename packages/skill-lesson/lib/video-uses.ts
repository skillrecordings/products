import groq from 'groq'
import {sanityClient} from '../utils/sanity-client'
import {type VideoResource} from '../schemas/video-resource'
import {type Execute, withCourseDatabase} from './course-database'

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
  /** A Sanity lesson that no module lists, so no page leads to it. */
  isStray?: boolean
  /** A tip or article for staff only, unless it is part of something. */
  isPrivate?: boolean
  /** The use belongs to another copy of the same recording. */
  isCopy?: boolean
}

/** Module types whose lessons are free reading, not something you buy. */
const OPEN_MODULE_TYPES = ['book', 'chapter']

export const isGated = (module: VideoUseModule) =>
  !OPEN_MODULE_TYPES.includes(module.moduleType || '')

/** A stored video, as loaded from Sanity or the course database. */
export type Video = Pick<VideoResource, '_id'> & {muxPlaybackId?: string | null}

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

/** Epic Web's conference pages find a speaker's interview by this slug. */
const CONFERENCE_INTERVIEW_SLUG = 'conf-interview-'

/** Without a module, nothing says who these are for. */
const STRAY_TYPES = ['lesson', 'exercise', 'explainer', 'interview']

const isLive = `!(_id in path('drafts.**') || _id in path('versions.**'))`

const moduleFields = `{
  _id,
  moduleType,
  slug,
  state,
  "lessons": resources[@->._type in ['lesson', 'exercise', 'explainer', 'interview']][0...1]->{_id},
  "sameSlugIds": *[_type == 'module' && ${isLive} && slug.current == ^.slug.current && _id != ^._id]._id
}`

const hasContentQuery = `count(*[_type == 'module' && ${isLive}][0...1]) > 0`

const usesQuery = (isMatch: string, isShownBy: string) => groq`{
  "hasContent": ${hasContentQuery},
  "isConferenceInterview": count(*[
    _type == 'videoResource' && _id == $id
    && string::startsWith(slug.current, '${CONFERENCE_INTERVIEW_SLUG}')
  ]) > 0,
  "lessons": *[
    _type in $lessonTypes
    && ${isLive}
    && ${isMatch}
  ]{
    _id,
    _type,
    visibility,
    state,
    "isDirect": ${isShownBy},
    "solutions": resources[_type == 'solution' && ${isShownBy}]{visibility},
    "modules": *[
      _type == 'module' && ${isLive} && references(^._id) && ^._id in resources[]._ref
    ]${moduleFields},
    "sections": *[
      _type == 'section' && ${isLive} && references(^._id) && ^._id in resources[]._ref
    ]{
      "modules": *[
        _type == 'module' && ${isLive} && references(^._id) && ^._id in resources[]._ref
      ]${moduleFields}
    }
  },
  "interviewModules": *[
    _type == 'module' && ${isLive} && slug.current == $interviewsSlug
  ]${moduleFields}
}`

export const videoUsesQuery = usesQuery(
  'references($id)',
  '$id in resources[]._ref',
)
/** The same about one lesson and its solution, whatever video they show. */
const lessonUsesQuery = usesQuery('_id == $id', 'true')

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

const getSanityUses = async (
  query: string,
  id: string,
): Promise<VideoUse[]> => {
  const {hasContent, isConferenceInterview, lessons, interviewModules} =
    (await sanityClient.fetch(query, {
      id,
      lessonTypes: LESSON_TYPES,
      interviewsSlug: INTERVIEWS_MODULE_SLUG,
    })) as {
      hasContent: boolean
      isConferenceInterview: boolean
      lessons: SanityLesson[]
      interviewModules: VideoUseModule[]
    }
  // A client that may not read a dataset gets empty lists, not an error. Every
  // site has modules, so seeing none says nothing about this video.
  if (!hasContent) throw new Error('Sanity returned no content at all')

  // A speaker's page is as open as a published talk.
  const speakerPage: VideoUse = {
    lesson: {_id: id, _type: 'talk', state: 'published'},
    isSolution: false,
    modules: [],
  }
  const lessonUses = lessons.flatMap((lesson) => {
    const {_id, _type, visibility, state} = lesson
    const modules = uniqueById([
      ...lesson.modules,
      ...lesson.sections.flatMap((section) => section.modules),
      ...(_type === 'interview' ? interviewModules : []),
    ])
    const use = {
      lesson: {_id, _type, visibility, state},
      modules,
      isStray: modules.length === 0 && STRAY_TYPES.includes(_type),
    }

    return [
      ...(lesson.isDirect ? [{...use, isSolution: false}] : []),
      ...(lesson.solutions || []).map((solution) => ({
        ...use,
        isSolution: true,
        solutionVisibility: solution.visibility,
      })),
    ]
  })
  return [...(isConferenceInterview ? [speakerPage] : []), ...lessonUses]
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
const getDatabaseParents = async (execute: Execute, id: string) => {
  const parents = new Map<string, DatabaseResource[]>()
  let level = [id]
  for (let depth = 0; level.length && depth < DATABASE_MAX_DEPTH; depth++) {
    // The database ignores letter case and accents, so other spellings of an
    // id match here. Name each child as its own row does.
    const rows = await execute<DatabaseResource & {childId: string}>(
      `SELECT COALESCE(child.id, crr.resourceId) AS childId,
         parent.id, parent.type, parent.fields
       FROM zEW_ContentResourceResource crr
       JOIN zEW_ContentResource parent ON crr.resourceOfId = parent.id
       LEFT JOIN zEW_ContentResource child ON crr.resourceId = child.id
       WHERE crr.resourceId IN (${level.map(() => '?').join(', ')})
       AND crr.deletedAt IS NULL
       AND parent.deletedAt IS NULL`,
      level,
    )
    level.forEach((childId) => parents.set(childId, []))
    for (const {childId, id: parentId, type, fields} of rows) {
      // Everything the first query finds holds the video we asked about.
      const key = depth === 0 ? id : childId
      const parent = {id: parentId, type, fields: parseFields(fields)}
      parents.set(key, [...(parents.get(key) || []), parent])
    }
    level = Array.from(new Set(rows.map((row) => row.id))).filter(
      (parentId) => !parents.has(parentId),
    )
  }
  return parents
}

/** The first lesson of a tutorial, which is free to watch. */
const getFirstDatabaseLesson = async (execute: Execute, tutorialId: string) => {
  const rows = await execute<{id: string}>(
    `SELECT lesson.id
     FROM zEW_ContentResourceResource sectionLink
     JOIN zEW_ContentResource section ON sectionLink.resourceId = section.id
     JOIN zEW_ContentResourceResource lessonLink
       ON lessonLink.resourceOfId = section.id
     JOIN zEW_ContentResource lesson ON lessonLink.resourceId = lesson.id
     WHERE sectionLink.resourceOfId = ?
     AND section.type = 'section'
     AND lesson.type IN ('post', 'lesson', 'exercise', 'explainer')
     AND sectionLink.deletedAt IS NULL
     AND section.deletedAt IS NULL
     AND lessonLink.deletedAt IS NULL
     AND lesson.deletedAt IS NULL
     ORDER BY sectionLink.position ASC, lessonLink.position ASC
     LIMIT 1`,
    [tutorialId],
  )
  return rows.map(({id}) => ({_id: id}))
}

const readDatabaseUses = async (execute: Execute, id: string) => {
  const parents = await getDatabaseParents(execute, id)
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
    return {
      _id: module.id,
      moduleType: module.type,
      slug: slug && {current: slug},
      state: module.fields.state || null,
      lessons: needsLessons
        ? await getFirstDatabaseLesson(execute, module.id)
        : null,
      sameSlugIds: [],
    }
  }

  const toUses = async (
    lesson: DatabaseResource,
    isSolution: boolean,
  ): Promise<VideoUse[]> => {
    const visibility = lesson.fields.visibility || 'public'
    const isPrivate =
      [lesson.type, lesson.fields.postType].some((type) =>
        ['tip', 'article'].includes(type),
      ) && !['public', 'unlisted'].includes(visibility)
    // Any tip is free to watch, so a private one is a lesson here. In a
    // workshop, that lets in the people who bought it. In a tutorial it is as
    // open as the lessons around it.
    const isTip =
      !isPrivate && (lesson.type === 'tip' || lesson.fields.postType === 'tip')
    const use = {
      isSolution,
      lesson: {
        _id: lesson.id,
        _type: isTip
          ? 'tip'
          : isPrivate || lesson.type === 'post'
          ? 'lesson'
          : lesson.type,
        state: lesson.fields.state,
      },
    }
    const modules = modulesAbove(lesson.id)
    if (modules.length === 0) return [{...use, modules: [], isPrivate}]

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

  return {parentsOf, toUses}
}

const getDatabaseUses = async (
  execute: Execute,
  id: string,
): Promise<VideoUse[]> => {
  const {parentsOf, toUses} = await readDatabaseUses(execute, id)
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

const getDatabaseLessonUses = async (
  execute: Execute,
  id: string,
): Promise<VideoUse[]> => {
  const [row] = await execute<DatabaseResource>(
    `SELECT id, type, fields FROM zEW_ContentResource
     WHERE id = ?
     AND deletedAt IS NULL`,
    [id],
  )
  if (!row || !DATABASE_LESSON_TYPES.includes(row.type)) return []

  // By the id the row has, which may be spelled differently.
  const {toUses} = await readDatabaseUses(execute, row.id)
  const lesson = {...row, fields: parseFields(row.fields)}
  return [...(await toUses(lesson, false)), ...(await toUses(lesson, true))]
}

/** Every stored video that is this recording. */
const getSanityCopies = async (playbackId: string): Promise<string[]> => {
  const {hasContent, copyIds} = await sanityClient.fetch(
    groq`{
      "hasContent": ${hasContentQuery},
      "copyIds": *[_type == 'videoResource' && ${isLive} && muxAsset.muxPlaybackId == $playbackId]._id
    }`,
    {playbackId},
  )
  if (!hasContent) throw new Error('Sanity returned no content at all')
  return copyIds
}

const getDatabaseCopies = async (execute: Execute, playbackId: string) => {
  const rows = await execute<{id: string}>(
    `SELECT id FROM zEW_ContentResource
     WHERE type = 'videoResource'
     AND deletedAt IS NULL
     AND JSON_EXTRACT(fields, "$.muxPlaybackId") = ?`,
    [playbackId],
  )
  return rows.map(({id}) => id)
}

const hasDatabase = () => Boolean(process.env.COURSE_BUILDER_DATABASE_URL)

/** What these lookups found together, and whether they all worked. */
const settle = async <T>(lookups: Promise<T[]>[]) => {
  const results = await Promise.allSettled(lookups)
  for (const result of results) {
    if (result.status === 'rejected') {
      console.error('[getVideoUses] lookup failed:', result.reason)
    }
  }
  return {
    found: results.flatMap((result) =>
      result.status === 'fulfilled' ? result.value : [],
    ),
    complete: results.every((result) => result.status === 'fulfilled'),
  }
}

const getUsesOf = (id: string) =>
  settle([
    getSanityUses(videoUsesQuery, id),
    ...(hasDatabase()
      ? [withCourseDatabase((execute) => getDatabaseUses(execute, id))]
      : []),
  ])

const loadVideoUses = async ({
  _id,
  muxPlaybackId,
}: Video): Promise<VideoUses> => {
  const [own, sanityCopies] = await Promise.all([
    getUsesOf(_id),
    settle(muxPlaybackId ? [getSanityCopies(muxPlaybackId)] : []),
  ])
  // Finding a recording in the course database reads every video there, so
  // ask only when no page shows this one.
  const isShown = own.found.some((use) => !use.isStray)
  const databaseCopies = await settle(
    muxPlaybackId && hasDatabase() && !isShown
      ? [
          withCourseDatabase((execute) =>
            getDatabaseCopies(execute, muxPlaybackId),
          ),
        ]
      : [],
  )
  const copyIds = new Set([...sanityCopies.found, ...databaseCopies.found])
  copyIds.delete(_id)
  const copies = await Promise.all(Array.from(copyIds).map(getUsesOf))

  return {
    uses: [
      ...own.found,
      ...copies.flatMap(({found}) =>
        found.map((use) => ({...use, isCopy: true})),
      ),
    ],
    complete: [own, sanityCopies, databaseCopies, ...copies].every(
      (lookup) => lookup.complete,
    ),
  }
}

const loadLessonUses = async (id: string): Promise<VideoUses> => {
  const {found, complete} = await settle([
    getSanityUses(lessonUsesQuery, id),
    ...(hasDatabase()
      ? [withCourseDatabase((execute) => getDatabaseLessonUses(execute, id))]
      : []),
  ])
  return {uses: found, complete}
}

const CACHE_TTL_MS = 60 * 1000
const CACHE_MAX_ENTRIES = 1000
const cache = new Map<string, {expiresAt: number; uses: Promise<VideoUses>}>()

export const clearVideoUsesCache = () => cache.clear()

/**
 * The answer is about the content, not the viewer, so it is safe to remember
 * for a minute.
 */
const remember = async (
  key: string,
  load: () => Promise<VideoUses>,
): Promise<VideoUses> => {
  const cached = cache.get(key)
  if (cached && cached.expiresAt > Date.now()) return await cached.uses

  const uses = load()
  cache.delete(key)
  cache.set(key, {expiresAt: Date.now() + CACHE_TTL_MS, uses})
  if (cache.size > CACHE_MAX_ENTRIES) {
    cache.delete(cache.keys().next().value as string)
  }

  const result = await uses
  // Don't remember a lookup that only half worked.
  if (!result.complete && cache.get(key)?.uses === uses) cache.delete(key)
  return result
}

/**
 * Every lesson, solution, tip and talk that shows this video or another copy
 * of it. Pass a video that was loaded, never an id as a caller typed it.
 */
export const getVideoUses = async (video: Video): Promise<VideoUses> =>
  await remember(`${video._id} ${video.muxPlaybackId}`, () =>
    loadVideoUses(video),
  )

/**
 * The modules that hold this lesson, once for the lesson and once for its
 * solution. Pass the id of a lesson that was loaded.
 */
export const getLessonUses = async (id: string): Promise<VideoUses> =>
  await remember(`lesson ${id}`, () => loadLessonUses(id))
