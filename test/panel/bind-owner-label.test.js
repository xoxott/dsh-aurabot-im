import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import {
  enrichOwnersSync,
  formatOwnerDisplay,
  ownerNameFromNote,
} from '../../src/core/config/owner-display.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '../..')
const source = readFileSync(join(root, 'client/tabs/bots/BindOwner.tsx'), 'utf8')

test('主人标签：note/目录首屏可读，不再先闪数字 ID', () => {
  assert.equal(ownerNameFromNote('南城（主人）', '260881537'), '南城')
  assert.equal(formatOwnerDisplay('260881537', { name: '南城', account: 'toolate_blank' }), '南城（toolate_blank）')
  assert.deepEqual(
    enrichOwnersSync([
      {
        platform: 'onebot',
        botId: 'adapter-onebot',
        userId: '260881537',
        role: 5,
        note: '南城（主人）',
      },
    ]),
    [
      {
        platform: 'onebot',
        botId: 'adapter-onebot',
        userId: '260881537',
        role: 5,
        note: '南城（主人）',
        name: '南城',
      },
    ],
  )
  assert.match(source, /hintFromOwner/, '面板应立刻用 note/name，不必切页等 names')
  assert.match(source, /owner-display/, '应复用统一展示逻辑')
})
