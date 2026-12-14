import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isWechatServiceAccount } from '../../src/core/config/wechat-service-account.ts'

test('识别微信公众号与系统号', () => {
  assert.equal(isWechatServiceAccount('gh_c7e6050a63bd'), true)
  assert.equal(isWechatServiceAccount('GH_ABC'), true)
  assert.equal(isWechatServiceAccount('filehelper'), true)
  assert.equal(isWechatServiceAccount('weixin'), true)
  assert.equal(isWechatServiceAccount('newsapp'), true)
  assert.equal(isWechatServiceAccount('672218291', '', 'gh_c7e6050a63bd'), true)
  assert.equal(isWechatServiceAccount('wxid_friend'), false)
  assert.equal(isWechatServiceAccount('1186774797', '温'), false)
})
