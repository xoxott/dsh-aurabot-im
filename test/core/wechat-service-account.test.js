import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  isAutoFilledWechatId,
  isWechatServiceAccount,
} from '../../src/core/config/wechat-service-account.ts'

test('识别微信公众号与系统号', () => {
  assert.equal(isWechatServiceAccount('gh_c7e6050a63bd'), true)
  assert.equal(isWechatServiceAccount('GH_ABC'), true)
  assert.equal(isWechatServiceAccount('filehelper'), true)
  assert.equal(isWechatServiceAccount('weixin'), true)
  assert.equal(isWechatServiceAccount('newsapp'), true)
  assert.equal(isWechatServiceAccount('672218291', '', 'gh_c7e6050a63bd'), true)
  assert.equal(isWechatServiceAccount('mphelper'), true)
  assert.equal(isWechatServiceAccount('weixinguanhaozhushou'), true)
  assert.equal(isWechatServiceAccount('officialaccounts'), true)
  assert.equal(isWechatServiceAccount('cmb4008205555'), true)
  assert.equal(isWechatServiceAccount('wxid_friend'), false)
  assert.equal(isWechatServiceAccount('nana986262'), false, '自定义微信号仍是真人好友')
  assert.equal(isWechatServiceAccount('1186774797', '温'), false)
})

test('收紧银行/支付/热线/企业客服漏网号', () => {
  assert.equal(isWechatServiceAccount('cmbchina95555'), true)
  assert.equal(isWechatServiceAccount('icbcwx95588'), true)
  assert.equal(isWechatServiceAccount('pingan95511'), true)
  assert.equal(isWechatServiceAccount('alipay001'), true)
  assert.equal(isWechatServiceAccount('10086123456'), true)
  assert.equal(isWechatServiceAccount('95588'), true)
  assert.equal(isWechatServiceAccount('4008205555'), true)
  assert.equal(isWechatServiceAccount('corp_cs@openim'), true)
  assert.equal(isWechatServiceAccount('openim'), true)
  assert.equal(isWechatServiceAccount('vickyzhang112'), false)
  assert.equal(isWechatServiceAccount('summerparty520'), false)
  assert.equal(isWechatServiceAccount('KHYZJF'), false)
})

test('isAutoFilledWechatId：仅 wxid_* 会进后台 filler', () => {
  assert.equal(isAutoFilledWechatId('wxid_ooxnzh6vlahp22'), true)
  assert.equal(isAutoFilledWechatId('nana986262'), false)
  assert.equal(isAutoFilledWechatId('vickyzhang112'), false)
  assert.equal(isAutoFilledWechatId(''), false)
})
