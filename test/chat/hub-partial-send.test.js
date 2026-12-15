import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hubSource } from '../helpers/hub-source.js'

const HUB = () => hubSource()

test('流水只记实际发出去的条目，不记打算发的全部', () => {
  const src = HUB()
  assert.match(src, /const sentItems = \[\]/, '要维护一份真正发出去的条目')
  assert.match(src, /itemsToLine\(sentItems/, 'logChat 必须用 sentItems 而不是 items')
  assert.doesNotMatch(src, /const said = itemsToLine\(items,/, '旧的 itemsToLine(items) 不能再出现')
})

test('部分失败要留痕（日志里能看出少了几段）', () => {
  const src = HUB()
  assert.match(
    src,
    /这一轮有 \$\{unattempted\}\/\$\{items\.length\} 段没发出去/,
    '部分失败要 warn 出丢了几段',
  )
})

test('对话记忆与出站回执只认实发气泡', () => {
  const src = HUB()
  assert.match(src, /itemsToReplyFrames\(sentItems/, 'sentReply 要从实发条目还原')
  assert.match(src, /archiveSent/, '对话记忆走 archiveSent')
  assert.match(src, /result\?\.sentReply/, '归档用投递回执里的 sentReply')
  assert.doesNotMatch(
    src,
    /if \(!turnToken\?\.replySenders\) archiveReply\(\)/,
    '不能再发送前按整轮原文归档',
  )
})

test('已开始发送的多气泡不被新消息整轮作废', () => {
  const src = HUB()
  assert.match(
    src,
    /opts\.replyToken\?\.superseded && !sentItems\.length/,
    '只在还没发出任何段时才因顶替中止',
  )
  assert.match(
    src,
    /turnGuard\.running\.has\(msg\.chatId\)/,
    '入站顶替仅在生成中生效，避免会话已落盘却发不出',
  )
})

test('恢复已落盘会话不再灌微信历史；只有新建空会话才冷启动补看', () => {
  const src = HUB()
  assert.match(
    src,
    /return \{ agent, sessionId: sid, level, created \}/,
    'agentFor 要返回 created，区分新建与恢复',
  )
  assert.match(src, /if \(created\) content = await seedHistoryOnce/, '只有新建会话才 seed')
  assert.match(src, /else historySeeded\.add\(key\)/, '恢复会话只记账不灌历史')
  assert.match(src, /formatSeedHistory/, '冷启动补看仍用不可投递格式')
  assert.doesNotMatch(src, /avoidTexts/, '不再用投递期拦截当账本')
  assert.doesNotMatch(
    src,
    /flatHistory\(filterHistory\(chat\.chatId, previous\)/,
    '补看不能再走可投递的 flatHistory <message> 方言',
  )
})

test('lastBotToOwner 也只记真发出去的内容', () => {
  const src = HUB()
  assert.match(
    src,
    /lastBotToOwner\s*=\s*\{\s*at:\s*Date\.now\(\),\s*text:\s*sentItems\s*\.filter/,
    'lastBotToOwner 要用 sentItems',
  )
})

test('before-send 改写后要把 wireText 回写到实发条目', () => {
  const src = HUB()
  assert.match(src, /sent\?\.wireText/, '文本气泡要吃 sendText 回执里的 wireText')
  assert.match(src, /withWireText/, '出站要把 before-send 后的实发正文打进回执')
  assert.match(src, /receipt\.rewritten/, '有改写时 sendText 优先用实发 wireText')
})
