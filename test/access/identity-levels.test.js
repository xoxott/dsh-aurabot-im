import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  levelBadgeLabel,
  levelOptionLabel,
  levelSelectOptions,
  userLevelName,
} from '../../client/tabs/access/identity-levels.ts'

test('用户等级有独立名称，不再混用「普通」', () => {
  assert.equal(userLevelName(0), '封禁')
  assert.equal(userLevelName(1), '访客')
  assert.equal(userLevelName(2), '成员')
  assert.equal(userLevelName(3), '信任')
  assert.equal(userLevelName(4), '管理员')
  assert.equal(userLevelName(5), '拥有者')
  assert.equal(levelOptionLabel('user', 1), '1 · 访客')
  assert.equal(levelOptionLabel('user', 2), '2 · 成员')
  assert.equal(levelOptionLabel('user', 3), '3 · 信任')
  assert.match(levelOptionLabel('user', 4), /管理员/)
})

test('私聊/群门槛引用同一套等级名，0 表示关闭', () => {
  assert.equal(levelOptionLabel('private', 0), '0 · 关闭私聊')
  assert.equal(levelOptionLabel('group', 0), '0 · 关闭入口')
  assert.equal(levelOptionLabel('private', 2), '2 · 成员及以上')
  assert.equal(levelOptionLabel('channel', 5), '5 · 拥有者及以上')
  assert.equal(levelBadgeLabel('private', 1), '门槛 · 访客+')
  assert.equal(levelBadgeLabel('user', 3), '信任 · 3')
  assert.equal(levelBadgeLabel('private', 0), '私聊已关')
})

test('用户面板选项不含 4/5；门槛选项含 0–5', () => {
  const userOpts = levelSelectOptions('user', 'bot-1')
  assert.deepEqual(
    userOpts.map((o) => o.value),
    ['', '0', '1', '2', '3'],
  )
  const privateOpts = levelSelectOptions('private', 'bot-1')
  assert.deepEqual(
    privateOpts.map((o) => o.value),
    ['', '0', '1', '2', '3', '4', '5'],
  )
})
