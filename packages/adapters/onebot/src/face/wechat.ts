/**
 * 微信内置表情（经典笑脸）。
 *
 * 与 QQ 的根本差别：**微信表情是文本占位符**，发送时就是正文里的 "[微笑]"，
 * 客户端会渲染成图片。所以这里不需要数字编号——id 直接就是可发送的文本片段。
 *
 * 清单来源：微信 100 个手机端经典表情 + 5 个仅桌面/网页端可发的表情。
 * 详见 https://github.com/justFKit/wechat-emoticons
 * 名称与其他项目（如 itchat/wechaty）一致，便于互换。
 */
export const WECHAT_FACE_NAMES = [
  '微笑',
  '撇嘴',
  '色',
  '发呆',
  '得意',
  '流泪',
  '害羞',
  '闭嘴',
  '睡',
  '大哭',
  '尴尬',
  '发怒',
  '调皮',
  '呲牙',
  '惊讶',
  '难过',
  '酷',
  '冷汗',
  '抓狂',
  '吐',
  '偷笑',
  '愉快',
  '白眼',
  '傲慢',
  '饥饿',
  '困',
  '惊恐',
  '流汗',
  '憨笑',
  '悠闲',
  '奋斗',
  '咒骂',
  '疑问',
  '嘘',
  '晕',
  '疯了',
  '衰',
  '骷髅',
  '敲打',
  '再见',
  '擦汗',
  '抠鼻',
  '鼓掌',
  '糗大了',
  '坏笑',
  '左哼哼',
  '右哼哼',
  '哈欠',
  '鄙视',
  '委屈',
  '快哭了',
  '阴险',
  '亲亲',
  '吓',
  '可怜',
  '菜刀',
  '西瓜',
  '啤酒',
  '篮球',
  '乒乓',
  '咖啡',
  '饭',
  '猪头',
  '玫瑰',
  '凋谢',
  '嘴唇',
  '爱心',
  '心碎',
  '蛋糕',
  '闪电',
  '炸弹',
  '刀',
  '足球',
  '瓢虫',
  '便便',
  '月亮',
  '太阳',
  '礼物',
  '拥抱',
  '强',
  '弱',
  '握手',
  '胜利',
  '抱拳',
  '勾引',
  '拳头',
  '差劲',
  '爱你',
  'NO',
  'OK',
  '爱情',
  '飞吻',
  '跳跳',
  '发抖',
  '怄火',
  '转圈',
  '磕头',
  '回头',
  '跳绳',
  '投降',
  'Hooray',
  'Meditate',
  'Smooch',
  'TaiChi-L',
  'TaiChi-R',
] as const

/**
 * 转成面板/协议能用的形式。
 *
 * id 用 "[微笑]" 这样的完整占位符：复制出去直接当文本发就能生效，
 * 不需要额外协议支持；name 保留纯名字方便搜索。
 */
export const WECHAT_FACE_TABLE = WECHAT_FACE_NAMES.map((name, index) => ({
  id: '[' + name + ']',
  name,
  index,
}))

/** 判断一段文本是不是微信表情占位符 */
export function isWechatFaceToken(text: string): boolean {
  const s = String(text || '').trim()
  if (!s.startsWith('[') || !s.endsWith(']')) return false
  return (WECHAT_FACE_NAMES as readonly string[]).includes(s.slice(1, -1))
}

/**
 * 微信经典表情的精灵图。
 *
 * 官方没有单张图源的公开地址（试过 res.wx.qq.com 的几个路径都 404），
 * 但社区仓库 justFKit/wechat-emoticons 提供了一张完整的精灵图：
 * 11 列、单元 60px、间隙 2px（即步长 62px），顺序与本表一致。
 * 前端按 index 用 background-position 裁切。
 */
export const WECHAT_FACE_SPRITE = {
    url: 'https://cdn.jsdelivr.net/gh/justFKit/wechat-emoticons@master/wechat-emoticons.png',
    cell: 60,
    pitch: 62,
    columns: 11,
} as const
