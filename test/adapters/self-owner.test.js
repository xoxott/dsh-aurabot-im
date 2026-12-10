import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createOwnerPairing } from '../../src/core/bot/owner-pairing.ts'
import { normalize } from '../../src/core/config/state/normalize.ts'

function setup() {
  let cfg = normalize({})
  const pairing = createOwnerPairing(
    () => cfg,
    (next) => {
      cfg = next
    },
  )
  return { pairing, config: () => cfg }
}

test('自助绑定：把登录账号本人设为主人（微信这种没法单独开号的场景）', () => {
  const { pairing, config } = setup()
  assert.equal(pairing.bindSelf('onebot', 'adapter-onebot', '787192042'), true)
  const owners = config().owners
  assert.equal(owners.length, 1)
  assert.equal(owners[0].platform, 'onebot')
  assert.equal(owners[0].botId, 'adapter-onebot')
  assert.equal(owners[0].userId, '787192042')
  assert.equal(owners[0].role, 5)
  assert.match(owners[0].note, /本机登录账号/)
})

test('自助绑定：绑过之后再调不会重复添加', () => {
  const { pairing, config } = setup()
  assert.equal(pairing.bindSelf('onebot', 'adapter-onebot', '787192042'), true)
  assert.equal(pairing.bindSelf('onebot', 'adapter-onebot', '787192042'), false)
  assert.equal(config().owners.length, 1)
})

test('自助绑定：没有 selfId 时拒绝（不能凭空造一个主人）', () => {
  const { pairing, config } = setup()
  assert.equal(pairing.bindSelf('onebot', 'adapter-onebot', ''), false)
  assert.equal(config().owners.length, 0)
})

test('配对码绑定仍然拒绝「自己绑自己」', () => {
  const { pairing } = setup()
  const ticket = pairing.issue('onebot', 'adapter-onebot', '787192042')
  // 自己发给自己：依旧不认（这条是给"机器人有独立号"的场景用的）
  assert.equal(pairing.redeem('onebot', 'adapter-onebot', '787192042', '787192042', ticket.code), false)
})

test('配对码绑定：好友发码仍能绑成主人', () => {
  const { pairing, config } = setup()
  const ticket = pairing.issue('onebot', 'adapter-onebot', '787192042')
  assert.equal(pairing.redeem('onebot', 'adapter-onebot', '787192042', '3336893712', ticket.code), true)
  assert.equal(config().owners[0].userId, '3336893712')
})
