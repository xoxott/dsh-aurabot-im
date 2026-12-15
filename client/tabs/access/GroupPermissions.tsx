import React, { useEffect, useState } from '../../core/ui/react.ts'
import { isChannelId } from '../../../src/core/bot/id.ts'
import { clone, get } from '../../core/api/api.ts'
import { confirmAction } from '../../core/ui/dialog.ts'
import { pct, setPath } from '../../core/ui/format.ts'
import { Btn, Card, Empty, Row, Select, Switch, cx } from '../../core/ui/ui.ts'
import { usePermissionSave } from './permission-save.ts'

const PAGE = 40

/** 从在线机器人拉群名与可选群列表，避免群权限页只剩数字哈希 */
function useGroupCatalog(st) {
  const [labels, setLabels] = useState({})
  const [catalog, setCatalog] = useState([])
  const online = (st.connections || []).filter((row) => row.status === 'online' && row.id)
  const key = online.map((row) => row.platform + '/' + row.id).join(',')
  useEffect(() => {
    if (!key) return
    let alive = true
    ;(async () => {
      const next: Record<string, string> = {}
      const byId = new Map<string, { id: string; name: string; resolved: boolean }>()
      for (const row of online) {
        try {
          let offset = 0
          for (;;) {
            const r = await get(
              '/permissions/contacts?' +
                new URLSearchParams({
                  platform: row.platform,
                  botId: row.id,
                  kind: 'groups',
                  offset: String(offset),
                  limit: '100',
                }),
            )
            if (!r?.ok) break
            const groups = r.groups || []
            for (const g of groups) {
              const gid = String(g.id)
              const resolved = g.resolved !== false && Boolean(g.name) && String(g.name) !== gid
              if (resolved) next[gid] = String(g.name)
              const existing = byId.get(gid)
              if (!existing || (!existing.resolved && resolved)) {
                byId.set(gid, { id: gid, name: resolved ? String(g.name) : gid, resolved })
              }
            }
            if (!r.moreGroups || !groups.length) break
            offset += groups.length
          }
        } catch {
          // 单个机器人失败不影响其它
        }
      }
      if (!alive) return
      if (Object.keys(next).length) setLabels((prev) => ({ ...(prev as object), ...next }))
      setCatalog([...byId.values()])
    })()
    return () => {
      alive = false
    }
  }, [key])
  return { labels: labels as Record<string, string>, catalog }
}

function GroupDetail({ gid, draft, setDraft, labels, titleOf }) {
  const overrides = draft.group.overrides || {}
  const raw = overrides[gid]
  const o = raw && typeof raw === 'object' ? raw : {}
  const mode = draft.group.disabledGroups?.includes(gid)
    ? 'off'
    : (draft.group.moduleOnlyGroups || []).includes(gid)
      ? 'modules'
      : 'chat'
  const changeMode = (value) => {
    const n = clone(draft)
    n.allow.groups =
      value === 'off'
        ? n.allow.groups.filter((x) => x !== gid)
        : [...new Set([...n.allow.groups, gid])]
    const disabled = n.group.disabledGroups || []
    n.group.disabledGroups =
      value === 'off' ? [...new Set([...disabled, gid])] : disabled.filter((x) => x !== gid)
    const restricted = n.group.moduleOnlyGroups || []
    n.group.moduleOnlyGroups =
      value === 'chat'
        ? restricted.filter((x) => x !== gid)
        : value === 'modules'
          ? [...new Set([...restricted, gid])]
          : restricted
    n.group.overrides[gid] = { ...o }
    setDraft(n)
  }
  const chance = o.interjectChance ?? draft.group.interjectChance
  const proactive = (o.proactiveEnabled ?? draft.group.proactiveEnabled) !== false && chance > 0
  const engagedFlag = o.engagedEnabled ?? draft.group.engagedEnabled
  const engaged = typeof engagedFlag === 'boolean' ? engagedFlag : chance > 0
  const change = (key, value) => {
    const next = { ...o }
    if (value === '') delete next[key]
    else next[key] = value === 'on'
    setDraft(setPath(draft, 'group.overrides', { ...overrides, [gid]: next }))
  }
  return (
    <div className="ab-grid">
      <div className="ab-access-hero">
        <div className="ab-label">
          <b>群响应模式</b>
          <small>决定这个群是否交给 AI / 模块处理。</small>
        </div>
        <Select
          ariaLabel={'群 ' + titleOf(gid) + ' 响应模式'}
          value={mode}
          options={[
            { value: 'off', label: '不响应群消息' },
            { value: 'modules', label: '仅模块' },
            { value: 'chat', label: '允许 AI 聊天' },
          ]}
          onChange={changeMode}
        />
      </div>
      {mode === 'off' ? (
        <label className="ab-flex">
          不响应时仍旁听
          <Switch
            title={'群 ' + gid + ' 不响应时仍旁听'}
            on={(draft.memory.passiveGroups || []).includes(gid)}
            onChange={(on) => {
              const ids = draft.memory.passiveGroups || []
              setDraft(
                setPath(
                  draft,
                  'memory.passiveGroups',
                  on ? [...new Set([...ids, gid])] : ids.filter((x) => x !== gid),
                ),
              )
            }}
          />
        </label>
      ) : null}
      {mode !== 'chat' ? (
        <div className="ab-note">
          {mode === 'modules'
            ? '群消息只交给模块；是否回应仍看各模块的开关、权限和时段。AI 聊天设置已隐藏，改成「允许 AI 聊天」后才会出现。'
            : '群消息不触发模块或 AI。' +
              (!draft.enabled
                ? '总开关已关闭，旁听暂不记录。'
                : draft.debug
                  ? '调试模式不记录记忆。'
                  : !draft.memory.enabled
                    ? '记忆已关闭，旁听暂不记录。'
                    : '开启旁听只记新文字，不回复；记忆整理可能产生费用。')}
        </div>
      ) : (
        <p className="ab-muted ab-small">
          被 @、引用或叫名字时按规则回复，仍受总开关、暂停和次数限制。
        </p>
      )}
      {mode === 'chat' ? (
        <details className="ab-access-section" open>
          <summary>AI 聊天设置</summary>
          {[
            ['proactiveEnabled', '没人叫时主动插话'],
            ['engagedEnabled', '聊起来后继续回应'],
          ].map(([key, label]) => (
            <Row
              key={key}
              label={label}
              hint={
                key === 'proactiveEnabled'
                  ? '没人叫它时，是否偶尔加入话题。'
                  : '最近 3 分钟聊过，可以继续接话，不必每次 @。'
              }
            >
              <Select
                ariaLabel={'群 ' + gid + ' ' + label}
                value={typeof o[key] === 'boolean' ? (o[key] ? 'on' : 'off') : ''}
                options={[
                  { value: '', label: '使用群聊通用设置' },
                  { value: 'on', label: '开' },
                  { value: 'off', label: '关' },
                ]}
                onChange={(v) => change(key, v)}
              />
            </Row>
          ))}
          <div className="ab-muted ab-small" style={{ margin: '8px 0' }}>
            {`接话规则：主动插话${proactive ? '开' : '关'}（基础 ${pct(chance)}%），继续回应${engaged ? '开' : '关'}。`}
          </div>
          {chance === 0 ? (
            <div className="ab-note warn">
              概率为 0，不会主动插话；想继续接话，可以单独打开「聊起来后继续回应」。
            </div>
          ) : null}
          <details open>
            <summary style={{ cursor: 'pointer', margin: '12px 0' }}>插话频率与次数</summary>
            <Row label="主动插话概率" hint="留空使用通用概率；0 表示不主动插话。">
              <input
                className="ab-input sm"
                aria-label={'群 ' + gid + ' 插话概率'}
                type="number"
                min={0}
                max={100}
                placeholder={String(pct(draft.group.interjectChance))}
                value={o.interjectChance == null ? '' : pct(o.interjectChance)}
                onChange={(e) => {
                  const next = { ...o }
                  if (e.target.value === '') delete next.interjectChance
                  else next.interjectChance = Math.max(0, Math.min(100, Number(e.target.value))) / 100
                  setDraft(setPath(draft, 'group.overrides', { ...overrides, [gid]: next }))
                }}
                data-empty={
                  (o.interjectChance == null ? '' : (pct(o.interjectChance) ?? '')) === '' ||
                  undefined
                }
              />
              <span className="ab-muted">%</span>
            </Row>
            <p className="ab-muted ab-small">
              继续回应不使用主动插话概率，也不受主动插话间隔和每小时上限影响。
            </p>
            <p className="ab-muted ab-small">
              {(() => {
                const q = o.quietHours || draft.group.quietHours
                return `不主动说话：${q[0] === q[1] ? '未设置' : q.map((v) => String(v).padStart(2, '0') + ':00').join('–')}；主动插话每小时最多 ${o.maxPerHour ?? draft.group.maxPerHour} 次；最多连续接话 ${o.engagedMax ?? draft.group.engagedMax} 次。`
              })()}
            </p>
            <Btn
              small
              kind="ghost"
              title="清除本群单独设置的接话规则；不改响应模式和旁听。"
              disabled={!Object.keys(o).length}
              onClick={() => {
                const n = { ...overrides }
                delete n[gid]
                setDraft(setPath(draft, 'group.overrides', n))
              }}
            >
              本群接话改用通用设置
            </Btn>
          </details>
        </details>
      ) : null}
    </div>
  )
}

export function GroupPermissions({ st, draft, setDraft, toast, reload, go }) {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState('')
  const [view, setView] = useState('list')
  const [visibleCount, setVisibleCount] = useState(PAGE)
  const [addId, setAddId] = useState('')
  const { busy, apply } = usePermissionSave(toast, reload)
  const groups = st.config.allow.groups || []
  const { labels, catalog } = useGroupCatalog(st)
  const titleOf = (gid) => labels[gid] || gid
  const modeOf = (gid) =>
    draft.group.disabledGroups?.includes(gid)
      ? 'off'
      : (draft.group.moduleOnlyGroups || []).includes(gid)
        ? 'modules'
        : groups.includes(gid)
          ? 'chat'
          : 'none'
  const modeBadge = (gid) => {
    const mode = modeOf(gid)
    if (mode === 'chat') return <span className="ab-access-badge on">AI 聊天</span>
    if (mode === 'modules') return <span className="ab-access-badge warn">仅模块</span>
    if (mode === 'off') return <span className="ab-access-badge off">不响应</span>
    return <span className="ab-access-badge off">未加入</span>
  }
  const overrides = draft.group.overrides || {}
  const catalogRows = catalog as { id: string; name: string; resolved: boolean }[]
  const pool = [
    ...new Set([
      ...groups,
      ...(draft.group.disabledGroups || []),
      ...(draft.group.moduleOnlyGroups || []),
      ...Object.keys(overrides),
      ...(draft.memory.passiveGroups || []),
      ...catalogRows.map((g) => g.id),
    ]),
  ]
  const q = query.trim().toLowerCase()
  const matching = pool.filter((gid) => {
    if (!q) return modeOf(gid) !== 'none' || groups.includes(gid)
    return (
      gid.toLowerCase().includes(q) ||
      String(labels[gid] || '')
        .toLowerCase()
        .includes(q) ||
      String(catalogRows.find((g) => g.id === gid)?.name || '')
        .toLowerCase()
        .includes(q)
    )
  })
  // 无搜索时优先已配置群；搜索时展示目录命中
  const ranked = q
    ? matching
    : matching.filter((gid) => modeOf(gid) !== 'none').concat(
        matching.filter((gid) => modeOf(gid) === 'none'),
      )
  const unique = [...new Set(ranked)]
  const entries = unique.slice(0, visibleCount)
  const hasMore = unique.length > entries.length
  const selectedId = selected && pool.includes(selected) ? selected : ''
  const addValue = addId.trim()
  const canAdd = isChannelId(addValue) && !groups.includes(addValue)

  useEffect(() => {
    setVisibleCount(PAGE)
  }, [query])

  const openDetail = (gid) => {
    setSelected(gid)
    setView('detail')
  }

  const removeGroup = async (gid: string) => {
    const label = titleOf(gid)
    if (!(await confirmAction(`移除「${label}」的群白名单？不会删除聊天记录。`))) return
    if (await apply(gid, 'group', { chat: false })) {
      if (selected === gid) {
        setSelected('')
        setView('list')
      }
    }
  }

  const availableGroups = catalogRows.filter((g) => !groups.includes(g.id))

  return (
    <div
      className={cx(
        'ab-access-master',
        view === 'detail' && 'is-detail',
        view === 'add' && 'is-add',
      )}
    >
      <Card
        title="群聊"
        className="ab-access-dir"
        desc="选择群后设置响应模式与旁听。启用平台白名单时，还需把群加入对应机器人的白名单。"
        right={
          <Btn small onClick={() => go('group')}>
            打开群聊设置
          </Btn>
        }
      >
        <input
          className="ab-input wide"
          style={{ width: '100%' }}
          value={query}
          aria-label="搜索群"
          placeholder="搜索群名称或群 ID"
          onChange={(e) => setQuery(e.target.value)}
          data-empty={(query ?? '') === '' || undefined}
        />
        <div
          className="ab-access-list"
          style={{ marginTop: 8 }}
          onScroll={(e) => {
            if (!hasMore) return
            const el = e.currentTarget
            if (el.scrollTop + el.clientHeight >= el.scrollHeight - 48) {
              setVisibleCount((n) => n + PAGE)
            }
          }}
        >
          {entries.map((gid) => (
            <div key={gid} className="ab-access-row">
              <button
                type="button"
                className={cx('ab-access-item', gid === selectedId && view === 'detail' && 'on')}
                aria-pressed={gid === selectedId}
                onClick={() => openDetail(gid)}
              >
                <span className="ab-access-item-main">
                  <b>{titleOf(gid)}</b>
                  <small>
                    {labels[gid] ? gid : modeOf(gid) === 'none' ? '通讯录中的群' : gid}
                  </small>
                </span>
                {modeBadge(gid)}
              </button>
              {groups.includes(gid) ? (
                <Btn small kind="ghost" disabled={busy} onClick={() => void removeGroup(gid)}>
                  移除
                </Btn>
              ) : null}
            </div>
          ))}
          {!entries.length ? (
            <p className="ab-muted ab-small">
              {q ? '没有匹配的群' : '还没有配置群。点下方添加，或先在平台白名单放行。'}
            </p>
          ) : null}
          {hasMore ? (
            <Btn small kind="ghost" onClick={() => setVisibleCount((n) => n + PAGE)}>
              加载更多（还剩 {unique.length - entries.length}）
            </Btn>
          ) : null}
        </div>
        <div className="ab-access-footer-cta">
          <Btn kind="primary" onClick={() => setView('add')}>
            添加群
          </Btn>
        </div>
        <div style={{ marginTop: 10 }} className="ab-access-desk-add">
          <Btn small kind="primary" onClick={() => setView(view === 'add' ? 'list' : 'add')}>
            {view === 'add' ? '收起添加' : '添加群'}
          </Btn>
        </div>
        {view === 'add' ? (
          <div className="ab-access-add-panel">
            <b>添加群到白名单</b>
            <Select
              ariaLabel="选择或输入群"
              value={addId}
              showIdentity
              placeholder={
                availableGroups.length
                  ? '搜索群名称，或粘贴群 ID'
                  : '输入群 ID（在线机器人未拉到未加入的群）'
              }
              emptyLabel="没有匹配的群，可直接输入群 ID"
              options={[
                ...availableGroups.map((g) => ({
                  value: g.id,
                  label: g.resolved ? g.name : g.id + '（群名未解析）',
                  desc: g.resolved ? g.id : undefined,
                })),
                ...(addId && !availableGroups.some((g) => g.id === addId)
                  ? [{ value: addId, label: titleOf(addId), desc: '手动填写' }]
                  : []),
              ]}
              customOption={(text) => {
                const raw = text.trim()
                if (!raw || !isChannelId(raw)) return null
                if (availableGroups.some((g) => g.id === raw)) return null
                return { value: raw, label: raw, desc: '按输入的群 ID 添加' }
              }}
              onChange={(next) => setAddId(String(next))}
            />
            <div className="ab-flex" style={{ gap: 8, flexWrap: 'wrap' }}>
              <Btn
                kind="primary"
                disabled={busy || !canAdd}
                onClick={async () => {
                  if (await apply(addValue, 'group', { chat: true })) {
                    setSelected(addValue)
                    setAddId('')
                    setView('detail')
                  }
                }}
              >
                添加并开放聊天
              </Btn>
              <Btn small kind="ghost" onClick={() => setView('list')}>
                取消
              </Btn>
            </div>
          </div>
        ) : null}
      </Card>
      {!selectedId ? (
        <Card className="ab-access-detail">
          <Empty text="从左侧选择一个群来管理设置" />
        </Card>
      ) : (
        <Card className="ab-access-detail">
          <div className="ab-access-detail-head">
            <button
              type="button"
              className="ab-btn sm ab-access-mobile-only"
              onClick={() => setView('list')}
            >
              返回
            </button>
            <div className="ab-access-detail-title">
              <b>{titleOf(selectedId)}</b>
              <small>{selectedId}</small>
            </div>
            {modeBadge(selectedId)}
          </div>
          <GroupDetail
            gid={selectedId}
            draft={draft}
            setDraft={setDraft}
            labels={labels}
            titleOf={titleOf}
          />
        </Card>
      )}
    </div>
  )
}

/** 兼容旧测试与群设置页的按群详情（Row + 旁听 label） */
function GroupOverridesDetail({ gid, draft, setDraft, labels, titleOf, onSelect }) {
  const overrides = draft.group.overrides || {}
  const raw = overrides[gid]
  const o = raw && typeof raw === 'object' ? raw : {}
  const mode = draft.group.disabledGroups?.includes(gid)
    ? 'off'
    : (draft.group.moduleOnlyGroups || []).includes(gid)
      ? 'modules'
      : 'chat'
  const changeMode = (value) => {
    onSelect?.(gid)
    const n = clone(draft)
    n.allow.groups =
      value === 'off'
        ? n.allow.groups.filter((x) => x !== gid)
        : [...new Set([...n.allow.groups, gid])]
    const disabled = n.group.disabledGroups || []
    n.group.disabledGroups =
      value === 'off' ? [...new Set([...disabled, gid])] : disabled.filter((x) => x !== gid)
    const restricted = n.group.moduleOnlyGroups || []
    n.group.moduleOnlyGroups =
      value === 'chat'
        ? restricted.filter((x) => x !== gid)
        : value === 'modules'
          ? [...new Set([...restricted, gid])]
          : restricted
    n.group.overrides[gid] = { ...o }
    setDraft(n)
  }
  const chance = o.interjectChance ?? draft.group.interjectChance
  const proactive = (o.proactiveEnabled ?? draft.group.proactiveEnabled) !== false && chance > 0
  const engagedFlag = o.engagedEnabled ?? draft.group.engagedEnabled
  const engaged = typeof engagedFlag === 'boolean' ? engagedFlag : chance > 0
  const change = (key, value) => {
    const next = { ...o }
    if (value === '') delete next[key]
    else next[key] = value === 'on'
    setDraft(setPath(draft, 'group.overrides', { ...overrides, [gid]: next }))
  }
  return (
    <div style={{ borderTop: '1px solid var(--ab-line)', paddingTop: 10, marginTop: 10 }}>
      <h3>
        {titleOf(gid)}
        {labels[gid] ? <small className="ab-muted"> · {gid}</small> : null}
      </h3>
      <Row label="群响应模式">
        <Select
          ariaLabel={'群 ' + titleOf(gid) + ' 响应模式'}
          value={mode}
          options={[
            { value: 'off', label: '不响应群消息' },
            { value: 'modules', label: '仅模块' },
            { value: 'chat', label: '允许 AI 聊天' },
          ]}
          onChange={changeMode}
        />
        {mode === 'off' ? (
          <label className="ab-flex">
            不响应时仍旁听
            <Switch
              title={'群 ' + gid + ' 不响应时仍旁听'}
              on={(draft.memory.passiveGroups || []).includes(gid)}
              onChange={(on) => {
                const ids = draft.memory.passiveGroups || []
                setDraft(
                  setPath(
                    draft,
                    'memory.passiveGroups',
                    on ? [...new Set([...ids, gid])] : ids.filter((x) => x !== gid),
                  ),
                )
              }}
            />
          </label>
        ) : null}
      </Row>
      {mode !== 'chat' ? (
        <div className="ab-note">
          {mode === 'modules'
            ? '群消息只交给模块；是否回应仍看各模块的开关、权限和时段。AI 聊天设置已隐藏，改成「允许 AI 聊天」后才会出现。'
            : '群消息不触发模块或 AI。' +
              (!draft.enabled
                ? '总开关已关闭，旁听暂不记录。'
                : draft.debug
                  ? '调试模式不记录记忆。'
                  : !draft.memory.enabled
                    ? '记忆已关闭，旁听暂不记录。'
                    : '开启旁听只记新文字，不回复；记忆整理可能产生费用。')}
        </div>
      ) : (
        <p className="ab-muted ab-small">
          被 @、引用或叫名字时按规则回复，仍受总开关、暂停和次数限制。
        </p>
      )}
      {mode === 'chat' ? (
        <details key={gid + ':' + mode} open>
          <summary style={{ cursor: 'pointer', margin: '12px 0' }}>AI 聊天设置</summary>
          {[
            ['proactiveEnabled', '没人叫时主动插话'],
            ['engagedEnabled', '聊起来后继续回应'],
          ].map(([key, label]) => (
            <Row
              key={key}
              label={label}
              hint={
                key === 'proactiveEnabled'
                  ? '没人叫它时，是否偶尔加入话题。'
                  : '最近 3 分钟聊过，可以继续接话，不必每次 @。'
              }
            >
              <Select
                ariaLabel={'群 ' + gid + ' ' + label}
                value={typeof o[key] === 'boolean' ? (o[key] ? 'on' : 'off') : ''}
                options={[
                  { value: '', label: '使用群聊通用设置' },
                  { value: 'on', label: '开' },
                  { value: 'off', label: '关' },
                ]}
                onChange={(v) => change(key, v)}
              />
            </Row>
          ))}
          <div className="ab-muted ab-small">{`接话规则：主动插话${proactive ? '开' : '关'}（基础 ${pct(chance)}%），继续回应${engaged ? '开' : '关'}。`}</div>
          {chance === 0 ? (
            <div className="ab-note warn">
              概率为 0，不会主动插话；想继续接话，可以单独打开「聊起来后继续回应」。
            </div>
          ) : null}
          <details open>
            <summary style={{ cursor: 'pointer', margin: '12px 0' }}>插话频率与次数</summary>
            <Row label="主动插话概率" hint="留空使用通用概率；0 表示不主动插话。">
              <input
                className="ab-input sm"
                aria-label={'群 ' + gid + ' 插话概率'}
                type="number"
                min={0}
                max={100}
                placeholder={String(pct(draft.group.interjectChance))}
                value={o.interjectChance == null ? '' : pct(o.interjectChance)}
                onChange={(e) => {
                  const next = { ...o }
                  if (e.target.value === '') delete next.interjectChance
                  else next.interjectChance = Math.max(0, Math.min(100, Number(e.target.value))) / 100
                  setDraft(setPath(draft, 'group.overrides', { ...overrides, [gid]: next }))
                }}
                data-empty={
                  (o.interjectChance == null ? '' : (pct(o.interjectChance) ?? '')) === '' || undefined
                }
              />
              <span className="ab-muted">%</span>
            </Row>
            <p className="ab-muted ab-small">
              继续回应不使用主动插话概率，也不受主动插话间隔和每小时上限影响。
            </p>
            <p className="ab-muted ab-small">
              {(() => {
                const q = o.quietHours || draft.group.quietHours
                return `不主动说话：${q[0] === q[1] ? '未设置' : q.map((v) => String(v).padStart(2, '0') + ':00').join('–')}；主动插话每小时最多 ${o.maxPerHour ?? draft.group.maxPerHour} 次；最多连续接话 ${o.engagedMax ?? draft.group.engagedMax} 次。`
              })()}
            </p>
            <Btn
              small
              kind="ghost"
              title="清除本群单独设置的接话规则；不改响应模式和旁听。"
              disabled={!Object.keys(o).length}
              onClick={() => {
                const n = { ...overrides }
                delete n[gid]
                setDraft(setPath(draft, 'group.overrides', n))
              }}
            >
              本群接话改用通用设置
            </Btn>
          </details>
        </details>
      ) : null}
    </div>
  )
}

/** 群设置页「按群覆盖」旧入口：芯片选群 + 详情（测试与群聊通用设置仍引用） */
export function GroupOverrides({ draft, setDraft, labels = {} }) {
  const overrides = draft.group.overrides || {}
  const groupIds = [
    ...new Set([
      ...draft.allow.groups,
      ...(draft.group.disabledGroups || []),
      ...(draft.group.moduleOnlyGroups || []),
      ...Object.keys(overrides),
      ...(draft.memory.passiveGroups || []),
    ]),
  ]
  const [newGid, setNewGid] = useState('')
  const [selected, setSelected] = useState('')
  const selectedId = groupIds.includes(selected) ? selected : groupIds[0]
  const groupId = newGid.trim()
  const validGroupId = isChannelId(groupId)
  const titleOf = (id: string) => labels[id] || id
  const modeLabel = (id) =>
    draft.group.disabledGroups?.includes(id)
      ? '不响应'
      : (draft.group.moduleOnlyGroups || []).includes(id)
        ? '仅模块'
        : 'AI 聊天'
  return (
    <div className="ab-grid">
      <Card title="选择群" desc="选一个群，设置它能做什么；改好后点「保存设置」。">
        <div className="ab-flex" style={{ marginBottom: 12 }}>
          <input
            className="ab-input"
            aria-label="查找或添加群 ID"
            placeholder="按群名或群 ID 查找"
            value={newGid}
            onChange={(e) => setNewGid(e.target.value)}
            data-empty={(newGid ?? '') === '' || undefined}
          />
          <Btn
            small
            disabled={!validGroupId}
            onClick={() => {
              if (!groupIds.includes(groupId))
                setDraft(setPath(draft, 'group.overrides', { ...overrides, [groupId]: {} }))
              setSelected(groupId)
              setNewGid('')
            }}
          >
            {groupIds.includes(groupId) ? '查看此群' : '添加群'}
          </Btn>
        </div>
        <div
          className="ab-flex"
          style={{ flexWrap: 'wrap', marginBottom: 12, maxHeight: 160, overflowY: 'auto' }}
        >
          {groupIds
            .filter((id) => {
              const needle = groupId.toLocaleLowerCase()
              if (!needle) return true
              return (
                id.toLocaleLowerCase().includes(needle) ||
                String(labels[id] || '')
                  .toLocaleLowerCase()
                  .includes(needle)
              )
            })
            .map((id) => (
              <button
                key={id}
                type="button"
                className={cx('ab-chip', selectedId === id && 'on')}
                aria-pressed={selectedId === id}
                title={id}
                onClick={() => {
                  setSelected(id)
                  setNewGid('')
                }}
              >
                {titleOf(id)}
                <span className="n">{modeLabel(id)}</span>
              </button>
            ))}
        </div>
        {groupId &&
        !groupIds.some((id) => {
          const needle = groupId.toLocaleLowerCase()
          return (
            id.toLocaleLowerCase().includes(needle) ||
            String(labels[id] || '')
              .toLocaleLowerCase()
              .includes(needle)
          )
        }) ? (
          <p className="ab-muted ab-small">
            {validGroupId
              ? '尚未设置这个群；添加后不会自动开放聊天。'
              : '没有匹配的群；添加时需填完整的群 ID。'}
          </p>
        ) : null}
        {groupIds.length === 0 ? (
          <div className="ab-muted" style={{ marginBottom: 10 }}>
            输入群号后选择模式；添加一行不会自动开放聊天。
          </div>
        ) : selectedId ? (
          // 以函数调用渲染，便于面板测试在不展开自定义组件时仍能扫到 Select
          GroupOverridesDetail({
            gid: selectedId,
            draft,
            setDraft,
            labels,
            titleOf,
            onSelect: setSelected,
          })
        ) : null}
      </Card>
    </div>
  )
}

// 挂到主组件上，避免 esbuild 因入口未引用而摇掉；面板测试 injectExports 也依赖此绑定名
GroupPermissions.GroupOverrides = GroupOverrides

export { useGroupCatalog }
