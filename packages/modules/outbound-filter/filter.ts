import type { Element, Ctx } from '../../sdk/aurabot.d.ts'

const metadata = ['alt', 'title', 'name', 'filename', 'href', 'url', 'src']

function searchable(elements: Element[]) {
  const text: string[] = [],
    fields: string[] = []
  const visit = (el: Element) => {
    if (el.type === 'text') text.push(String(el.attrs.content || ''))
    if (el.type === 'br') text.push('\n')
    for (const key of metadata) {
      const value = el.attrs[key]
      const upload =
        ['src', 'url'].includes(key) &&
        ['image', 'audio', 'voice', 'video', 'file'].includes(el.type)
      if (
        upload &&
        typeof value === 'string' &&
        /^(?:file:|[a-z]:[\\/]|\/(?!\/)|\\\\)/i.test(value)
      )
        continue
      if (typeof value === 'string' && !/^(?:data:|base64:\/\/)/i.test(value)) fields.push(value)
    }
    el.children?.forEach(visit)
  }
  elements.forEach(visit)
  return [text.join(''), ...fields]
}

/** 逐条编译；坏规则跳过并告警，不因一条写坏而全量静默停发。 */
function compilePatterns(
  patterns: string[],
  logger: { warn: (message: string) => void },
): RegExp[] {
  const expressions: RegExp[] = []
  const bad: string[] = []
  for (const source of patterns.filter(Boolean)) {
    try {
      expressions.push(new RegExp(source, 'iu'))
    } catch {
      bad.push(source)
    }
  }
  if (bad.length) {
    const preview = bad
      .slice(0, 3)
      .map((s) => JSON.stringify(s.length > 40 ? s.slice(0, 40) + '…' : s))
      .join('、')
    logger.warn(
      `出站正则有 ${bad.length} 条格式无效已跳过（${preview}${bad.length > 3 ? ' 等' : ''}）；其余 ${expressions.length} 条仍生效，不会因此暂停全部发送`,
    )
  }
  return expressions
}

export function apply(ctx: Ctx) {
  let saved = ''
  let expressions: RegExp[] = []
  ctx.on('before-send', ({ elements, platform, botId }) => {
    const patterns = ctx.config.patterns ?? []
    const revision = JSON.stringify(patterns)
    if (saved !== revision) {
      saved = revision
      expressions = compilePatterns(patterns, ctx.logger)
    }
    if (!expressions.length) return
    const content = searchable(elements)
    if (
      expressions.some((pattern) =>
        content.some((field) => pattern.test(field) || pattern.test(field.normalize('NFKC'))),
      )
    ) {
      ctx.logger.warn('已拦截含敏感内容的出站消息（' + platform + ' / ' + botId + '）')
      return false
    }
  })
}
