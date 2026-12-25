import * as React from 'react'
import {type ViewerVideoResource} from '../schemas/video-resource'
import {trpcSkillLessons} from '../utils/trpc-skill-lessons'

type VideoResourceContextType = {
  videoResource?: ViewerVideoResource
  loadingVideoResource: boolean
  /** The request failed, which says nothing about access. */
  videoResourceFailed: boolean
  refetchingVideoResource: boolean
  refetchVideoResource: () => Promise<unknown>
  videoResourceId: string
}

export const VideoResourceContext = React.createContext(
  {} as VideoResourceContextType,
)

type VideoResourceProviderProps = {
  videoResourceId: string
  children: React.ReactNode
}

export const VideoResourceProvider: React.FC<VideoResourceProviderProps> = ({
  videoResourceId,
  children,
}) => {
  const {
    data: videoResource,
    status,
    isRefetching,
    refetch,
  } = trpcSkillLessons.videoResource.byId.useQuery(
    {id: videoResourceId},
    {
      refetchOnWindowFocus: false,
    },
  )

  const context = {
    videoResourceId,
    videoResource,
    loadingVideoResource: status === 'loading',
    videoResourceFailed: status === 'error',
    refetchingVideoResource: isRefetching,
    refetchVideoResource: refetch,
  }
  return (
    <VideoResourceContext.Provider value={context}>
      {children}
    </VideoResourceContext.Provider>
  )
}

export const useVideoResource = () => {
  return React.useContext(VideoResourceContext)
}
