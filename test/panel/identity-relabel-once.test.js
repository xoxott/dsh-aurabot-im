import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync(
  new URL('../../packages/app/panel/system/identity.ts', import.meta.url),
  'utf8',
)

test('身份目录：relabel 同一主体只调度一次，避免轮询写爆 SQLite', () => {
  assert.match(source, /relabelOnce/, '应有去重集合')
  assert.match(source, /!relabelOnce\.has\(sk\)/, '写入前检查是否已调度')
  assert.match(source, /raw\.remark \|\| raw\.nickname/, '主名来自 raw，不把裸 ID 当名字')
})

test('身份目录：频道表也要从 getGuildList 补名字', () => {
  assert.match(source, /guildLabels|getGuildList/, '频道应走群列表补名')
  assert.doesNotMatch(
    source,
    /if \(table !== 'users' \|\| !bots\) return/,
    '不要再对 channels 直接跳过 enrichment',
  )
})
