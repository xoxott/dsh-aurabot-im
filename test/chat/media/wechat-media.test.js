import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseInbound } from '../../../packages/modules/chat/events/parse.ts'
import { elementBytes } from '../../../src/core/net/index.ts'
import { createImageReader } from '../../../packages/modules/chat/media/images.ts'
import { fromOneBot } from '../../../packages/adapters/onebot/src/element.ts'

test('parseInbound：微信文件 fileid 进 id，视频进 media', () => {
  const msg = parseInbound({
    type: 'private',
    bot: { platform: 'onebot', id: 'a', selfId: '1' },
    userId: '2',
    channelId: '2',
    elements: [
      ...fromOneBot([{ type: 'file', data: { file: 'cdn-file-9', name: '说明.txt' } }]),
      ...fromOneBot([{ type: 'video', data: { file: 'cdn-video-9' } }]),
    ],
  })
  assert.equal(msg.files[0].id, 'cdn-file-9')
  assert.equal(msg.files[0].url, '')
  assert.equal(msg.files[0].name, '说明.txt')
  assert.equal(msg.media.length, 1)
  assert.equal(msg.media[0].type, 'video')
  assert.match(msg.text, /\[文件 说明\.txt\]/)
  assert.match(msg.text, /\[视频\]/)
})

test('elementBytes：视频元素走 get_video', async () => {
  const calls = []
  const bytes = Buffer.from('fake-mp4')
  const bot = {
    internal: async (action, params) => {
      calls.push([action, params])
      assert.equal(action, 'get_video')
      return { base64: bytes.toString('base64') }
    },
  }
  const out = await elementBytes(
    { type: 'video', attrs: { file: 'cdn-video-1', url: 'cdn-video-1' } },
    bot,
  )
  assert.deepEqual(out, bytes)
  assert.deepEqual(calls, [['get_video', { file: 'cdn-video-1' }]])
})

test('imagesOf：视频抽帧失败时记入 failed（无 FFmpeg/坏数据）', async () => {
  const account = { id: 'stable' }
  const reader = createImageReader({
    bot: () => ({
      internal: async () => ({ base64: Buffer.from('not-a-video').toString('base64') }),
    }),
    getConfig: () => ({ media: {}, files: { maxMB: 50 }, local: {} }),
    log: { debug() {}, warn() {} },
    currentMedia: () => account,
    recentMediaOf: () => [],
  })
  const imgs = await reader.imagesOf({
    media: [{ type: 'video', attrs: { file: 'cdn-video-x', url: 'cdn-video-x' } }],
  })
  assert.equal(imgs.length, 0)
  assert.ok(imgs.failed?.length)
  assert.match(imgs.failed[0], /视频/)
})
