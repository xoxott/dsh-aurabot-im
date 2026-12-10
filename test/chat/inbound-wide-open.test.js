import { test } from 'node:test'
import assert from 'node:assert/strict'
import { listMembership, defaultInboundAccess } from '../../src/chat/inbound/filter/global-access.ts'

const bot = { platform: 'onebot', id: 'adapter-onebot' }
const priv = { type: 'private', channelId: 'u1', userId: 'u1' }
const group = { type: 'group', channelId: 'g1', userId: 'u1' }

test('白名单开关：limitPrivate=false 时陌生人私聊也放行', () => {
  const gate = { ...defaultInboundAccess, limitPrivate: false }
  assert.equal(listMembership(gate, bot, priv), 'whitelisted')
  // 群不受影响
  assert.equal(listMembership(gate, bot, group), 'ordinary')
})

test('白名单开关：limitGroups=false 时群也放行', () => {
  const gate = { ...defaultInboundAccess, limitGroups: false }
  assert.equal(listMembership(gate, bot, group), 'whitelisted')
  assert.equal(listMembership(gate, bot, priv), 'ordinary')
})

test('白名单开关：默认（都为 true）仍然只认白名单', () => {
  assert.equal(listMembership(defaultInboundAccess, bot, priv), 'ordinary')
  assert.equal(listMembership(defaultInboundAccess, bot, group), 'ordinary')
})

test('白名单开关：平台级设置优先于全局', () => {
  const gate = {
    ...defaultInboundAccess,
    limitPrivate: false,
    platformLimits: [{ platform: 'onebot', limitPrivate: true, limitGroups: true }],
  }
  // 平台级要求白名单 → 覆盖全局的"全开"
  assert.equal(listMembership(gate, bot, priv), 'ordinary')
})

test('黑名单永远优先于全开', () => {
  const gate = {
    ...defaultInboundAccess,
    limitPrivate: false,
    blacklistEnabled: true,
    blockedUsers: [{ platform: 'onebot', id: 'u1' }],
  }
  assert.equal(listMembership(gate, bot, priv), 'blacklisted')
})
