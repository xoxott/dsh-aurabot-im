import { sandboxAdapterId } from '../../../src/core/bot/sandbox.ts'
import React from '../../core/ui/react.ts'
import {
  type InboundAccess,
  type InboundRule,
  defaultInboundAccess,
} from '../../../src/chat/inbound/filter/global-access.ts'
import { isAccountEnabled } from '../../core/ui/bot-account.ts'
import { useEffect, useRef, useState } from '../../core/ui/react.ts'
import { Btn, Card, ContactPicker, Select, Switch } from '../../core/ui/ui.ts'
import { get } from '../../core/api/api.ts'
import { contactDetail, contactTitle } from './contact-label.ts'
import {
  loadContactPage,
  peekContacts,
  rememberContactPage,
  type ContactKind,
} from './contacts-cache.ts'
import { isAutoFilledWechatId } from '../../../src/core/config/wechat-service-account.ts'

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

// v3：丢掉把 wxid_* 当成「名字」的脏缓存
const NAME_CACHE_KEY = 'aurabot:whitelist-labels:v3'
type Labels = Record<string, { name?: string; wxid?: string; alias?: string }>
const PAGE = 40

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
    // 存不下就算了
  }
}

interface Contact {
  id: string
  wxid?: string
  alias?: string
  name: string
  remark?: string
  nick?: string
  resolved?: boolean
}

function RuleList({ rules, setRules, accounts, platform, target, listKey }) {
  const [accountKey, setAccountKey] = useState('')
  const available: Account[] = accounts.filter((a) => platform === '*' || a.platform === platform)
  const keyFor = (a: Account) => JSON.stringify([a.platform, a.id])
  const selected = available.find((a) => keyFor(a) === accountKey)
  const rulePlatform = selected?.platform ?? platform
  const botId = selected?.id ?? ''
  const [id, setId] = useState('')
  const [adding, setAdding] = useState(false)
  const [listQuery, setListQuery] = useState('')
  const [visibleCount, setVisibleCount] = useState(PAGE)
  const [contacts, setContacts] = useState({ friends: [], groups: [] } as {
    friends: Contact[]
    groups: Contact[]
  })
  const [contactsMore, setContactsMore] = useState(false)
  const [contactQ, setContactQ] = useState('')
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [loadError, setLoadError] = useState('')
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [labels, setLabels] = useState(readLabels() as Labels)
  const mergeLabels = (patch: Labels) =>
    setLabels((prev: Labels) => {
      const next: Labels = { ...prev }
      for (const [cid, v] of Object.entries(patch)) {
        const merged = { ...next[cid], ...v }
        if (merged.name || merged.wxid) next[cid] = merged
      }
      writeLabels(next)
      return next
    })
  const wantsFriends = listKey === 'privateUsers' || listKey === 'blockedUsers'
  const wanted = wantsFriends ? 'friends' : 'groups'
  const candidates: Contact[] = (contacts as Record<string, Contact[]>)[wanted] ?? []
  const kindLabel = wantsFriends ? '好友' : '群'
  const fieldsOf = (value: string): Contact => {
    const hit =
      [...contacts.friends, ...contacts.groups].find((c) => c.id === value) || ({} as Contact)
    const known = labels[value] || {}
    return {
      id: value,
      name: known.name || hit.name || '',
      remark: hit.remark || '',
      nick: hit.nick || '',
      alias: known.alias || hit.alias || '',
      wxid: known.wxid || hit.wxid || '',
      resolved: hit.resolved,
    }
  }
  const titleOf = (value: string) => contactTitle(value, fieldsOf(value))
  const detailOf = (value: string) => contactDetail(value, fieldsOf(value))
  const ruleIds = rules.map((r) => r.id).join(',')
  useEffect(() => {
    if (!available.length) return
    void resolveRuleNames(rules)
  }, [ruleIds, accountKey, available.map((a) => a.id).join(',')])

  useEffect(() => {
    setVisibleCount(PAGE)
  }, [listQuery, accountKey])

  async function resolveRuleNames(list: Array<{ id: string; platform?: string; botId?: string }>) {
    const dirtyName = (name?: string, id?: string) =>
      !name || name === id || isAutoFilledWechatId(name)
    // 按规则所属机器人分组点查，避免用错账号的通讯录把名字解析歪
    const groups = new Map<string, { account: Account; ids: string[] }>()
    for (const rule of list) {
      const rid = String(rule.id || '').trim()
      if (!rid) continue
      const account =
        available.find(
          (a) =>
            (!rule.platform || rule.platform === '*' || a.platform === rule.platform) &&
            (!rule.botId || a.id === rule.botId),
        ) ||
        selected ||
        available[0]
      if (!account) continue
      const known = labels[rid]
      if (known?.name && known?.wxid && !dirtyName(known.name, rid)) continue
      const key = account.platform + '\0' + account.id
      const bucket = groups.get(key) || { account, ids: [] }
      if (!bucket.ids.includes(rid)) bucket.ids.push(rid)
      groups.set(key, bucket)
    }
    for (const { account, ids } of groups.values()) {
      const wanted = ids.slice(0, 20)
      if (!wanted.length) continue
      try {
        const r = await get(
          '/permissions/names?platform=' +
            encodeURIComponent(account.platform) +
            '&botId=' +
            encodeURIComponent(account.id) +
            '&ids=' +
            encodeURIComponent(wanted.join(',')),
        )
        if (!r?.ok) continue
        const patch: Labels = {}
        for (const rid of wanted) {
          const rawName = String(r.names?.[rid] || '').trim()
          const name = dirtyName(rawName, rid) ? '' : rawName
          const wxid = String(r.wxids?.[rid] || '').trim()
          const alias = String(r.aliases?.[rid] || '').trim()
          if (name || wxid || alias)
            patch[rid] = {
              ...(name ? { name } : {}),
              ...(wxid ? { wxid } : {}),
              ...(alias && !isAutoFilledWechatId(alias) ? { alias } : {}),
            }
        }
        if (Object.keys(patch).length) mergeLabels(patch)
      } catch {
        // 解析不到就继续显示 ID
      }
    }
  }

  async function loadContacts(
    a: Account,
    opts: { q?: string; append?: boolean; quiet?: boolean } = {},
  ) {
    const kind: ContactKind = wantsFriends ? 'friends' : 'groups'
    const q = String(opts.q ?? contactQ).trim()
    const append = Boolean(opts.append)
    const current = wantsFriends ? contacts.friends : contacts.groups
    const offset = append ? current.length : 0
    if (append) {
      if (loadingMore || !contactsMore) return
      setLoadingMore(true)
    } else if (!opts.quiet) {
      if (!q) {
        const peek = peekContacts(a.platform, a.id, kind)
        if (peek && (peek.friends.length || peek.groups.length)) {
          setContacts({ friends: peek.friends as Contact[], groups: peek.groups as Contact[] })
          setContactsMore(Boolean(peek.more))
          setLoadError('')
          if (Date.now() - peek.at < 60_000) return
        }
      }
      if (!current.length) setLoading(true)
    }
    setLoadError('')
    try {
      const r = await loadContactPage(a.platform, a.id, { kind, q, limit: 40, offset })
      if (!r.ok) {
        if (!append && !current.length) {
          setContacts({ friends: [], groups: [] })
          setContactsMore(false)
          setLoadError(String(r.message || '读取联系人失败'))
        }
        return
      }
      if (append) {
        setContacts((prev) => {
          const key = wantsFriends ? 'friends' : 'groups'
          const seen = new Set(prev[key].map((row) => row.id))
          const extra = (r[key] as Contact[]).filter((row) => !seen.has(row.id))
          return { ...prev, [key]: [...prev[key], ...extra] }
        })
        if (!q) rememberContactPage(a.platform, a.id, kind, r, true)
      } else {
        setContacts({ friends: r.friends as Contact[], groups: r.groups as Contact[] })
        if (!q) rememberContactPage(a.platform, a.id, kind, r, false)
      }
      setContactsMore(r.more)
      setLoadError('')
    } catch {
      if (!append && !current.length) {
        setContacts({ friends: [], groups: [] })
        setContactsMore(false)
        setLoadError('读取联系人失败')
      }
    } finally {
      setLoading(false)
      setLoadingMore(false)
    }
  }

  function onContactQuery(next: string) {
    setContactQ(next)
    if (!selected) return
    if (searchTimer.current) clearTimeout(searchTimer.current)
    searchTimer.current = setTimeout(() => {
      void loadContacts(selected, { q: next, quiet: true })
    }, 200)
  }

  const value = id.trim()
  const duplicate = rules.some(
    (rule) => rule.platform === rulePlatform && (rule.botId || '') === botId && rule.id === value,
  )
  const canAdd =
    value &&
    value.length <= 256 &&
    !/[\p{Cc}]/u.test(value) &&
    !duplicate &&
    (!accountKey || !!selected)

  const scopedRules = rules
    .map((rule: InboundRule, i: number) => ({ rule, i }))
    .filter(
      ({ rule }) =>
        (platform === '*' || rule.platform === platform) &&
        (() => {
          const needle = listQuery.trim().toLowerCase()
          if (!needle) return true
          const fields = fieldsOf(rule.id)
          return [
            rule.id,
            titleOf(rule.id),
            detailOf(rule.id),
            fields.remark,
            fields.nick,
            fields.alias,
            fields.wxid,
            rule.platform,
            rule.botId,
          ].some((x) =>
            String(x || '')
              .toLowerCase()
              .includes(needle),
          )
        })(),
    )
  const visibleRules = scopedRules.slice(0, visibleCount)
  const hasMore = scopedRules.length > visibleRules.length

  return (
    <div className="ab-grid">
      <div className="ab-access-toolbar">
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
          onChange={(next) => {
            setAccountKey(next)
            setId('')
            setContactQ('')
            setContactsMore(false)
            const account = available.find((a) => keyFor(a) === next)
            if (account) {
              void loadContacts(account)
              void resolveRuleNames(rules)
            } else {
              setContacts({ friends: [], groups: [] })
              setLoadError('')
            }
          }}
        />
        <Btn small kind="primary" onClick={() => setAdding((v) => !v)}>
          {adding ? '收起' : '添加'}
        </Btn>
      </div>

      {adding ? (
        <form
          className="ab-access-add-panel"
          onSubmit={(event) => {
            event.preventDefault()
            if (!canAdd) return
            setRules([...rules, { platform: rulePlatform, ...(botId && { botId }), id: value }])
            setId('')
            setAdding(false)
          }}
        >
          <b>添加{target}</b>
          <ContactPicker
            ariaLabel={target}
            value={id}
            showIdentity
            remoteFilter
            hasMoreRemote={contactsMore && !loadingMore}
            onLoadMore={() => {
              if (selected) void loadContacts(selected, { append: true })
            }}
            onQueryChange={onContactQuery}
            emptyLabel={
              !selected
                ? '先选择机器人，或粘贴 ID'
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
                ? '先选择机器人，或粘贴 ID'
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
                label:
                  c.resolved === false
                    ? `${c.name || c.alias || c.wxid || c.id}（未取到昵称）`
                    : c.name || c.id,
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
              ...(id && !candidates.some((c) => c.id === id)
                ? [{ value: id, label: titleOf(id) || id, desc: '手动填写' }]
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
              const looksLikeId =
                /^\d{5,}$/.test(raw) ||
                /^wxid_/i.test(raw) ||
                /@chatroom$/i.test(raw) ||
                /^gh_/i.test(raw) ||
                /^filehelper$/i.test(raw) ||
                (/^[A-Za-z][A-Za-z0-9_-]{5,}$/.test(raw) && /\d/.test(raw)) ||
                raw === '*' ||
                raw.includes(':*')
              if (!looksLikeId) return null
              return { value: raw, label: raw, desc: '通讯录里没有，按粘贴的 ID 添加' }
            }}
            onChange={(next) => setId(String(next))}
          />
          <div className="ab-flex" style={{ gap: 8 }}>
            <button type="submit" className="ab-btn primary" disabled={!canAdd}>
              确认添加
            </button>
            <Btn small kind="ghost" onClick={() => setAdding(false)}>
              取消
            </Btn>
          </div>
        </form>
      ) : null}

      <div className="ab-inbound-list-tools">
        <input
          className="ab-input"
          value={listQuery}
          aria-label="筛选名单"
          placeholder="筛选已添加条目"
          onChange={(e) => setListQuery(e.target.value)}
          data-empty={(listQuery ?? '') === '' || undefined}
        />
        <span className="ab-muted ab-small">{scopedRules.length} 条</span>
      </div>

      <div
        className="ab-access-list"
        onScroll={(e) => {
          if (!hasMore) return
          const el = e.currentTarget
          if (el.scrollTop + el.clientHeight >= el.scrollHeight - 48) {
            setVisibleCount((n) => n + PAGE)
          }
        }}
      >
        {visibleRules.map(({ rule, i }) => (
          <div key={JSON.stringify(rule) + i} className="ab-access-row">
            <div className="ab-access-item" style={{ cursor: 'default' }}>
              <span className="ab-access-item-main">
                <b>{titleOf(rule.id)}</b>
                <small>{detailOf(rule.id)}</small>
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
              </span>
            </div>
            <Btn small onClick={() => setRules(rules.filter((_, n) => n !== i))}>
              移除
            </Btn>
          </div>
        ))}
        {!visibleRules.length ? (
          <p className="ab-muted ab-small">
            {listQuery ? '没有匹配的条目' : '名单为空。点右上角「添加」从通讯录选择或粘贴 ID。'}
          </p>
        ) : null}
        {hasMore ? (
          <Btn small kind="ghost" onClick={() => setVisibleCount((n) => n + PAGE)}>
            加载更多（还剩 {scopedRules.length - visibleRules.length}）
          </Btn>
        ) : null}
      </div>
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
  const openBots = displayedBots.filter(({ platform: p, botId }) =>
    allBots.some((row) => row.platform === p && row.botId === botId),
  )
  return (
    <div className="ab-access-page">
      <Card
        title={title}
        desc={undefined}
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
        <details className="ab-access-section">
          <summary>说明</summary>
          <p className="ab-desc" style={{ marginTop: 8 }}>
            {inherited
              ? '所有平台已启用此限制。'
              : blacklist
                ? '黑名单优先。此开关控制面板规则，主人通过聊天设置的封禁即时生效，移除对应规则即可解除。'
                : '沙盒的所有会话均在白名单内。其他机器人需先私聊验证码绑定主人，再按名单接收消息。'}
          </p>
          {!blacklist ? (
            <p className="ab-desc">
              绑定主人后，直接跟机器人私聊说你要把哪个群加到白名单里，机器人就会帮你加好。这里不需要手动编辑，除非你要精确添加或者是添加多个群。
            </p>
          ) : null}
        </details>
        {blacklist ? (
          <div className="ab-flex" style={{ alignItems: 'center', marginTop: 8 }}>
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
        ) : null}
      </Card>
      {!blacklist ? (
        <details className="ab-card ab-access-section" open={openBots.length > 0 && openBots.length < 4}>
          <summary>
            允许机器人的所有会话
            {openBots.length ? (
              <span className="ab-muted"> · 已开 {openBots.length}</span>
            ) : null}
          </summary>
          <p className="ab-desc">允许该机器人接收所有群、频道和私聊。启用的黑名单仍然优先。</p>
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
        </details>
      ) : null}
      {lists
        .filter((list) => blacklist === list.key.startsWith('blocked'))
        .map(({ key, title: listTitle, target }) => (
          <Card
            key={key}
            title={listTitle}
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
