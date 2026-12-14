import { sandboxAdapterId } from '../../../src/core/bot/sandbox.ts'
import React from '../../core/ui/react.ts'
import {
  type InboundAccess,
  type InboundRule,
  defaultInboundAccess,
} from '../../../src/chat/inbound/filter/global-access.ts'
import { isAccountEnabled } from '../../core/ui/bot-account.ts'
import { useEffect, useState } from '../../core/ui/react.ts'
import { Btn, Card, ContactPicker, Select, Switch } from '../../core/ui/ui.ts'
import { get, getCached } from '../../core/api/api.ts'

type ListKey = 'groups' | 'privateUsers' | 'blockedUsers' | 'blockedGroups'
interface Account {
  platform: string
  id: string
  nickname?: string
  selfId?: string
  appId?: string
}
const lists: { key: ListKey; title: string; target: string }[] = [
  { key: 'groups', title: '群与频道白名单', target: '群或频道 ID' },
  { key: 'privateUsers', title: '私聊白名单', target: '私聊用户 ID' },
  { key: 'blockedGroups', title: '群与频道黑名单', target: '群或频道 ID' },
  { key: 'blockedUsers', title: '用户黑名单', target: '用户 ID' },
]

/**
 * 白名单条目 id → { 名字, wxid } 的本地缓存。
 *
 * 这些数据在"添加/查看"时就已经拿到了，没必要每次切换机器人重新查一次——
 * 不缓存就会出现"先显示数字 ID、几百毫秒后回显名字"的闪烁。
 */
const NAME_CACHE_KEY = 'aurabot:whitelist-labels:v2'

/** 白名单条目 id → { 名字, wxid } */
type Labels = Record<string, { name?: string; wxid?: string; alias?: string }>

function readLabels(): Labels {
  try {
    const raw = JSON.parse(localStorage.getItem(NAME_CACHE_KEY) || '{}')
    if (!raw || typeof raw !== 'object') return {}
    const out: Labels = {}
    for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
      if (!v || typeof v !== 'object') continue
      const row = v as { name?: unknown; wxid?: unknown; alias?: unknown }
      out[id] = {
        ...(typeof row.name === 'string' && row.name ? { name: row.name } : {}),
        ...(typeof row.wxid === 'string' && row.wxid ? { wxid: row.wxid } : {}),
        ...(typeof row.alias === 'string' && row.alias ? { alias: row.alias } : {}),
      }
    }
    return out
  } catch {
    return {}
  }
}

function writeLabels(labels: Labels): void {
  try {
    localStorage.setItem(NAME_CACHE_KEY, JSON.stringify(labels))
  } catch {
    // 存不下就算了，最多下次再查一遍
  }
}

interface Contact {
  id: string
  /** 真实微信号（wxid_xxx），展示用；id 是 OneBot 的哈希数字 */
  wxid?: string
  /** 用户自己设置的微信号；没设置过为空 */
  alias?: string
  name: string
  /** 备注（用户设的），可能为空 */
  remark?: string
  /** 微信昵称 */
  nick?: string
  /** 名字是否已解析出来（false 时只能显示 ID） */
  resolved?: boolean
}

/** 整份通讯录（好友/群）的会话缓存：后端网关虽有名字缓存，但列表接口本身每次还要走一轮。 */
const CONTACTS_TTL_MS = 5 * 60 * 1000
const contactsMemo = new Map<string, { at: number; friends: Contact[]; groups: Contact[] }>()
function contactsKey(a: Account) {
  return a.platform + '\0' + a.id
}

function RuleList({ rules, setRules, accounts, platform, target, listKey }) {
  const [accountKey, setAccountKey] = useState('')
  const available: Account[] = accounts.filter((a) => platform === '*' || a.platform === platform)
  const keyFor = (a: Account) => JSON.stringify([a.platform, a.id])
  const selected = available.find((a) => keyFor(a) === accountKey)
  const rulePlatform = selected?.platform ?? platform
  const botId = selected?.id ?? ''
  const [id, setId] = useState('')
  // 好友/群列表：白名单不该让人填裸 ID，直接从机器人那里取名字
  const [contacts, setContacts] = useState({ friends: [], groups: [] } as {
    friends: Contact[]
    groups: Contact[]
  })
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  // 规则里实际配了谁：这几个人按需解析昵称，不等后台把 797 个全补完。
  // 同时把结果存到 localStorage——否则每次切机器人都会先闪一串数字再回显。
  // 一个状态同时放名字和 wxid，避免两个 state 各写一份时拿到对方的旧值
  const [labels, setLabels] = useState(readLabels() as Labels)
  const mergeLabels = (patch: Labels) =>
    setLabels((prev: Labels) => {
      const next: Labels = { ...prev }
      for (const [id, v] of Object.entries(patch)) {
        const merged = { ...next[id], ...v }
        if (merged.name || merged.wxid) next[id] = merged
      }
      writeLabels(next)
      return next
    })
  const wantsFriends = listKey === 'privateUsers' || listKey === 'blockedUsers'
  const wanted = wantsFriends ? 'friends' : 'groups'
  const candidates: Contact[] = (contacts as Record<string, Contact[]>)[wanted] ?? []
  const kindLabel = wantsFriends ? '好友' : '群'
  const nameOf = (value: string) =>
    labels[value]?.name ||
    [...contacts.friends, ...contacts.groups].find((c) => c.id === value)?.name ||
    ''
  /** 该联系人的微信昵称（用于在备注旁边同时展示） */
  const nickOf = (value: string) =>
    [...contacts.friends, ...contacts.groups].find((c) => c.id === value)?.nick || ''
  /**
   * 微信号：优先用户自己设置的 alias，没有才显示内部 wxid，最后退回数字 id。
   *
   * 微信里"微信号"和 wxid 是两回事：alias 是用户设的（例如 WCC17369245006），
   * wxid 是系统分配的（wxid_xxx），多数人两个都要看才能认出来。
   */
  const wxidOf = (value: string) => {
    const hit = [...contacts.friends, ...contacts.groups].find((c) => c.id === value)
    return labels[value]?.alias || hit?.alias || labels[value]?.wxid || hit?.wxid || value
  }

  /** 内部 wxid（alias 为空时与 wxidOf 相同，方便界面上区分展示） */
  const rawWxidOf = (value: string) => {
    const hit = [...contacts.friends, ...contacts.groups].find((c) => c.id === value)
    return labels[value]?.wxid || hit?.wxid || ''
  }
  // 规则里出现的 ID 逐个解析（最多 20 个），让列表显示昵称而不是一串数字
  // 规则变化（新增/移除）或首次渲染时，把没有名字的 ID 解析掉
  const ruleIds = rules.map((r) => r.id).join(',')
  useEffect(() => {
    if (!available.length) return
    const a = selected || available[0]
    if (a) void resolveRuleNames(a, rules)
  }, [ruleIds, accountKey])

  async function resolveRuleNames(
    a: Account | undefined,
    list: Array<{ id: string; platform?: string; botId?: string }>,
  ) {
    if (!a) return
    const ids = [...new Set(list.map((r) => r.id))]
      .filter((id) => id && !(labels[id]?.name && labels[id]?.wxid))
      .slice(0, 20)
    if (!ids.length) return
    try {
      const r = await get(
        '/permissions/names?platform=' +
          encodeURIComponent(a.platform) +
          '&botId=' +
          encodeURIComponent(a.id) +
          '&ids=' +
          encodeURIComponent(ids.join(',')),
      )
      if (r?.ok) {
        const patch: Labels = {}
        for (const id of ids) {
          const name = r.names?.[id]
          const wxid = r.wxids?.[id]
          const alias = r.aliases?.[id]
          if (name || wxid || alias)
            patch[id] = {
              ...(name ? { name } : {}),
              ...(wxid ? { wxid } : {}),
              ...(alias ? { alias } : {}),
            }
        }
        if (Object.keys(patch).length) mergeLabels(patch)
      }
    } catch {
      // 解析不到就继续显示 ID
    }
  }

  async function loadContacts(a: Account, force = false) {
    const key = contactsKey(a)
    const hit = contactsMemo.get(key)
    const fresh = Boolean(hit && Date.now() - hit.at < CONTACTS_TTL_MS)
    if (hit) {
      setContacts({ friends: hit.friends, groups: hit.groups })
      setLoadError('')
    }
    if (fresh && !force) return
    // 已有缓存时后台刷新，不要让下拉变成「正在读取…」
    if (!hit) setLoading(true)
    setLoadError('')
    try {
      const path =
        '/permissions/contacts?platform=' +
        encodeURIComponent(a.platform) +
        '&botId=' +
        encodeURIComponent(a.id)
      const r = await getCached(path, force)
      if (r?.ok) {
        const next = { friends: r.friends ?? [], groups: r.groups ?? [] }
        contactsMemo.set(key, { at: Date.now(), ...next })
        setContacts(next)
        setLoadError('')
      } else if (!hit) {
        setContacts({ friends: [], groups: [] })
        setLoadError(String(r?.message || '读取联系人失败'))
      }
    } catch {
      // 取不到就退回手动填 ID，不阻塞；有旧缓存时继续用旧的
      if (!hit) {
        setContacts({ friends: [], groups: [] })
        setLoadError('读取联系人失败')
      }
    } finally {
      setLoading(false)
    }
  }
  const value = id.trim()
  const duplicate = rules.some(
    (rule) => rule.platform === rulePlatform && (rule.botId || '') === botId && rule.id === value,
  )
  const add =
    value &&
    value.length <= 256 &&
    !/[\p{Cc}]/u.test(value) &&
    !duplicate &&
    (!accountKey || !!selected)
  return (
    <div className="ab-grid">
      <form
        className="ab-binding-form ab-inbound-form"
        onSubmit={(event) => {
          event.preventDefault()
          if (!add) return
          setRules([...rules, { platform: rulePlatform, ...(botId && { botId }), id: value }])
          setId('')
        }}
      >
        {/*
          不要用 <label> 包自定义 Select：点击选项会冒泡触发 label 再点一次触发器，
          菜单会立刻重新打开。用 div + ariaLabel 即可。
        */}
        <div className="ab-binding-field">
          <span id="ab-inbound-bot-label">机器人</span>
          <Select
            ariaLabel="机器人"
            value={accountKey}
            placeholder="所有账号"
            options={[
              { value: '', label: '所有账号（不限机器人）' },
              ...available.map((a) => ({
                value: keyFor(a),
                label: a.nickname || a.appId || a.selfId || a.id,
                desc: [a.platform, a.appId || a.selfId || a.id].filter(Boolean).join(' · '),
              })),
            ]}
            onChange={(value) => {
              setAccountKey(value)
              setId('')
              const next = available.find((a) => keyFor(a) === value)
              if (next) {
                void loadContacts(next)
                void resolveRuleNames(next, rules)
              } else {
                setContacts({ friends: [], groups: [] })
                setLoadError('')
              }
            }}
          />
        </div>
        <div className="ab-binding-field">
          <span id="ab-inbound-target-label">{target}</span>
          {/*
            用项目自己的 Select（可搜索下拉）而不是原生 datalist：
            datalist 在这个自定义 UI 里不会渲染成下拉，用户只能盲填 ID。
            customOption 仅在粘贴「像账号 ID」的内容且通讯录里没有时出现。
          */}
          <ContactPicker
            ariaLabel={target}
            value={id}
            showIdentity
            emptyLabel={
              !selected
                ? '先选择机器人'
                : loading
                  ? `正在读取${kindLabel}…`
                  : loadError
                    ? loadError
                    : candidates.length
                      ? '没有匹配的选项'
                      : `没有可选的${kindLabel}，可粘贴数字 ID / wxid`
            }
            onOpen={() => {
              if (selected && !loading && !candidates.length) void loadContacts(selected)
            }}
            placeholder={
              !selected
                ? '先选择机器人'
                : loading
                  ? `正在读取${kindLabel}…`
                  : loadError
                    ? loadError
                    : candidates.length
                      ? `搜索备注/昵称，或粘贴数字 ID、wxid`
                      : `没有可选的${kindLabel}，可粘贴数字 ID / wxid`
            }
            options={[
              ...candidates.map((c) => ({
                value: c.id,
                // 主标题：备注优先，没有备注用昵称
                label: c.resolved === false ? c.id + '（名字未解析）' : c.name || c.id,
                // 副标题：同时把昵称和微信号露出来，避免"备注把昵称盖住"
                desc:
                  c.resolved === false
                    ? undefined
                    : [
                        c.remark && c.nick && c.remark !== c.nick ? c.nick : '',
                        c.alias || c.wxid || c.id,
                      ]
                        .filter(Boolean)
                        .join(' · ') || undefined,
              })),
              // 已选但不在当前通讯录里（例如手动粘贴的 ID）：收起时仍要能显示
              ...(id && !candidates.some((c) => c.id === id)
                ? [{ value: id, label: nameOf(id) || id, desc: '手动填写' }]
                : []),
            ]}
            customOption={(text) => {
              const raw = text.trim()
              if (!raw || raw.length > 256 || /[\p{Cc}]/u.test(raw)) return null
              const needle = raw.toLocaleLowerCase()
              const known = candidates.some((c) =>
                [c.id, c.wxid, c.alias, c.name, c.nick, c.remark].some(
                  (x) => x && String(x).toLocaleLowerCase() === needle,
                ),
              )
              if (known) return null
              // 搜名字（Joker / 温）不要冒出「手动输入」；只认数字 ID、wxid、群 id、微信号等
              const looksLikeId =
                /^\d{5,}$/.test(raw) ||
                /^wxid_/i.test(raw) ||
                /@chatroom$/i.test(raw) ||
                /^gh_/i.test(raw) ||
                /^filehelper$/i.test(raw) ||
                (/^[A-Za-z][A-Za-z0-9_-]{5,}$/.test(raw) && /\d/.test(raw))
              if (!looksLikeId) return null
              return { value: raw, label: raw, desc: '通讯录里没有，按粘贴的 ID 添加' }
            }}
            onChange={(next) => setId(String(next))}
          />
        </div>
        <button type="submit" className="ab-btn" disabled={!add}>
          添加
        </button>
      </form>
      {rules.map(
        (rule: InboundRule, i: number) =>
          (platform === '*' || rule.platform === platform) && (
            <div key={JSON.stringify(rule)} className="ab-list-row">
              <div className="ab-list-main">
                <b>{nameOf(rule.id) || wxidOf(rule.id)}</b>
                <small className="ab-muted">
                  {[
                    nickOf(rule.id) && nickOf(rule.id) !== nameOf(rule.id) ? nickOf(rule.id) : '',
                    wxidOf(rule.id),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
                <small>
                  {[
                    rule.platform === '*' ? '所有平台' : rule.platform,
                    rule.botId || '所有账号',
                    ...(rule.enforced ? ['主人通过聊天设置，始终生效'] : []),
                    ...(rule.channels
                      ? [
                          rule.channels === '*'
                            ? '仅群聊'
                            : '仅群或频道 ' + rule.channels.join('、'),
                        ]
                      : []),
                  ].join(' · ')}
                </small>
              </div>
              <Btn small onClick={() => setRules(rules.filter((_, n) => n !== i))}>
                移除
              </Btn>
            </div>
          ),
      )}
    </div>
  )
}

export function InboundAccessPage({ st, draft, setDraft, blacklist }) {
  const settings: InboundAccess = draft.inboundAccess || defaultInboundAccess
  const accounts: Account[] = (st.connections || []).filter(
    (row) =>
      isAccountEnabled(row) &&
      row.platform &&
      row.id &&
      (blacklist || row.instanceId !== sandboxAdapterId),
  )
  const [scope, setPlatform] = useState('*')
  const platform = blacklist ? scope : '*'
  const declared = (st.modules || [])
    .filter((m) => m.kind === 'adapter')
    .flatMap((m) => m.platforms || [])
  const limits = settings.platformLimits || []
  const platforms = [
    ...new Set([
      'sandbox',
      ...declared,
      ...accounts.map((a) => a.platform),
      ...limits.map((r) => r.platform),
      ...lists.flatMap((list) => (settings[list.key] || []).map((r) => r.platform)),
    ]),
  ].filter((id) => id && id !== '*')
  const allBots = settings.allBots || []
  const botScopes = new Map<
    string,
    { platform: string; botId: string; name: string; selfId?: string; instanceId?: string }
  >()
  for (const row of allBots)
    botScopes.set(JSON.stringify([row.platform, row.botId]), { ...row, name: row.botId })
  for (const row of draft.owners || [])
    if (row.botId && !botScopes.has(JSON.stringify([row.platform, row.botId]))) {
      botScopes.set(JSON.stringify([row.platform, row.botId]), {
        platform: row.platform,
        botId: row.botId,
        name: row.botId,
      })
    }
  for (const row of st.connections || [])
    if (row.platform && row.id) {
      botScopes.set(JSON.stringify([row.platform, row.id]), {
        platform: row.platform,
        botId: row.id,
        name: row.nickname || row.appId || row.id,
        selfId: row.appId || row.selfId,
        instanceId: row.instanceId,
      })
    }
  const displayedBots = [...botScopes.values()].filter(
    (row) =>
      (blacklist || row.instanceId !== sandboxAdapterId) &&
      (platform === '*' || row.platform === platform),
  )
  const local = limits.find((row) => row.platform === platform)
  const change = (patch: Partial<InboundAccess>) =>
    setDraft({ ...draft, inboundAccess: { ...settings, ...patch } })
  const enabled = (row: Partial<InboundAccess> = {}) =>
    blacklist ? !!row.blacklistEnabled : !!(row.limitGroups || row.limitPrivate)
  const inherited = platform !== '*' && enabled(settings)
  const setLimit = (on: boolean) => {
    const patch = blacklist ? { blacklistEnabled: on } : { limitGroups: on, limitPrivate: on }
    if (platform === '*') return change(patch)
    const rule = { limitGroups: false, limitPrivate: false, ...local, platform, ...patch }
    const others = limits.filter((row) => row.platform !== platform)
    change({
      platformLimits:
        rule.limitGroups || rule.limitPrivate || rule.blacklistEnabled ? [...others, rule] : others,
    })
  }
  const title = blacklist ? '平台黑名单' : '平台白名单'
  return (
    <div className="ab-grid">
      <Card
        title={title}
        desc={
          inherited
            ? '所有平台已启用此限制。'
            : blacklist
              ? '黑名单优先。此开关控制面板规则，主人通过聊天设置的封禁即时生效，移除对应规则即可解除。'
              : '沙盒的所有会话均在白名单内。其他机器人需先私聊验证码绑定主人，再按名单接收消息。'
        }
        right={
          blacklist && (
            <Switch
              title={'启用' + title}
              on={inherited || enabled(platform === '*' ? settings : local)}
              disabled={inherited}
              onChange={setLimit}
            />
          )
        }
      >
        {!blacklist && (
          <p className="ab-desc">
            绑定主人后，直接跟机器人私聊说你要把哪个群加到白名单里，机器人就会帮你加好。这里不需要手动编辑，除非你要精确添加或者是添加多个群。
          </p>
        )}
        {blacklist && (
          <div className="ab-flex" style={{ alignItems: 'center' }}>
            <span>配置范围</span>
            <Select
              ariaLabel="配置范围"
              value={platform}
              onChange={setPlatform}
              options={[
                { value: '*', label: '所有平台' },
                ...platforms.map((p) => ({ value: p, label: p === 'sandbox' ? '沙盒' : p })),
              ]}
            />
          </div>
        )}
      </Card>
      {!blacklist && (
        <Card
          title="允许机器人的所有会话"
          desc="允许该机器人接收所有群、频道和私聊。启用的黑名单仍然优先。"
        >
          {displayedBots.length ? (
            displayedBots.map(({ platform: p, botId, name, selfId }) => {
              const matches = (row) => row.platform === p && row.botId === botId
              return (
                <div key={JSON.stringify([p, botId])} className="ab-list-row">
                  <div className="ab-list-main">
                    <b>{name}</b>
                    <small>{p + ' · ' + (selfId || botId)}</small>
                  </div>
                  <Switch
                    title={'允许 ' + name + ' 的所有会话'}
                    on={allBots.some(matches)}
                    onChange={(on) =>
                      change({
                        allBots: on
                          ? [...allBots.filter((row) => !matches(row)), { platform: p, botId }]
                          : allBots.filter((row) => !matches(row)),
                      })
                    }
                  />
                </div>
              )
            })
          ) : (
            <p className="ab-muted">这个范围内还没有机器人。可在「平台 → 机器人」中添加。</p>
          )}
        </Card>
      )}
      {lists
        .filter((list) => blacklist === list.key.startsWith('blocked'))
        .map(({ key, title, target }) => (
          <Card
            key={key}
            title={title}
            desc={
              key === 'groups'
                ? '选择机器人后，可填写完整 ID 或前缀，例如 fix:*。单独填 * 可放行该范围内的所有群和频道。私聊单独配置。'
                : undefined
            }
          >
            <RuleList
              key={platform}
              rules={settings[key] || []}
              setRules={(next) => change({ [key]: next })}
              accounts={accounts}
              platform={platform}
              target={target}
              listKey={key}
            />
          </Card>
        ))}
    </div>
  )
}
