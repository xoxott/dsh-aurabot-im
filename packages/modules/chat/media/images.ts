import { elementBytes, type MediaResolver } from '../../../../src/core/net/index.ts'
import {
  findFfmpeg,
  findSharp,
  shrinkImage,
  shrinkWithSharp,
} from '../../../../src/core/message/media/img.ts'
import { gifFrames } from '../../../../src/core/message/media/inspect.ts'
import { mimeOf } from '../../../../src/core/message/media/inspect.ts'
import { fileLimitBytes, mediaLimits } from '../../../../src/core/message/media/limits.ts'
import { MODEL_IMAGE_BYTES } from '../context/context.ts'

const sameMedia = (a, b) =>
  a === b ||
  Boolean(a && b && a.type === b.type && JSON.stringify(a.attrs) === JSON.stringify(b.attrs))

export interface CreateImageReaderOptions {
  bot: () => MediaResolver | undefined
  getConfig: () => Record<string, any>
  log: {
    debug(message: string, error?: unknown): void
    warn?(message: string, error?: unknown): void
  }
  currentMedia: () => object | undefined
  recentMediaOf: (chatId: string, userId?: string) => Array<Record<string, any>>
}

export function createImageReader({
  bot,
  getConfig,
  log,
  recentMediaOf,
  currentMedia,
}: CreateImageReaderOptions) {
  const animatedNote = (imgs) => {
    const notes: string[] = []
    const n = imgs.filter((img) => img.frames > 1).length
    if (n)
      notes.push(
        `（其中 ${n} 张是动图，你看到的可能只是其中一帧，别说它是静态的，也别编没看到的动作）`,
      )
    const videos = imgs.filter((img) => img.fromVideo).length
    if (videos)
      notes.push(
        `（其中 ${videos} 张来自视频抽帧，只是画面的一瞥，别当成完整看过整段视频）`,
      )
    return notes.join('')
  }

  async function fitForModel(buf) {
    if (buf.length <= MODEL_IMAGE_BYTES) return buf
    const ffmpeg = findFfmpeg(getConfig().local?.ffmpegPath || '')
    const small =
      (ffmpeg ? await shrinkImage(buf, 2048, ffmpeg) : null) ||
      (await shrinkWithSharp(await findSharp(), buf, 2048))
    if (!small || small.length > MODEL_IMAGE_BYTES)
      throw new Error(`图片 ${Math.round(buf.length / 1048576)}MB 缩不下来`)
    return small
  }

  /** 视频字节 → 一帧 JPEG；已是图片则原样返回 */
  async function frameForModel(el, raw) {
    const mime = mimeOf(raw)
    if (mime.startsWith('image/')) return fitForModel(raw)
    if (el?.type !== 'video' && mime !== 'application/octet-stream') return fitForModel(raw)
    const ffmpeg = findFfmpeg(getConfig().local?.ffmpegPath || '')
    if (!ffmpeg) throw new Error('视频需要 FFmpeg 才能抽帧给模型看')
    const frame = await shrinkImage(raw, 2048, ffmpeg)
    if (!frame || !mimeOf(frame).startsWith('image/')) throw new Error('视频抽帧失败')
    return fitForModel(frame)
  }

  async function imagesOf(msg) {
    const account = currentMedia()
    const out: Array<Record<string, any>> & { failed?: string[] } = []
    const failed: string[] = []
    const limits = mediaLimits(getConfig().media)
    const media = msg.media || [...msg.stickers, ...msg.images]
    const finish = (rows: Array<Record<string, any>> & { failed?: string[] }) => {
      rows.failed = failed
      return rows
    }
    for (const [index, el] of media.slice(0, limits.maxImages).entries()) {
      if (!account || currentMedia() !== account) return finish([])
      try {
        const raw = await elementBytes(el, bot(), { maxBytes: fileLimitBytes(getConfig()) })
        const buf = el?.type === 'video' ? await frameForModel(el, raw) : await fitForModel(raw)
        const frames = el?.type === 'video' ? 0 : gifFrames(buf)
        const mime = mimeOf(buf)
        if (!mime.startsWith('image/')) {
          failed.push(
            el?.type === 'video'
              ? `第 ${index + 1} 个视频抽帧失败（${mime || '未知类型'}）`
              : `第 ${index + 1} 张不是图片（${mime || '未知类型'}）`,
          )
          continue
        }
        const source =
          msg.chatId &&
          recentMediaOf(msg.chatId).find(
            (x) =>
              (!msg.messageId ||
                (x.messageId === String(msg.messageId) && x.imageIndex === index + 1)) &&
              sameMedia(x.element, el) &&
              /^-?[1-9]\d*$/.test(x.messageId || ''),
          )
        out.push({
          data: buf.toString('base64'),
          mediaType: mime,
          frames,
          index: index + 1,
          ...(el?.type === 'video' ? { fromVideo: true } : {}),
          ...(source ? { name: `qqref-${source.messageId}-${source.imageIndex}` } : {}),
        })
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        failed.push(
          el?.type === 'video'
            ? `第 ${index + 1} 个视频下载/抽帧失败：${reason}`
            : `第 ${index + 1} 张下载失败：${reason}`,
        )
        ;(log.warn || log.debug)(el?.type === 'video' ? '视频处理失败：' : '图片下载失败：', reason)
      }
    }
    return finish(currentMedia() === account ? out : [])
  }

  return { imagesOf, fitForModel, animatedNote }
}
