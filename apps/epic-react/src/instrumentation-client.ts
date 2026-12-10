import {initBotId} from 'botid/client/core'

initBotId({
  protect: [
    '/api/skill/subscribe/convertkit',
    '/api/skill/subscribe',
    '/api/subscribe-email-course',
  ].map((path) => ({
    path,
    method: 'POST',
    advancedOptions: {checkLevel: 'basic'},
  })),
})
