import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import {
  createIdentityDirectory,
  directoryPrimaryName,
  looksLikeCompositeDisplayName,
} from '../../src/core/store/identity.ts'
import { startDatabase } from '../../packages/modules/database/engine.ts'
import { cleanupDir } from '../helpers/cleanup.js'

test('directoryPrimaryName：剥离聊天展示串，只留主名', () => {
  assert.equal(directoryPrimaryName('温 · wxid_q224iliwq4nb22', '1186774797'), '温')
  assert.equal(directoryPrimaryName('阿花 · wang88', '1'), '阿花')
  assert.equal(directoryPrimaryName('罗曼纯', '2'), '罗曼纯')
  assert.equal(directoryPrimaryName('1186774797', '1186774797'), '')
  assert.equal(directoryPrimaryName('', '1'), '')
  assert.equal(looksLikeCompositeDisplayName('温 · wxid_x'), true)
  assert.equal(looksLikeCompositeDisplayName('罗曼纯'), false)
})

test('observe 不把「备注 · 微信号」写入目录；relabel 可盖掉旧展示串', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'aurabot-identity-label-'))
  const identityPath = join(dir, 'identity.sqlite')
  const pluginPath = join(dir, 'plugin.sqlite')
  t.after(() => cleanupDir(dir))

  const directory = createIdentityDirectory(
    () => identityPath,
    () => ({}),
  )
  const engine = await startDatabase({ path: pluginPath }, identityPath, directory)
  await directory.observe(
    { platform: 'onebot', botId: 'bot' },
    {
      type: 'private',
      channelId: '1186774797',
      userId: '1186774797',
      userName: '温 · wxid_q224iliwq4nb22',
    },
  )
  assert.equal(directory.list('users', 'onebot', 'bot', '', 10, 0).rows[0].name, '温')
  await engine.close()
  directory.close()

  // 模拟历史脏数据：聊天展示串曾被整段写入 name（表在主库 plugin.sqlite）
  const db = new DatabaseSync(pluginPath)
  db.prepare('UPDATE identity_subject SET name = ? WHERE id = ?').run(
    '温 · wxid_q224iliwq4nb22',
    '1186774797',
  )
  db.close()

  const reopened = createIdentityDirectory(
    () => identityPath,
    () => ({}),
  )
  const engine2 = await startDatabase({ path: pluginPath }, identityPath, reopened)
  t.after(async () => {
    await engine2.close()
    reopened.close()
  })
  assert.equal(
    reopened.list('users', 'onebot', 'bot', '', 10, 0).rows[0].name,
    '温 · wxid_q224iliwq4nb22',
  )
  await reopened.relabel(
    { platform: 'onebot', botId: 'bot', kind: 'user', id: '1186774797' },
    '温',
    '昵称A',
  )
  const healed = reopened.list('users', 'onebot', 'bot', '', 10, 0).rows[0]
  assert.equal(healed.name, '温')
  assert.equal(healed.nickname, '昵称A')
})
