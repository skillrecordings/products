import {PortableText} from '@portabletext/react'
import {take} from 'lodash'
import Link from 'next/link'
import {portableTextComponents} from '../portable-text'
import {useMuxPlayer} from '../hooks/use-mux-player'
import {useLesson} from '../hooks/use-lesson'
import {MDXRemoteProps, MDXRemoteSerializeResult} from 'next-mdx-remote'
import MDX from '../markdown/mdx'
import {cn} from '../utils/cn'
import {Lesson} from '../schemas/lesson'
import {Button} from '@skillrecordings/ui'

export const LessonDescription: React.FC<{
  lessonMDXBody?: MDXRemoteSerializeResult
  lessonBodyPreview?: MDXRemoteSerializeResult
  /** For a page that fetches the body. The preview stays up until it's ready. */
  lessonBodyStatus?: 'loading' | 'failed' | 'ready'
  onRetryLessonBody?: () => unknown
  productName: string
  loadingIndicator: React.ReactElement
  mdxComponents?: MDXRemoteProps['components']
  className?: string
  loadingRenderer?: (lesson: Lesson) => JSX.Element
  proCtaRenderer?: (lesson: Lesson, productName?: string) => JSX.Element
}> = ({
  productName,
  loadingIndicator,
  loadingRenderer = (lesson) => {
    return (
      <div role="status">
        {new Array(6).fill(0).map((_, index) => (
          <div key={index} />
        ))}
        <span className="sr-only">Loading {lesson._type}</span>
      </div>
    )
  },
  proCtaRenderer = (lesson, productName) => {
    return (
      <p>
        This {lesson._type} is part of <Link href={'/buy'}>{productName}</Link>{' '}
        and can be unlocked immediately after purchase. Already purchased?{' '}
        <Link href="/login">Log in here.</Link>
      </p>
    )
  },
  lessonMDXBody,
  lessonBodyPreview,
  lessonBodyStatus = 'ready',
  onRetryLessonBody,
  mdxComponents = {},
  className,
}) => {
  const {canShowVideo, loadingUserStatus} = useMuxPlayer()
  const {lesson, module} = useLesson()
  const {body} = lesson

  const isReady = lessonBodyStatus === 'ready'
  const isFailed = lessonBodyStatus === 'failed'
  const isLoading =
    lessonBodyStatus === 'loading' ||
    (!canShowVideo && loadingUserStatus && !isFailed)

  const canShowBody = canShowVideo && isReady
  const displayedBody = canShowBody ? body : take(body, 3)
  const mdx = canShowBody ? lessonMDXBody : lessonBodyPreview

  return (
    <div data-lesson-description="">
      <div
        data-content=""
        className={cn(className)}
        data-content-visible={canShowBody.toString()}
      >
        {lessonMDXBody || lessonBodyPreview ? (
          <MDX
            contents={mdx as MDXRemoteSerializeResult}
            components={mdxComponents}
          />
        ) : (
          <PortableText
            value={displayedBody}
            components={portableTextComponents({loadingIndicator})}
          />
        )}
      </div>
      {isLoading && loadingRenderer(lesson)}
      {isFailed && (
        <div data-cta="" role="alert" className="flex-wrap gap-4">
          <p>We couldn't load the rest of this {lesson._type}.</p>
          <Button type="button" onClick={() => onRetryLessonBody?.()}>
            Try again
          </Button>
        </div>
      )}
      {!canShowVideo && !isLoading && !isFailed && (
        <div data-cta="">
          {module.moduleType === 'workshop' ? (
            proCtaRenderer(lesson, productName)
          ) : (
            <p>Subscribe to unlock this {lesson._type}.</p>
          )}
        </div>
      )}
    </div>
  )
}
