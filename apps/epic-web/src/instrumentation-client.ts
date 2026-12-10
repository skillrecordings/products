import {initBotId} from 'botid/client/core'

initBotId({
  protect: ['/api/skill/subscribe/convertkit', '/api/skill/subscribe'].map(
    (path) => ({
      path,
      method: 'POST',
      advancedOptions: {checkLevel: 'basic'},
    }),
  ),
})
