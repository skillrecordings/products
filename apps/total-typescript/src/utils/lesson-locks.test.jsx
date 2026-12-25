import * as React from 'react'
import {render, screen} from '@testing-library/react'
import {trpcSkillLessons} from '@skillrecordings/skill-lesson/utils/trpc-skill-lessons'
import * as Collection from '@skillrecordings/skill-lesson/video/collection'
import ModuleNavigator from '@skillrecordings/skill-lesson/video/module-navigator'

jest.mock('@skillrecordings/skill-lesson/utils/trpc-skill-lessons', () => ({
  trpcSkillLessons: {
    modules: {rules: {useQuery: jest.fn()}},
    moduleProgress: {
      bySlug: {useQuery: () => ({data: undefined, status: 'success'})},
    },
  },
}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-lesson', () => ({
  useLesson: () => ({}),
}))
jest.mock('@skillrecordings/skill-lesson/video/module-progress', () => ({
  useModuleProgress: () => undefined,
}))
jest.mock('@skillrecordings/skill-lesson/utils/analytics', () => ({}))
jest.mock('next/router', () => ({
  useRouter: () => ({route: '/workshops/[module]', query: {}}),
}))

const workshop = {
  moduleType: 'workshop',
  slug: {current: 'workshop'},
  lessons: [{_id: 'one', _type: 'exercise', slug: 'one', title: 'First'}],
}
const lists = {
  'course page list': () => (
    <Collection.Root module={workshop}>
      <Collection.Lessons>
        <Collection.Lesson />
      </Collection.Lessons>
    </Collection.Root>
  ),
  'lesson page list': () => <ModuleNavigator module={workshop} />,
}

describe.each(Object.entries(lists))('%s', (_name, List) => {
  test.each([
    ['locks a lesson when the rules say no', 'success', [], 1],
    ['shows no lock when the rules failed', 'error', undefined, 0],
    ['shows no lock while the rules load', 'loading', undefined, 0],
    [
      'shows no lock to someone who can watch',
      'success',
      [{action: 'view', subject: 'Content'}],
      0,
    ],
  ])('%s', (_name, status, data, locks) => {
    jest
      .mocked(trpcSkillLessons.modules.rules.useQuery)
      .mockReturnValue({status, data})
    const {container} = render(<List />)
    expect(screen.getByText('First')).toBeTruthy()
    expect(container.querySelectorAll('[data-lock-icon]')).toHaveLength(locks)
  })
})
