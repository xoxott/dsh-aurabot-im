import { test } from 'node:test'
import assert from 'node:assert/strict'
import { displayName } from '../../src/core/config/display-name.ts'

test('显示名：有正常备注就显示备注', () => {
  assert.equal(displayName('FYY', '范圆圆', '1'), 'FYY')
})

test('显示名：备注里有问号也照原样显示（不再猜"被 emoji 污染"）', () => {
  // 曾经的误解：以为问号是 emoji 被服务端替换，就加了回退启发式。
  // 实际是字段映射错——字段 3/4 是昵称拼音，真备注在字段 10。
  // 字段修正后备注就是原始内容，不该再被覆盖。
  assert.equal(displayName('?YQXMZ?', '༺氧气小盟主༻', '1'), '?YQXMZ?')
  assert.equal(displayName('A\uFFFD', '小明', '1'), 'A\uFFFD')
})

test('显示名：都没有就用 ID', () => {
  assert.equal(displayName('', '', '787192042'), '787192042')
  assert.equal(displayName(undefined, undefined, '42'), '42')
})

test('显示名：备注坏了而没昵称时仍显示备注（总比空着强）', () => {
  assert.equal(displayName('?X?', '', '1'), '?X?')
})
