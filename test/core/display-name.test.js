import { test } from 'node:test'
import assert from 'node:assert/strict'
import { displayName } from '../../src/core/config/display-name.ts'

test('显示名：有正常备注就显示备注', () => {
  assert.equal(displayName('FYY', '范圆圆', '1'), 'FYY')
})

test('显示名：备注被 emoji 污染成问号时回退昵称', () => {
  // 微信把备注里的 emoji 换成 '?'（原始字节 0x3f）
  assert.equal(displayName('?YQXMZ?', '༺氧气小盟主༻', '1'), '༺氧气小盟主༻')
  assert.equal(displayName('?DSYRX?', '💞独守一人心💘', '1'), '💞独守一人心💘')
})

test('显示名：备注含替换符也回退', () => {
  assert.equal(displayName('A\uFFFD', '小明', '1'), '小明')
})

test('显示名：都没有就用 ID', () => {
  assert.equal(displayName('', '', '787192042'), '787192042')
  assert.equal(displayName(undefined, undefined, '42'), '42')
})

test('显示名：备注坏了而没昵称时仍显示备注（总比空着强）', () => {
  assert.equal(displayName('?X?', '', '1'), '?X?')
})
