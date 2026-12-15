import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '../..')
const source = readFileSync(join(root, 'client/tabs/bots/BindOwner.tsx'), 'utf8')

test('主人标签：有昵称/微信号时不再挂数字 ID，未上线会重试解析', () => {
  assert.match(source, /formatOwnerWho/, '拥有者展示应走统一格式化')
  assert.match(source, /\$\{name\}（\$\{account\}）/, '昵称+微信号用括号，不叠三层')
  assert.match(source, /tries >= 15/, '名字未解析时应自动重试，不必切页')
  assert.match(source, /row\.instance && o\.botId === row\.instance/, '应按实例匹配主人')
  assert.doesNotMatch(
    source,
    /labels\[o\.userId\].*\$\{o\.userId\}/,
    '有可读名时不要再拼数字 ID',
  )
})
