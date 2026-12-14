import React from './react.ts'
export { platformHomepage } from './platform-links.ts'

export const STATUS_TEXT: Record<string, string> = {
  online: '在线',
  offline: '离线',
  connecting: '连接中',
  registered: '已注册',
  error: '连接出错',
  waiting: '等待连接',
  disabled: '已停用',
}
/** 适配器上报的原始断线原因（英文状态码）转成人话，其它原因原样返回 */
const REASON_TEXT: Record<string, string> = {
  disconnected: '连接已断开，正在自动重连',
  stopped: '连接已停止',
  unconfigured: '还没填连接地址',
  listening: '正在等网关连进来',
  connecting: '正在连接',
}
export const reasonText = (reason?: string) => (reason ? REASON_TEXT[reason.trim()] || reason : '')

export const STATUS_DOT: Record<string, string> = {
  online: 'ok',
  connecting: 'warn',
  waiting: 'warn',
  error: 'err',
}

export function isAccountEnabled(row: {
  enabled?: boolean
  stage?: string
  adapterEnabled?: boolean
}) {
  return row.enabled !== false && row.stage !== 'disabled' && row.adapterEnabled !== false
}

const platformLabels: Record<string, string> = {
  onebot: 'OneBot',
  qq: 'QQ',
  telegram: 'Telegram',
  discord: 'Discord',
  satori: 'Satori',
  yunhu: '云湖',
  iirose: '蔷薇花园',
  bilibili: '哔哩哔哩',
}

export function platformLabel(id: string) {
  return platformLabels[id] || id
}

type AdapterLike = { id: string; name?: string; connect?: { label?: string } }

/** 适配器在 connect.label 里声明的协议名，没声明就用模块名 */
export function adapterLabel(adapter: AdapterLike) {
  return adapter.connect?.label || adapter.name || adapter.id
}

/**
 * 机器人所属平台的展示名。
 *
 * 优先用适配器声明的协议名：同一个协议适配器可能接着不同的聊天网络，
 * 直接展示 platform 字段会误导。找不到适配器时再退回平台名。
 */
export function botPlatformLabel(
  row: { platform?: string; instanceId?: string } | undefined,
  adapters: AdapterLike[] = [],
) {
  if (!row) return ''
  const base = String(row.instanceId || '').split('@')[0]
  const adapter = base ? adapters.find((a) => a.id === base) : undefined
  return adapter?.connect?.label || platformLabel(String(row.platform || ''))
}

type BotIdentity = { nickname?: string; selfId?: string; appId?: string }

export function accountNumber(row: BotIdentity | undefined) {
  return row?.appId || row?.selfId || ''
}

export function adapterAccountName(
  account: BotIdentity | undefined,
  configuredId: string | undefined,
  fallback: string,
) {
  const nickname = account?.nickname?.trim()
  const selfId = String(accountNumber(account) || configuredId || '').trim()
  if (nickname && selfId && nickname !== selfId) return nickname + '（' + selfId + '）'
  return nickname || selfId || fallback
}

export function adapterSidebarLabel(
  id: string,
  account: BotIdentity | undefined,
  configuredId: string | undefined,
  fallback: string,
  network = '',
) {
  const moduleName = id.split('/').pop() || id
  const shortName = network || moduleName.replace(/^adapter-/, '')
  const bot =
    account?.nickname?.trim() ||
    accountNumber(account).trim() ||
    String(configuredId || '').trim() ||
    fallback
  return shortName + '· ' + bot
}

export function accountName(row, rows) {
  const name = row.nickname || accountNumber(row) || row.instanceId || row.id || row.platform
  const duplicate = rows.some(
    (other) =>
      other !== row &&
      other.platform === row.platform &&
      (other.nickname || accountNumber(other) || other.instanceId || other.id) === name,
  )
  if (!duplicate) return name
  const instance = String(row.instanceId || row.instance || row.id || '')
  return name + ' · ' + (instance.split('@')[1] || instance)
}

export function AccountIdentity({ row, rows }) {
  const name = accountName(row, rows)
  return (
    <span className="ab-account-identity">
      <span className="ab-account-avatar" aria-hidden>
        {Array.from(String(name))[0]}
        {row.avatar && (
          <img
            key={row.avatar}
            src={row.avatar}
            alt=""
            referrerPolicy="no-referrer"
            onError={(e) => {
              e.currentTarget.hidden = true
            }}
          />
        )}
      </span>
      <span className="ab-account-name">
        <b>{name}</b>
        <small>
          {[row.platform, accountNumber(row) || row.instanceId].filter(Boolean).join(' · ')}
        </small>
      </span>
    </span>
  )
}

export function ownerChoices(
  targets,
  accounts,
  { requireOnline = true }: { requireOnline?: boolean } = {},
) {
  return targets.flatMap((target) => {
    const bot = accounts.find(
      (row) =>
        isAccountEnabled(row) &&
        (!requireOnline || row.status === 'online') &&
        row.platform === target.platform &&
        row.id === target.botId &&
        row.selfId,
    )
    if (!bot) return []
    const online = bot.status === 'online'
    const value = JSON.stringify({ ...target, selfId: bot.selfId })
    const identity = [accountName(bot, accounts), bot.platform, accountNumber(bot)]
      .filter((value, index, values) => values.indexOf(value) === index)
      .join(' · ')
    const mark = online ? '' : `（${STATUS_TEXT[bot.status] || '离线'}）`
    return [
      {
        value,
        label: identity + mark + ' → ' + target.id,
        optionLabel: accountName(bot, accounts) + mark,
        desc: bot.platform + ' · ' + accountNumber(bot) + ' → ' + target.id,
        online,
      },
    ]
  })
}
