import {NextApiRequest, NextApiResponse} from 'next'
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import {canViewVideo} from '@skillrecordings/skill-lesson/lib/video-access'
import {getViewer} from '@skillrecordings/skill-lesson/lib/viewer'
import groq from 'groq'
import {isDraftId} from '@skillrecordings/skill-lesson/utils/draft-id'
import {isSignedSrtRequest} from 'lib/srt-url'

const videoSrt = async (req: NextApiRequest, res: NextApiResponse) => {
  if (req.method === 'GET') {
    const videoResourceId = req.query.id as string
    res.setHeader('Cache-Control', 'private, no-store')

    const videoResource =
      !isDraftId(videoResourceId) &&
      (await sanityClient.fetch(
        groq`*[_type in ['videoResource'] && _id == $id][0]`,
        {id: videoResourceId},
      ))
    if (!videoResource) {
      return res.status(404).end()
    }

    const isAllowed =
      isSignedSrtRequest(videoResource._id, req.query) ||
      (await canViewVideo(await getViewer(req), {
        _id: videoResource._id,
        muxPlaybackId: videoResource.muxAsset?.muxPlaybackId,
      }))
    if (!isAllowed) {
      return res.status(403).end()
    }

    res.send(
      videoResource?.transcript?.srt
        ? videoResource.transcript.srt
        : videoResource?.castingwords?.srt,
    )
  } else {
    res.status(200).end()
  }
}

export default videoSrt
