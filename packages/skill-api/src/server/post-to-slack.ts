import {
  ChatPostMessageResponse,
  MessageAttachment,
  WebClient,
  Block,
} from '@slack/web-api'
import {getSdk, Purchase} from '@skillrecordings/database'
import {SlackConfig} from '../next'
import {FeedbackContext} from '../core/types'
import {PurchaseInfo} from '@skillrecordings/commerce-server'
import {isEmpty} from 'lodash'
import pluralize from 'pluralize'

export type PostToSlackOptions = {
  blocks?: Block[]
  attachments?: MessageAttachment[]
  channel: string
  webClient: WebClient
  icon_emoji?: string
  username?: string
  text?: string
}

export async function postToSlack(
  options: PostToSlackOptions,
): Promise<ChatPostMessageResponse> {
  const {
    webClient,
    attachments,
    channel,
    text,
    icon_emoji = ':robot_face:',
    username = 'Announce Bot',
    blocks,
  } = options
  try {
    return await webClient.chat.postMessage({
      icon_emoji,
      username,
      attachments,
      blocks,
      channel,
      text,
    })
  } catch (e) {
    console.log(e)
    return Promise.reject(e)
  }
}

export async function postFeedbackToSlack(
  feedbackText: string,
  feedbackContext: FeedbackContext = {},
  sender: string,
  config: SlackConfig,
) {
  if (!config.feedback) return false
  const category =
    feedbackContext.category === 'quote requested'
      ? 'Quote request'
      : feedbackContext.category === 'help'
      ? 'Help request'
      : 'Feedback'
  const heading = `${category} from ${sender}`
  const content = [heading, feedbackContext.url, feedbackText]
    .filter(Boolean)
    .join('\n\n')

  try {
    return await new WebClient(config.token).chat.postMessage({
      channel: config.feedback.channelId,
      username: config.feedback.botUsername,
      text: category,
      mrkdwn: false,
      unfurl_links: false,
      unfurl_media: false,
      blocks: [
        {
          type: 'section',
          text: {
            type: 'plain_text',
            text: Array.from(content).slice(0, 3000).join(''),
          },
        },
      ],
    })
  } catch {
    // Slack is a mirror, not the support inbox. Never log the feedback payload.
    return false
  }
}

export async function postRedemptionToSlack(
  email: string,
  productId: string,
  config: SlackConfig,
) {
  const {getProduct} = getSdk()
  const product = await getProduct({
    where: {id: productId},
  })

  if (!config.redeem) return false

  try {
    return await postToSlack({
      webClient: new WebClient(config.token),
      channel: config.redeem.channelId,
      text: `${email} redeemed ${product?.name}`,
      attachments: [
        {
          fallback: `Redeemed by ${email}`,
          text: `${email} redeemed a seat!`,
          color: '#5ceb34',
          title: `Redeemed ${product?.name}`,
        },
      ],
    })
  } catch (e) {
    console.log(e)
    return false
  }
}

export async function postSaleToSlack(
  purchaseInfo: PurchaseInfo,
  purchase: Purchase,
) {
  try {
    if (process.env.SLACK_TOKEN) {
      return await postToSlack({
        webClient: new WebClient(process.env.SLACK_TOKEN),
        channel: process.env.SLACK_ANNOUNCE_CHANNEL_ID,
        text:
          process.env.NODE_ENV === 'production'
            ? `Someone purchased ${purchaseInfo.product.name}`
            : `Someone purchased ${purchaseInfo.product.name} in ${process.env.NODE_ENV}`,
        attachments: [
          {
            fallback: `Sold (${purchaseInfo.quantity}) ${purchaseInfo.product.name}`,
            text: `Somebody (${purchaseInfo.email}) bought ${
              purchaseInfo.quantity
            } ${pluralize('copy', purchaseInfo.quantity)} of ${
              purchaseInfo.product.name
            } for ${`$${purchase.totalAmount}`}${
              isEmpty(purchase.upgradedFromId) ? '' : ' as an upgrade'
            }`,
            color:
              process.env.NODE_ENV === 'production' ? '#eba234' : '#5ceb34',
            title: `Sold (${purchaseInfo.quantity}) ${purchaseInfo.product.name}`,
          },
        ],
      })
    }
  } catch (e) {
    console.log(e)
    return false
  }
}
