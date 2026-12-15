import React, { Fragment, useEffect, useRef, useState } from '../../core/ui/react.ts'
import { get } from '../../core/api/api.ts'
import { isChatId, ownerIds } from '../../core/ui/format.ts'
import { modOn } from '../../core/nav.ts'
import { confirmAction } from '../../core/ui/dialog.ts'
import { isAccountEnabled } from '../../core/ui/BotAccount.tsx'
import { Btn, Card, ContactPicker, Empty, Row, Seg, Select, Switch, cx } from '../../core/ui/ui.ts'
import { PersonMemoryReset } from '../../../packages/modules/memory/web/People.tsx'
import { loadContactPage, peekContacts, rememberContactPage } from './contacts-cache.ts'
import { contactDetail, contactTitle } from './contact-label.ts'
import { usePermissionSave } from './permission-save.ts'
import { isAutoFilledWechatId } from '../../../src/core/config/wechat-service-account.ts'

const PAGE = 40
const LABEL_STORE = 'aurabot-private-user-labels-v2'
type FriendRow = {
  id: string
  name?: string
  remark?: string
  nick?: string
  wxid?: string
  alias?: string
  account?: string
  resolved?: boolean
}
type LabelMap = Record<string, { name?: string; wxid?: string; alias?: string }>

function readStoredLabels(): LabelMap {
  try {
    const raw = sessionStorage.getItem(LABEL_STORE)
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

export function PrivatePermissions({ st, toast, reload }) {
  const [catalog, setCatalog] = useState(null)
  const [friendResult, setFriendResult] = useState({ account: '', rows: [] })
  const [friendAccount, setFriendAccount] = useState('')
  const [loadingFriends, setLoadingFriends] = useState(false)
  const friendRequest = useRef(0)
  const [accountNames, setAccountNames] = useState({})
  const enabledAccounts = (st.connections || []).filter(
    (row) => isAccountEnabled(row) && row.platform && row.id,
  )
  const onlineAccounts = enabledAccounts.filter((row) => row.status === 'online')
  // 没在线也列出已启用实例，方便选机器人；补名优先用在线的
  const pickerAccounts = onlineAccounts.length ? onlineAccounts : enabledAccounts
  const accountKey = pickerAccounts
    .map((row) => row.platform + '/' + row.id + '/' + (row.selfId || '') + '/' + row.status)
    .join(',')
  useEffect(() => {
    let alive = true
    const missing = onlineAccounts.filter((row) => row.selfId && !accountNames[row.selfId])
    if (!missing.length) return
    ;(async () => {
      const patch: Record<string, { name?: string; wxid?: string }> = {}
      for (const row of missing) {
        try {
          const r = await get(
            `/permissions/names?platform=${encodeURIComponent(row.platform)}&botId=${encodeURIComponent(row.id)}&ids=${encodeURIComponent(row.selfId)}`,
          )
          if (r?.ok) {
            const name = r.names?.[row.selfId]
            const wxid = r.wxids?.[row.selfId]
            const alias = r.aliases?.[row.selfId]
            if (name || wxid || alias) patch[row.selfId] = { name, wxid: alias || wxid }
          }
        } catch {
          // 解析不到就用 selfId 兜底
        }
      }
      if (alive && Object.keys(patch).length)
        setAccountNames((prev) => ({ ...(prev as object), ...patch }))
    })()
    return () => {
      alive = false
    }
  }, [accountKey])

  const nameMap = accountNames as Record<string, { name?: string; wxid?: string }>
  const accounts = pickerAccounts.map((row) => {
    const hit = nameMap[row.selfId] || {}
    const label = hit.name || hit.wxid || row.appId || row.selfId || row.id
    return {
      value: JSON.stringify([row.platform, row.id]),
      label,
      desc: [row.platform, row.status === 'online' ? '' : row.status].filter(Boolean).join(' · '),
    }
  })
  // 默认选中第一台，否则补名/好友表都不会跑，列表只会剩裸 ID
  const selectedAccount = accounts.some((row) => row.value === friendAccount)
    ? friendAccount
    : accounts[0]?.value || ''
  const friendRows = (friendResult as { account: string; rows: FriendRow[] }).rows || []
  const friends =
    (friendResult as { account: string }).account === selectedAccount ? friendRows : []
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('allowed')
  const [selected, setSelected] = useState('')
  const [view, setView] = useState('list')
  const [visibleCount, setVisibleCount] = useState(PAGE)
  const [quickId0, setQuickId] = useState('')
  const [batchOpen, setBatchOpen] = useState(false)
  const [batchText, setBatchText] = useState('')
  /** 添加时选中的展示名 + /permissions/names 补全，避免列表只剩裸 ID */
  const [knownLabels, setKnownLabels] = useState(readStoredLabels)
  const { busy, apply, applyMany } = usePermissionSave(toast, reload)
  useEffect(() => {
    try {
      sessionStorage.setItem(LABEL_STORE, JSON.stringify(knownLabels))
    } catch {
      // 忽略存储失败
    }
  }, [knownLabels])
  const modules = (st.modules || []).map(({ id, running, commands }) => [id, running, commands])
  const catalogVersion = JSON.stringify(modules)

  useEffect(() => {
    let active = true
    get('/permissions/catalog').then((r) => {
      if (active) setCatalog(r)
    })
    return () => {
      active = false
    }
  }, [catalogVersion])

  const [friendsMore, setFriendsMore] = useState(false)
  const [pickerQ, setPickerQ] = useState('')
  const pickerTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const loadFriends = async (
    force = false,
    opts: { append?: boolean; q?: string } = {},
  ) => {
    if (!selectedAccount) return
    const [platform, botId] = JSON.parse(selectedAccount)
    const append = Boolean(opts.append)
    const q = String(opts.q ?? '').trim()
    const peek = !q && !append ? peekContacts(platform, botId, 'friends') : null
    if (peek?.friends?.length && friendResult.account !== selectedAccount) {
      setFriendResult({ account: selectedAccount, rows: peek.friends as FriendRow[] })
      setFriendsMore(Boolean(peek.more))
    }
    if (!force && !append && !q && friendResult.account === selectedAccount && friends.length) {
      const fresh = peek && Date.now() - peek.at < 60_000
      if (fresh) return
    }
    const request = ++friendRequest.current
    const hasCached =
      Boolean(peek?.friends?.length) ||
      (friendResult.account === selectedAccount && friends.length > 0)
    if (!hasCached && !append) setLoadingFriends(true)
    try {
      const r = await loadContactPage(platform, botId, {
        kind: 'friends',
        limit: 40,
        offset: append ? friends.length : 0,
        q,
      })
      if (request !== friendRequest.current) return
      if (r.ok) {
        if (append) {
          const remembered = rememberContactPage(platform, botId, 'friends', r, !q)
          setFriendResult({
            account: selectedAccount,
            rows: (q
              ? [
                  ...friends,
                  ...r.friends.filter((row) => !friends.some((f) => f.id === row.id)),
                ]
              : remembered.friends) as FriendRow[],
          })
        } else {
          setFriendResult({ account: selectedAccount, rows: r.friends as FriendRow[] })
          if (!q) rememberContactPage(platform, botId, 'friends', r, false)
        }
        setFriendsMore(r.more)
      } else if (!hasCached && !append) toast(r.message || '读取好友失败', 'err')
    } catch (error) {
      if (request === friendRequest.current && !hasCached && !append)
        toast(error.message || '读取好友失败', 'err')
    } finally {
      if (request === friendRequest.current) setLoadingFriends(false)
    }
  }

  useEffect(() => {
    if (!selectedAccount) return
    const [platform, botId] = JSON.parse(selectedAccount)
    const peek = peekContacts(platform, botId, 'friends')
    if (peek?.friends?.length) {
      setFriendResult({ account: selectedAccount, rows: peek.friends as FriendRow[] })
      setFriendsMore(Boolean(peek.more))
    }
    void loadFriends()
  }, [selectedAccount])

  useEffect(() => {
    setVisibleCount(PAGE)
  }, [query, filter, selectedAccount])

  const cfg = st.config
  const owners = ownerIds(cfg)
  const privateAllow = (cfg.allow.private || []).map(String)
  const isOpen = (userId) => privateAllow.includes(String(userId))
  const saved = [
    cfg.allow.private,
    ...Object.values(cfg.capabilityAllow || {}),
    ...Object.values(cfg.commandAllow || {}),
  ]
  const ids = [...new Set(saved.flat().map(String))].filter((id) => !owners.has(id))
  const authorizedKey = ids.join(',')
  const friendMap = new Map<string, FriendRow>(
    (friends as FriendRow[]).map((row) => [String(row.id), row]),
  )
  const rememberLabel = (userId: string, label?: { name?: string; wxid?: string; alias?: string }) => {
    const id = String(userId)
    const name = String(label?.name || '').trim()
    const wxid = String(label?.wxid || '').trim()
    const alias = String(label?.alias || '').trim()
    if (!name && !wxid && !alias) return
    if (name && name === id && !wxid && !alias) return
    setKnownLabels((prev) => ({
      ...prev,
      [id]: {
        ...(prev[id] || {}),
        ...(name && name !== id ? { name } : {}),
        ...(wxid ? { wxid } : {}),
        ...(alias ? { alias } : {}),
      },
    }))
  }
  const labels = knownLabels as Record<string, { name?: string; wxid?: string; alias?: string }>
  const titleOf = (userId: string) => {
    const id = String(userId)
    const f = friendMap.get(id)
    const known = labels[id]
    return contactTitle(id, {
      name: known?.name || f?.name,
      remark: f?.remark,
      nick: f?.nick,
      alias: known?.alias || f?.alias,
      wxid: known?.wxid || f?.wxid,
      account: f?.account,
    })
  }
  const subOf = (userId: string) => {
    const id = String(userId)
    const f = friendMap.get(id)
    const known = labels[id]
    return contactDetail(id, {
      name: known?.name || f?.name,
      remark: f?.remark,
      nick: f?.nick,
      alias: known?.alias || f?.alias,
      wxid: known?.wxid || f?.wxid,
      account: f?.account,
    })
  }
  // 好友表到位后，把已授权用户的备注/昵称写进展示缓存
  useEffect(() => {
    if (!friends.length || !ids.length) return
    setKnownLabels((prev) => {
      const next = { ...(prev as LabelMap) }
      let changed = false
      for (const userId of ids) {
        const f = friendMap.get(userId)
        if (!f) continue
        const rawName = String(
          f.resolved === false ? f.remark || f.nick || '' : f.name || '',
        ).trim()
        const name =
          rawName && rawName !== userId && !isAutoFilledWechatId(rawName) ? rawName : ''
        const wxid = String(f.wxid || '').trim()
        const alias = String(f.alias || '').trim()
        const searchable = alias && !isAutoFilledWechatId(alias) ? alias : ''
        if (!name && !wxid && !searchable) continue
        const cur = next[userId] || {}
        const patch = {
          ...cur,
          ...(name ? { name } : {}),
          ...(wxid ? { wxid } : {}),
          ...(searchable ? { alias: searchable } : {}),
        }
        if (patch.name === cur.name && patch.wxid === cur.wxid && patch.alias === cur.alias)
          continue
        next[userId] = patch
        changed = true
      }
      return changed ? next : prev
    })
  }, [friends, authorizedKey])

  useEffect(() => {
    if (!ids.length) return
    const account =
      selectedAccount ||
      (onlineAccounts[0]
        ? JSON.stringify([onlineAccounts[0].platform, onlineAccounts[0].id])
        : '')
    if (!account) return
    const [platform, botId] = JSON.parse(account)
    const missing = ids
      .filter((userId) => {
        const title = titleOf(userId)
        return !title || title === userId
      })
      .slice(0, 20)
    if (!missing.length) return
    let alive = true
    ;(async () => {
      try {
        const r = await get(
          '/permissions/names?' +
            new URLSearchParams({ platform, botId, ids: missing.join(',') }).toString(),
        )
        if (!alive || !r?.ok) return
        for (const userId of missing) {
          const name = r.names?.[userId]
          const wxid = r.wxids?.[userId]
          const alias = r.aliases?.[userId]
          if (name || wxid || alias) rememberLabel(userId, { name, wxid, alias })
        }
      } catch {
        // 解析失败就继续显示 ID
      }
    })()
    return () => {
      alive = false
    }
  }, [authorizedKey, selectedAccount, accountKey])
  const statusOf = (userId: string) =>
    isOpen(userId) ? 'allowed' : ids.includes(userId) ? 'paused' : 'none'
  const q = query.trim().toLowerCase()
  const pool = [...new Set([...ids, ...friendMap.keys()])].filter((userId) => !owners.has(userId))
  const matching = pool.filter((userId) => {
    const status = statusOf(userId)
    if (!q) {
      if (filter === 'allowed') return status === 'allowed' || status === 'paused'
      if (filter === 'friends') return friendMap.has(userId)
      return true
    }
    const f = friendMap.get(userId)
    const known = labels[userId]
    const hit = [
      userId,
      titleOf(userId),
      known?.name,
      known?.alias,
      known?.wxid,
      f?.name,
      f?.remark,
      f?.nick,
      f?.alias,
      f?.wxid,
      f?.account,
    ].some((v) =>
      String(v || '')
        .toLowerCase()
        .includes(q),
    )
    if (!hit) return false
    if (filter === 'allowed') return status === 'allowed' || status === 'paused'
    if (filter === 'friends') return friendMap.has(userId)
    return true
  })
  const entries = matching.slice(0, visibleCount)
  const hasMore = matching.length > entries.length
  const id = selected
  const open = Boolean(id && isOpen(id))
  const has = (key) =>
    key === 'chat'
      ? open
      : (cfg.capabilityAllow?.[key] || cfg.commandAllow?.[key] || []).includes(id)
  const permissions = catalog?.list || []
  const known = new Set(permissions.map(({ key }) => key))
  const inactive = Object.keys(cfg.commandAllow || {}).filter((key) => has(key) && !known.has(key))
  const quickId = quickId0.trim()
  const canQuickAdd = isChatId(quickId) && !owners.has(quickId) && !isOpen(quickId)
  const addPrivate = async (userId) => {
    const target = String(userId)
    if (!isChatId(target) || owners.has(target)) return
    const f = friendMap.get(target)
    if (f)
      rememberLabel(target, {
        name: f.resolved === false ? f.remark || f.nick || '' : f.name,
        wxid: f.wxid,
        alias: f.alias,
      })
    if (await apply(target, 'private', { chat: true })) {
      setSelected(target)
      setQuickId('')
      setView('detail')
    }
  }
  /** 从私聊白名单与全部功能/命令授权里移除此人 */
  const clearPrivate = async (userId: string) => {
    const target = String(userId)
    if (!isChatId(target) || owners.has(target)) return
    const label = titleOf(target)
    if (!(await confirmAction(`清除「${label}」的全部私聊授权？关闭私聊并撤销已开的功能和命令。`)))
      return
    const changes: Record<string, boolean> = { chat: false }
    for (const item of permissions) {
      if (item.key && item.key !== 'chat') changes[item.key] = false
    }
    for (const [key, list] of Object.entries(cfg.capabilityAllow || {})) {
      if (Array.isArray(list) && list.map(String).includes(target)) changes[key] = false
    }
    for (const [key, list] of Object.entries(cfg.commandAllow || {})) {
      if (Array.isArray(list) && list.map(String).includes(target)) changes[key] = false
    }
    if (await apply(target, 'private', changes)) {
      if (selected === target) {
        setSelected('')
        setView('list')
      }
    }
  }
  const batchTokens = batchText.split(/[\s,，;；、]+/).filter(Boolean)
  const batchValid: string[] = batchTokens.filter(isChatId)
  const batchUnique = [...new Set(batchValid)]
  const ownerCount = batchUnique.filter((value) => owners.has(value)).length
  const batchIds = batchUnique.filter((value) => !owners.has(value))
  const batchAdd = batchIds.filter((value) => !isOpen(value))
  const tooManyBatchAdd = batchAdd.length > 500
  const batchDuplicates = batchValid.length - batchUnique.length
  const batchInvalid = batchTokens.length - batchValid.length

  const openDetail = (userId: string) => {
    setSelected(userId)
    setView('detail')
  }
  const backToList = () => setView('list')

  const toggle = ({ key, label, description }) => {
    const publicFeature =
      (key === 'image' && cfg.imageGen.ownerOnly === false) ||
      (key === 'song' && cfg.song.ownerOnly === false)
    const hint = publicFeature ? `${description}。当前功能对所有白名单会话开放。` : description
    return (
      <Row key={key} label={label} hint={hint}>
        <Switch
          on={has(key)}
          title={label}
          disabled={busy || !id}
          onChange={(value) => apply(id, 'private', { [key]: value })}
        />
      </Row>
    )
  }

  const badge = (userId: string) => {
    const status = statusOf(userId)
    if (status === 'allowed') return <span className="ab-access-badge on">允许私聊</span>
    if (status === 'paused') return <span className="ab-access-badge warn">已暂停</span>
    return <span className="ab-access-badge off">未授权</span>
  }

  const directory = (
    <Card title="私聊用户" className="ab-access-dir" desc="选好友管理授权；添加与查看分开。">
      <div className="ab-access-toolbar">
        <Select
          ariaLabel="好友所属机器人"
          options={accounts}
          value={selectedAccount}
          placeholder={accounts.length ? '选择机器人' : '暂无可用机器人'}
          onChange={(value) => {
            friendRequest.current++
            setLoadingFriends(false)
            setSelected('')
            setView('list')
            setFriendAccount(value)
          }}
        />
        <Btn
          small
          kind="ghost"
          disabled={!selectedAccount || loadingFriends}
          onClick={() => loadFriends(true)}
        >
          {loadingFriends ? '读取中…' : '刷新'}
        </Btn>
      </div>
      <input
        className="ab-input wide"
        style={{ width: '100%', marginTop: 8 }}
        value={query}
        aria-label="搜索已授权用户或好友昵称"
        placeholder="搜索备注 / 昵称 / ID"
        onChange={(e) => setQuery(e.target.value)}
        data-empty={(query ?? '') === '' || undefined}
      />
      <div className="ab-access-filters" style={{ marginTop: 8 }}>
        <Seg
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'allowed', label: '已授权' },
            { value: 'friends', label: '好友' },
            { value: 'all', label: '全部' },
          ]}
        />
        <span className="ab-muted ab-small">{matching.length} 人</span>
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
        {entries.map((userId) => (
          <div key={userId} className="ab-access-row">
            <button
              type="button"
              className={cx('ab-access-item', userId === id && view === 'detail' && 'on')}
              aria-pressed={userId === id}
              disabled={busy}
              onClick={() => openDetail(userId)}
            >
              <span className="ab-access-item-main">
                <b>{titleOf(userId)}</b>
                {subOf(userId) ? <small>{subOf(userId)}</small> : null}
              </span>
              {badge(userId)}
            </button>
            {statusOf(userId) === 'none' ? (
              <Btn small kind="ghost" disabled={busy} onClick={() => addPrivate(userId)}>
                授权
              </Btn>
            ) : (
              <Btn
                small
                kind="ghost"
                disabled={busy}
                title="清除全部私聊授权"
                onClick={() => clearPrivate(userId)}
              >
                清除
              </Btn>
            )}
          </div>
        ))}
        {!entries.length ? (
          <p className="ab-muted ab-small">
            {loadingFriends
              ? '正在读取好友…'
              : q
                ? '没有匹配的用户'
                : filter === 'allowed'
                  ? '还没有授权用户。点下方添加，或切到「好友」从通讯录选。'
                  : '读取好友后可按昵称授权；也可直接添加用户 ID。'}
          </p>
        ) : null}
        {hasMore || friendsMore ? (
          <div className="ab-access-more">
            <Btn
              small
              kind="ghost"
              onClick={() => {
                if (matching.length > entries.length) setVisibleCount((n) => n + PAGE)
                else if (friendsMore) void loadFriends(false, { append: true, q: query })
              }}
            >
              {matching.length > entries.length
                ? `加载更多（还剩 ${matching.length - entries.length}）`
                : '加载更多'}
            </Btn>
          </div>
        ) : null}
      </div>
      <div className="ab-access-footer-cta">
        <Btn kind="primary" onClick={() => setView('add')}>
          添加用户
        </Btn>
      </div>
      <div className="ab-access-desk-add" style={{ marginTop: 10 }}>
        <Btn small kind="primary" onClick={() => setView(view === 'add' ? 'list' : 'add')}>
          {view === 'add' ? '收起添加' : '添加用户'}
        </Btn>
      </div>
      {view === 'add' ? (
        <div className="ab-access-add-panel">
          <b>添加私聊用户</b>
          <ContactPicker
            ariaLabel="选择好友添加"
            value={quickId0}
            showIdentity
            remoteFilter
            hasMoreRemote={friendsMore}
            onLoadMore={() => void loadFriends(false, { append: true, q: pickerQ })}
            onQueryChange={(next) => {
              setPickerQ(next)
              if (pickerTimer.current) clearTimeout(pickerTimer.current)
              pickerTimer.current = setTimeout(() => {
                void loadFriends(true, { q: next })
              }, 200)
            }}
            placeholder={
              !selectedAccount
                ? '先选择机器人'
                : loadingFriends
                  ? '正在读取好友…'
                  : friends.length
                    ? '搜索好友备注/昵称，或粘贴 ID'
                    : '粘贴用户 ID'
            }
            emptyLabel="可直接粘贴数字 ID 或微信号"
            onOpen={() => {
              if (selectedAccount && !loadingFriends) void loadFriends()
            }}
            options={[
              ...friends.map((f) => ({
                value: f.id,
                label:
                  f.resolved === false
                    ? `${f.name || f.alias || f.wxid || f.id}（未取到昵称）`
                    : f.name || f.id,
                desc:
                  f.resolved === false
                    ? f.wxid || undefined
                    : [
                        f.remark && f.nick && f.remark !== f.nick ? f.nick : '',
                        f.alias || f.wxid || f.id,
                      ]
                        .filter(Boolean)
                        .join(' · ') || undefined,
              })),
            ]}
            customOption={(text) => {
              const raw = text.trim()
              if (!isChatId(raw) || owners.has(raw)) return null
              return { value: raw, label: raw, desc: '按输入的 ID 添加' }
            }}
            onChange={(next) => {
              const id = String(next)
              setQuickId(id)
              const f = friendMap.get(id)
              if (f) {
                rememberLabel(id, {
                  name: f.resolved === false ? f.remark || f.nick || '' : f.name,
                  wxid: f.wxid,
                  alias: f.alias,
                })
              }
            }}
          />
          <div className="ab-flex" style={{ flexWrap: 'wrap', gap: 8 }}>
            <Btn kind="primary" disabled={busy || !canQuickAdd} onClick={() => addPrivate(quickId)}>
              添加私聊
            </Btn>
            <Btn small kind="ghost" onClick={() => setBatchOpen(!batchOpen)}>
              {batchOpen ? '收起批量' : '批量粘贴'}
            </Btn>
            <Btn small kind="ghost" onClick={backToList}>
              取消
            </Btn>
          </div>
          {batchOpen ? (
            <Fragment>
              <textarea
                className="ab-textarea"
                style={{ width: '100%', minHeight: 76, boxSizing: 'border-box' }}
                value={batchText}
                aria-label="批量用户 ID 列表"
                placeholder="粘贴用户 ID，支持换行、空格、逗号或顿号"
                onChange={(e) => setBatchText(e.target.value)}
                data-empty={(batchText ?? '') === '' || undefined}
              />
              <div className="ab-flex" style={{ flexWrap: 'wrap', gap: 8 }}>
                <span className="ab-muted ab-small">{`可新增 ${batchAdd.length} · 重复 ${batchDuplicates} · 跳过主人 ${ownerCount} · 无效 ${batchInvalid}`}</span>
                <div className="ab-spacer" />
                <Btn
                  small
                  kind="primary"
                  disabled={busy || !batchAdd.length || tooManyBatchAdd}
                  onClick={async () => {
                    if (await applyMany(batchAdd)) {
                      setBatchText('')
                      setView('list')
                    }
                  }}
                >{`批量添加 ${batchAdd.length} 人`}</Btn>
              </div>
            </Fragment>
          ) : null}
        </div>
      ) : null}
    </Card>
  )

  const detail = !id ? (
    <Card className="ab-access-detail">
      <Empty text="从左侧选择一位用户来管理授权" />
    </Card>
  ) : (
    <Card className="ab-access-detail">
      <div className="ab-access-detail-head">
        <button type="button" className="ab-btn sm ab-access-mobile-only" onClick={backToList}>
          返回
        </button>
        <div className="ab-access-detail-title">
          <b>{titleOf(id)}</b>
          {subOf(id) ? <small>{subOf(id)}</small> : titleOf(id) !== id ? <small>{id}</small> : null}
        </div>
        {badge(id)}
      </div>
      <div className="ab-access-hero">
        <div className="ab-label">
          <b>允许私聊</b>
          <small>关闭会暂停其他授权，重新开启即可恢复。</small>
        </div>
        <Switch
          on={open}
          title="允许私聊"
          disabled={busy}
          onChange={(value) => apply(id, 'private', { chat: value })}
        />
      </div>
      {!open ? (
        <p className="ab-muted ab-small">这个人目前无法私聊。可以先选好功能，开启私聊后生效。</p>
      ) : null}
      {catalog?.ok === false ? (
        <p className="ab-note err">{catalog.message || '读取可授权项失败'}</p>
      ) : null}
      {catalog?.ok ? (
        <Fragment>
          <div className="ab-flex" style={{ margin: '4px 0 10px', flexWrap: 'wrap', gap: 8 }}>
            <Btn
              small
              disabled={busy || (open && has('help') && has('reset'))}
              onClick={() => apply(id, 'private', { chat: true, help: true, reset: true })}
            >
              {open ? '授予会话自助' : '开放私聊和会话自助'}
            </Btn>
            <span className="ab-muted ab-small">包含 /help、/reset</span>
          </div>
          {['功能', '命令', '扩展命令'].map((group) => {
            const items = permissions.filter((item) => item.group === group)
            if (!items.length) return null
            return (
              <section key={group} className="ab-access-section">
                <h4>{group}</h4>
                <div className="ab-access-options">{items.map(toggle)}</div>
              </section>
            )
          })}
          {inactive.length ? (
            <section className="ab-access-section">
              <h4>当前不可用的授权</h4>
              <div className="ab-access-options">
                {inactive.map((key) =>
                  toggle({
                    key,
                    label: key,
                    description: '此模块命令未启用或已停止开放，可以撤销原授权。',
                  }),
                )}
              </div>
            </section>
          ) : null}
        </Fragment>
      ) : null}
      {modOn(st, 'memory') ? (
        <section className="ab-access-section">
          <h4>用户记忆</h4>
          <Row label="清理记忆">
            <PersonMemoryReset key={id} qq={id} toast={toast} />
          </Row>
        </section>
      ) : null}
      {ids.includes(id) || open ? (
        <section className="ab-access-section ab-access-danger">
          <h4>清除授权</h4>
          <p className="ab-muted ab-small" style={{ margin: '0 0 8px' }}>
            从私聊白名单移除，并撤销此人已开的功能和命令授权。
          </p>
          <Btn kind="ghost" disabled={busy} onClick={() => clearPrivate(id)}>
            清除全部授权
          </Btn>
        </section>
      ) : null}
    </Card>
  )

  return (
    <div
      className={cx(
        'ab-access-master',
        view === 'detail' && 'is-detail',
        view === 'add' && 'is-add',
      )}
    >
      {directory}
      {detail}
    </div>
  )
}
