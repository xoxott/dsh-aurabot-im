import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync(
  new URL('../../packages/app/panel/system/permissions.ts', import.meta.url),
  'utf8',
)

test('联系人接口：resolved 必须看 raw.remark/nickname，不能看回退成 ID 的 name', () => {
  assert.match(source, /raw\.remark/, '应从 raw 读备注')
  assert.match(source, /raw\.nickname/, '应从 raw 读昵称')
  assert.match(source, /resolved = Boolean\(remark \|\| nick\)/, '未解析时 resolved 为 false')
  assert.doesNotMatch(
    source,
    /resolved: Boolean\(u\.name \|\| u\.nick\)/,
    '不要用可能是数字 ID 的 name 判定已解析',
  )
})
