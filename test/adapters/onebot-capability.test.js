import { test } from 'node:test'
import assert from 'node:assert/strict'
import { OneBotBot } from '../../packages/adapters/onebot/src/index.ts'

function makeBot(actions) {
  return new OneBotBot({
    id: 'adapter-onebot',
    selfId: '787192042',
    isConnected: () => true,
    call: async (action) => (action === 'get_supported_actions' ? actions : undefined),
  })
}

test('能力收敛：网关不支持 send_poke 时不暴露戳一戳（微信就是这种）', async () => {
  const bot = makeBot(['send_private_msg', 'get_friend_list', 'get_moments'])
  bot.markOnline()
  await bot.discoverNativeActions()
  assert.equal(bot.replyElements['onebot:poke'], undefined)
  assert.equal(bot.replyElements.poke, undefined)
})

test('能力收敛：网关支持 send_poke 时保留（QQ 系网关）', async () => {
  const bot = makeBot(['send_private_msg', 'send_poke'])
  bot.markOnline()
  await bot.discoverNativeActions()
  assert.ok(bot.replyElements['onebot:poke'])
  assert.ok(bot.replyElements.poke)
})

test('能力收敛：网关没实现 get_supported_actions 时按不支持处理', async () => {
  const bot = makeBot(undefined)
  bot.markOnline()
  await bot.discoverNativeActions()
  assert.deepEqual(bot.nativeActions, [])
  assert.equal(bot.replyElements['onebot:poke'], undefined)
})
