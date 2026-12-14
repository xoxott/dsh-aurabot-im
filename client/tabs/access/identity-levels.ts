/** 用户身份等级名称：指令 .authority(n) 与会话 authority 共用这套语义。 */
export const USER_LEVEL_NAMES = {
  0: '封禁',
  1: '访客',
  2: '成员',
  3: '信任',
  4: '管理员',
  5: '拥有者',
} as const

export type UserLevel = keyof typeof USER_LEVEL_NAMES

export function userLevelName(level: number): string {
  return USER_LEVEL_NAMES[level as UserLevel] || String(level)
}

export type SubjectKind = 'user' | 'group' | 'channel' | 'private'

/** 用户等级 vs 群/频道/私聊门槛：选项文案不能混用。 */
export function levelOptionLabel(kind: SubjectKind, n: number): string {
  const name = userLevelName(n)
  if (kind === 'user') {
    if (n === 0) return `0 · ${name}`
    if (n >= 4) return `${n} · ${name}（需私聊绑定）`
    return `${n} · ${name}`
  }
  if (n === 0) return kind === 'private' ? '0 · 关闭私聊' : '0 · 关闭入口'
  return `${n} · ${name}及以上`
}

export function levelSelectOptions(
  kind: SubjectKind,
  botId: string,
  owner?: boolean,
  effective?: number,
) {
  const levels = kind !== 'user' ? [0, 1, 2, 3, 4, 5] : botId ? [0, 1, 2, 3] : [0]
  return [
    {
      value: '',
      label: owner
        ? effective === 4
          ? '管理员 · 4'
          : '拥有者 · 5'
        : kind === 'user'
          ? '默认（1 · 访客）'
          : '默认（访客及以上）',
    },
    ...levels.map((n) => ({ value: String(n), label: levelOptionLabel(kind, n) })),
  ]
}

/** 列表徽标：用户显示身份名；私聊/群显示门槛。 */
export function levelBadgeLabel(
  kind: SubjectKind,
  effective: number | null | undefined,
  owner?: boolean,
): string {
  if (owner) return effective === 4 ? '管理员 · 4' : '拥有者 · 5'
  const n = Number(effective ?? 1)
  if (kind === 'user') {
    if (n === 0) return '已封禁'
    return `${userLevelName(n)} · ${n}`
  }
  if (n === 0) return kind === 'private' ? '私聊已关' : '入口已关'
  return `门槛 · ${userLevelName(n)}+`
}
