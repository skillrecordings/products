import SkillRecordings, {
  SkillRecordingsOptions,
} from '@skillrecordings/skill-api'
// import {nextAuthOptions} from '../auth/[...nextauth]'

export const skillOptions: SkillRecordingsOptions = {
  subscribeSite: 'badass-turbo',
  site: {
    title: process.env.NEXT_PUBLIC_SITE_TITLE,
    supportEmail: process.env.NEXT_PUBLIC_SUPPORT_EMAIL as string,
  },
  // nextAuthOptions,
}

export default SkillRecordings(skillOptions)

/**
 * bodyParser MUST be false to handle webhooks
 */
export const config = {
  api: {
    bodyParser: false,
  },
}
