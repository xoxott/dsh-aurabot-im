import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../../client/tabs/access/Panel.tsx', import.meta.url), 'utf8')

test('群聊权限：从 /permissions/contacts 拉群名展示', () => {
  assert.match(source, /useGroupLabels/, '应有群名缓存 hook')
  assert.match(source, /\/permissions\/contacts/, '应调用联系人接口')
  assert.match(source, /titleOf\(qq\)|titleOf\(id\)|titleOf\(gid\)/, '列表/芯片要用群名')
})
