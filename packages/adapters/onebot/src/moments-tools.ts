import type { PluginContext } from '../../../../src/types/plugin/ctx.ts'
import { imageToolBlock } from '../../../../src/core/message/media/img.ts'
import { defineTool } from '../../../../src/tools/index.ts'

/**
 * 朋友圈工具。
 *
 * OneBot 11 规范里没有朋友圈概念，但这些能力是我们网关（wxbot）提供的动作，
 * 所以工具挂在适配器上：只有 target 是本适配器的机器人时才暴露。
 *
 * 三个工具对应网关的三个动作：
 *   moments_timeline → get_moments
 *   moments_user     → get_user_moments
 *   moments_media    → get_moment_media（会真的把图片塞给模型看）
 */

interface MomentsMedia {
    mediaType: number
    url: string
    md5: string
    width: number
    height: number
}

interface MomentsPost {
    moment_id: string
    wxid: string
    nickname: string
    time: number
    text: string
    medias: MomentsMedia[]
    like_count: number
    comment_count: number
    location: { poiName: string } | null
    link: { title: string; url: string } | null
}

/** 把网关返回的帖子压成模型好读的形状：不带原始 XML，图片只给数量和地址 */
function brief(post: MomentsPost) {
    return {
        作者: post.nickname || post.wxid,
        wxid: post.wxid,
        时间: new Date(post.time * 1000).toISOString(),
        正文: post.text,
        图片数: post.medias.length,
        媒体: post.medias.slice(0, 4).map((m) => ({
            类型: m.width && m.height && m.mediaType === 2 ? '图片/视频' : '媒体',
            size: m.width && m.height ? `${m.width}x${m.height}` : '',
            url: m.url.slice(0, 120),
        })),
        点赞: post.like_count,
        评论: post.comment_count,
        位置: post.location?.poiName || '',
        链接: post.link ? `${post.link.title} ${post.link.url}`.trim() : '',
        moment_id: post.moment_id,
    };
}

const MOMENT_ACTIONS = {
    moments_timeline: 'get_moments',
    moments_user: 'get_user_moments',
    moments_media: 'get_moment_media',
} as const

export function registerMomentsTools(
    ctx: PluginContext,
    opts: {
        /** 只有这些机器人 id 才提供工具（本适配器的实例） */
        botIds: () => readonly string[]
        /** 网关是否声明支持该 OneBot 动作（与 send_poke 同口径） */
        supportsAction?: (action: string) => boolean
        /** 调网关动作 */
        call: (action: string, params: Record<string, unknown>) => Promise<any>
        enabled: () => boolean
        log: { debug?: (msg: string, err?: unknown) => void; warn?: (msg: string, err?: unknown) => void }
    },
) {
    const str = (description: string) => ({ type: 'string' as const, description })
    const int = (description: string) => ({ type: 'integer' as const, description })
    const allowed = (toolName: keyof typeof MOMENT_ACTIONS) => {
        if (!opts.supportsAction) return true
        return opts.supportsAction(MOMENT_ACTIONS[toolName])
    }

    ctx.tool(({ target }) => {
        // 只对「本适配器的机器人」暴露：target 是别的平台/账号时不给工具
        if (!target || !opts.botIds().includes(String(target.botId))) return []
        if (!opts.enabled()) return []

        async function fetchTimeline(count: number): Promise<MomentsPost[]> {
            const r = await opts.call('get_moments', { count })
            return (r?.moments ?? []) as MomentsPost[]
        }

        const tools = []
        if (allowed('moments_timeline')) {
            tools.push(
                defineTool({
                    name: 'moments_timeline',
                    description:
                        '看朋友圈时间线（好友最新动态）。返回作者、时间、正文、图片数量与地址、点赞评论数。' +
                        '想真正看到图片内容，拿到 moment_id 后再调 moments_media。',
                    properties: {
                        count: int('要拉多少条，1~20，默认 8'),
                    },
                    slow: '要访问微信服务器，通常几百毫秒到数秒',
                    async execute(args: { count?: number }) {
                        const count = Math.min(20, Math.max(1, Number(args?.count ?? 8) || 8))
                        const posts = await fetchTimeline(count)
                        if (!posts.length)
                            return {
                                ok: true,
                                条数: 0,
                                说明: '时间线是空的（可能好友都没发动态，或被设置了可见范围）',
                            }
                        return { ok: true, 条数: posts.length, 动态: posts.map(brief) }
                    },
                }),
            )
        }
        if (allowed('moments_user')) {
            tools.push(
                defineTool({
                    name: 'moments_user',
                    description:
                        '看某个联系人的朋友圈相册。user_id 可以是数字 ID，也可以直接给 wxid 字符串。',
                    properties: {
                        user_id: str('联系人的 user_id（数字）或 wxid 字符串'),
                        count: int('要拉多少条，1~20，默认 8'),
                    },
                    slow: '要访问微信服务器，通常几百毫秒到数秒',
                    async execute(args: { user_id?: string; count?: number }) {
                        const userId = String(args?.user_id ?? '').trim()
                        if (!userId) throw new Error('需要 user_id（数字 ID 或 wxid）')
                        const count = Math.min(20, Math.max(1, Number(args?.count ?? 8) || 8))
                        const r = await opts.call('get_user_moments', {
                            user_id: /^\d+$/.test(userId) ? Number(userId) : userId,
                        })
                        const posts = (r?.moments ?? []) as MomentsPost[]
                        if (!posts.length)
                            return {
                                ok: true,
                                条数: 0,
                                说明:
                                    r?.status === 'limited'
                                        ? '对方设置了可见范围（如仅三天可见），或你看不到他的朋友圈'
                                        : '这个人的朋友圈暂时没有内容',
                                footer: r?.footer ?? '',
                            }
                        return { ok: true, 条数: posts.length, 动态: posts.slice(0, count).map(brief) }
                    },
                }),
            )
        }
        if (allowed('moments_media')) {
            tools.push(
                defineTool({
                    name: 'moments_media',
                    description:
                        '取某条朋友圈里的图片并直接看它的内容。给 moment_id 和图片序号（从 0 开始），' +
                        '返回里会附上图片本身，你可以据此描述画面、判断内容。',
                    properties: {
                        moment_id: str('朋友圈对象 ID（moments_timeline 返回的 moment_id）'),
                        index: int('这条动态里的第几张图，从 0 开始，默认 0'),
                    },
                    slow: '要访问微信服务器，通常几百毫秒到数秒',
                    async execute(args: { moment_id?: string; index?: number }) {
                        const momentId = String(args?.moment_id ?? '').trim()
                        if (!momentId) throw new Error('需要 moment_id')
                        const index = Math.max(0, Number(args?.index ?? 0) || 0)
                        const r = await opts.call('get_moment_media', { moment_id: momentId, index })
                        const file = String(r?.file ?? '')
                        const b64 = file.startsWith('base64://') ? file.slice(9) : file
                        if (!b64) throw new Error('网关没有返回图片内容')
                        const bytes = Buffer.from(b64, 'base64')
                        const image = ctx.harness
                            ? await imageToolBlock(ctx.harness, bytes, {
                                  ffmpegPath: ctx.root.config.local?.ffmpegPath,
                                  log: opts.log,
                              })
                            : null
                        return {
                            ok: true,
                            moment_id: momentId,
                            index,
                            bytes: bytes.length,
                            content_type: r?.content_type ?? '',
                            说明: image
                                ? '图片已附在结果里，可以直接看内容'
                                : '图片拿到了但没法生成预览（可能太大或格式不支持）',
                            ...(image ? { image } : {}),
                        }
                    },
                }),
            )
        }
        return tools
    })
}
