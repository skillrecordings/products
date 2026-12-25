type Listed = {_id?: string; slug?: unknown}
type ModuleWithLessons = {
  sections?: (Listed & {lessons?: Listed[] | null})[] | null
  lessons?: Listed[] | null
} | null

/**
 * The ids of the section and lesson a module lists under these slugs. Another
 * module can hold a lesson or a section with the same slug, so a page that
 * goes by slug alone can load the wrong one.
 */
export const findInModule = (
  module: ModuleWithLessons | undefined,
  slugs: {section?: string; lesson?: string},
): {sectionId?: string; lessonId?: string} => {
  const sections = module?.sections || []
  const section = sections.find(({slug}) => slug && slug === slugs.section)
  const lessons = [section, module, ...sections].flatMap(
    (parent) => parent?.lessons || [],
  )
  return {
    sectionId: section?._id,
    lessonId: lessons.find(({slug}) => slug && slug === slugs.lesson)?._id,
  }
}
