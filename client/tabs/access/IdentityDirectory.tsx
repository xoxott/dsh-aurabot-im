import React, { useEffect, useState } from '../../core/ui/react.ts'
import { get, post } from '../../core/api/api.ts'
import { confirmAction } from '../../core/ui/dialog.ts'
import { Btn, Card, ContactPicker, Modal, Seg, Select } from '../../core/ui/ui.ts'
import { loadContactPage, peekContacts } from './contacts-cache.ts'
import {
  levelBadgeLabel,
  levelSelectOptions,
  type SubjectKind,
} from './identity-levels.ts'

type Kind = SubjectKind
interface Entry {
  kind: Kind
  platform: string
  botId: string
  id: string
  alias: string
  level: number | null
  name?: string
  nickname?: string
  account?: string
  effective?: number
  owner?: boolean
}
const kinds = { user: '用户', group: '群组', channel: '频道', private: '私聊' }
const pageSize = 25
const empty = (kind: Kind): Entry => ({
  kind,
  platform: '',
  botId: '',
  id: '',
  alias: '',
  level: null,
})

function Field({ label, hint = undefined, children }) {
  // 不要用 <label> 包 ContactPicker/Select：点标题会激活触发器，下拉会误开
  return (
    <div className="ab-identity-field">
      <div className="ab-identity-field-label">
        <b>{label}</b>
        {hint ? <small>{hint}</small> : null}
      </div>
      <div className="ab-identity-field-ctl">{children}</div>
    </div>
  )
}

function idFieldLabel(kind: Kind) {
  if (kind === 'user' || kind === 'private') return '用户 ID'
  if (kind === 'group') return '群 ID'
  return '频道 ID'
}

function editorIntro(kind: Kind) {
  if (kind === 'user')
    return (
      <>
        给<strong>账号</strong>定身份：0 封禁 · 1 访客 · 2 成员 · 3 信任 · 4/5 管理员/拥有者（需私聊绑定）。
        不是「私聊用户」里的功能开关。
      </>
    )
  if (kind === 'private')
    return (
      <>
        这里设的是<strong>这条私聊通道的门槛</strong>，不是对方的身份。
        对方「用户」页的等级 ≥ 门槛才能在此私聊获得权限；设 0 则关闭私聊。
        要改某人是访客还是信任，请到「用户」。
      </>
    )
  return (
    <>
      这里设的是<strong>进群/频道门槛</strong>：发言人的用户等级 ≥ 门槛才能获得权限；设 0 则关闭入口。
      账号身份请到「用户」页修改。
    </>
  )
}

function levelFieldMeta(kind: Kind) {
  if (kind === 'user')
    return {
      label: '用户等级',
      hint: '0 封禁；1 访客；2 成员；3 信任。4/5 需私聊绑定。实例留空时封禁覆盖该平台全部实例。',
    }
  if (kind === 'private')
    return {
      label: '私聊门槛',
      hint: '对方用户等级须达到所选名称。与「用户」页身份分开：这里只卡能不能进这条私聊。',
    }
  return {
    label: '进入门槛',
    hint: '发言人用户等级须达到所选名称才能进群/频道；0 关闭入口。',
  }
}

function IdentityEditor({
  title,
  initial,
  existing,
  connections = [],
  onClose,
  onSave,
}) {
  const [value, setValue] = useState(() => {
    const base = { ...(initial as Entry) }
    if (!existing && !base.platform && !base.botId) {
      const online = (connections || []).filter((c) => c.platform && c.id)
      if (online.length === 1) {
        base.platform = online[0].platform
        base.botId = online[0].id
      }
    }
    return base
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const wantsFriends = value.kind === 'user' || value.kind === 'private'
  const contactKind = wantsFriends ? 'friends' : 'groups'
  const cached =
    value.platform && value.botId ? peekContacts(value.platform, value.botId, contactKind) : null
  const [contacts, setContacts] = useState({
    friends: cached?.friends || [],
    groups: cached?.groups || [],
  })
  const [loadingContacts, setLoadingContacts] = useState(false)
  const set = (key: string, next) => setValue((current) => ({ ...current, [key]: next }))
  const write = async () => {
    setBusy(true)
    const result = await post('/panel/identities/edit', { ...value, action: 'save' })
    setBusy(false)
    if (!result.ok) {
      setError(result.message)
      return
    }
    onSave()
  }
  const botKey = value.platform && value.botId ? JSON.stringify([value.platform, value.botId]) : ''
  const candidates = wantsFriends ? contacts.friends || [] : contacts.groups || []
  const subjectLabel = idFieldLabel(value.kind)

  const ensureContacts = async () => {
    if (!value.platform || !value.botId || existing) return
    const peek = peekContacts(value.platform, value.botId, contactKind)
    if (peek) {
      setContacts({ friends: peek.friends, groups: peek.groups })
      if (Date.now() - peek.at < 60_000) return
    }
    setLoadingContacts(true)
    try {
      const r = await loadContactPage(value.platform, value.botId, {
        kind: contactKind,
        limit: 40,
        offset: 0,
      })
      if (r.ok) setContacts({ friends: r.friends, groups: r.groups })
    } finally {
      setLoadingContacts(false)
    }
  }

  useEffect(() => {
    if (!value.platform || !value.botId || existing) return
    const peek = peekContacts(value.platform, value.botId, contactKind)
    if (peek) setContacts({ friends: peek.friends, groups: peek.groups })
    void loadContactPage(value.platform, value.botId, {
      kind: contactKind,
      limit: 40,
      offset: 0,
    }).then((r) => {
      if (r.ok) setContacts({ friends: r.friends, groups: r.groups })
    })
  }, [value.platform, value.botId, existing, contactKind])

  return (
    <Modal
      open
      title={title}
      onClose={onClose}
      footer={
        <>
          <Btn disabled={busy} onClick={onClose}>
            取消
          </Btn>
          <Btn
            kind="primary"
            disabled={busy || !value.platform || !value.id}
            onClick={() => void write()}
          >
            保存
          </Btn>
        </>
      }
    >
      <div className="ab-identity-form">
        <p className="ab-muted ab-small">{editorIntro(value.kind)}</p>
        <Field label="对象">
          <Select
            ariaLabel="对象"
            value={value.kind}
            disabled={existing}
            onChange={(kind) => set('kind', kind)}
            options={Object.entries(kinds).map(([key, name]) => ({
              value: key,
              label: String(name),
            }))}
          />
        </Field>
        {!existing && connections.length ? (
          <Field label="机器人" hint="选中后自动填入平台与实例；点下方选人时再读通讯录。">
            <Select
              ariaLabel="快捷选机器人"
              value={botKey}
              placeholder="从已有机器人选择"
              options={[
                { value: '', label: '手动填写平台与实例' },
                ...connections
                  .filter((c) => c.platform && c.id)
                  .map((c) => ({
                    value: JSON.stringify([c.platform, c.id]),
                    label: c.nickname || c.appId || c.selfId || c.id,
                    desc: [c.platform, c.id].filter(Boolean).join(' · '),
                  })),
              ]}
              onChange={(next) => {
                if (!next) {
                  setValue((current) => ({ ...current, platform: '', botId: '' }))
                  setContacts({ friends: [], groups: [] })
                  return
                }
                const [platform, botId] = JSON.parse(String(next))
                const peek = peekContacts(platform, botId, contactKind)
                setContacts({ friends: peek?.friends || [], groups: peek?.groups || [] })
                setValue((current) => ({ ...current, platform, botId }))
              }}
            />
          </Field>
        ) : null}
        <div className="ab-identity-form-pair">
          <Field label="平台">
            <input
              className="ab-input"
              aria-label="平台"
              value={value.platform}
              disabled={existing}
              onChange={(e) => set('platform', e.target.value)}
              data-empty={(value.platform ?? '') === '' || undefined}
            />
          </Field>
          <Field label="机器人实例">
            <input
              className="ab-input"
              aria-label="机器人实例"
              value={value.botId}
              disabled={existing}
              onChange={(e) => set('botId', e.target.value)}
              data-empty={(value.botId ?? '') === '' || undefined}
            />
          </Field>
        </div>
        <Field
          label={subjectLabel}
          hint={
            existing
              ? undefined
              : candidates.length
                ? '可从通讯录选择，或直接粘贴 ID'
                : loadingContacts
                  ? '通讯录后台加载中，也可先粘贴 ID'
                  : '粘贴用户/群数字 ID，或打开下拉从通讯录选'
          }
        >
          {existing ? (
            <input
              className="ab-input"
              aria-label={subjectLabel}
              value={value.id}
              disabled
              data-empty={(value.id ?? '') === '' || undefined}
            />
          ) : (
            <ContactPicker
              ariaLabel={subjectLabel}
              value={value.id}
              showIdentity
              placeholder={
                candidates.length
                  ? `搜索${wantsFriends ? '好友' : '群'}备注/昵称，或粘贴 ID`
                  : `粘贴${subjectLabel}`
              }
              emptyLabel={
                loadingContacts ? '通讯录加载中…也可直接粘贴 ID' : '可直接粘贴 ID'
              }
              onOpen={() => {
                void ensureContacts()
              }}
              options={[
                ...candidates.map((c) => ({
                  value: c.id,
                  label:
                    c.resolved === false
                      ? `${c.name || c.alias || c.wxid || c.id}（未取到昵称）`
                      : c.name || c.id,
                  desc:
                    [
                      c.remark && c.nick && c.remark !== c.nick ? c.nick : '',
                      c.alias || c.wxid || c.id,
                    ]
                      .filter(Boolean)
                      .join(' · ') || undefined,
                })),
                ...(value.id && !candidates.some((c) => c.id === value.id)
                  ? [{ value: value.id, label: value.id, desc: '手动填写' }]
                  : []),
              ]}
              customOption={(text) => {
                const raw = text.trim()
                if (!raw || raw.length > 256) return null
                return { value: raw, label: raw, desc: '按输入的 ID 登记' }
              }}
              onChange={(next) => {
                const id = String(next)
                const hit = candidates.find((c) => c.id === id)
                setValue((current) => ({
                  ...current,
                  id,
                  alias: current.alias || hit?.remark || hit?.name || '',
                }))
              }}
            />
          )}
        </Field>
        <Field label="备注">
          <input
            className="ab-input"
            aria-label="备注"
            value={value.alias}
            onChange={(e) => set('alias', e.target.value)}
            data-empty={(value.alias ?? '') === '' || undefined}
          />
        </Field>
        {(() => {
          const meta = levelFieldMeta(value.kind)
          return (
            <Field label={meta.label} hint={meta.hint}>
              <Select
                ariaLabel={meta.label}
                value={value.level == null ? '' : String(value.level)}
                disabled={value.owner}
                onChange={(level) => set('level', level === '' ? null : Number(level))}
                options={levelSelectOptions(value.kind, value.botId, value.owner, value.effective)}
              />
            </Field>
          )
        })()}
        {error ? <p role="alert">{error}</p> : null}
      </div>
    </Modal>
  )
}

export function IdentityDirectoryPage({ connections = [] }: { connections?: any[] } = {}) {
  const [table, setTable] = useState('users')
  const [q, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [offset, setOffset] = useState(0)
  const [revision, refresh] = useState(0)
  const [editor, setEditor] = useState(null)
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [removing, setRemoving] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(q), 200)
    return () => clearTimeout(t)
  }, [q])
  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      const params = new URLSearchParams({
        table,
        q: debouncedQuery,
        offset: String(offset),
        limit: String(pageSize),
      })
      const result = await get('/panel/identities?' + params)
      if (!alive) return
      setLoading(false)
      setError(result.ok ? '' : result.message)
      if (result.ok) setData(result)
      timer = setTimeout(poll, 3500)
    }
    setLoading(true)
    void poll()
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [table, debouncedQuery, offset, revision])

  const totalHint = data?.total != null ? `共 ${data.total} 条` : data?.more ? '还有更多' : ''
  const pageIndex = Math.floor(offset / pageSize) + 1
  const rowKey = (row: Entry) =>
    JSON.stringify([row.platform, row.botId, row.kind, row.id])

  const removeRow = async (row: Entry) => {
    const primary = String(row.name || '')
      .split(' · ')[0]
      .trim()
    const label = row.alias || primary || row.id
    const kindLabel = kinds[row.kind] || '记录'
    if (!(await confirmAction(`移除「${label}」这条${kindLabel}等级记录？不影响聊天记录。`)))
      return
    const key = rowKey(row)
    setRemoving(key)
    const result = await post('/panel/identities/edit', { ...row, action: 'remove' })
    setRemoving('')
    if (!result.ok) {
      setError(result.message || '移除失败')
      return
    }
    refresh((n) => n + 1)
  }

  const addKind = table === 'users' ? 'user' : table === 'private' ? 'private' : 'group'
  const emptyHint =
    table === 'users'
      ? '还没有用户记录。收到私聊/群消息后会自动登记；也可手动添加。'
      : table === 'private'
        ? '私聊门槛列表：限制「谁够资格进这条私聊」，不是给对方定身份。身份请到「用户」。'
        : '这里只列群与频道门槛。私聊门槛请切「私聊会话」；账号身份请切「用户」。'

  return (
    <div className="ab-access-page">
      <Card
        title="平台权限"
        desc="用户=此人身份（访客/成员/信任…）；私聊会话/群=通道门槛（对方身份须达标才能进）。功能开关在「私聊用户 / 群聊」。"
      >
        <div className="ab-identity-toolbar">
          <Seg
            value={table}
            options={[
              { value: 'users', label: '用户' },
              { value: 'channels', label: '群与频道' },
              { value: 'private', label: '私聊会话' },
            ]}
            onChange={(next) => {
              setData(null)
              setTable(next)
              setOffset(0)
            }}
          />
          <input
            className="ab-input"
            aria-label="搜索身份"
            placeholder="查找 ID、名称或备注"
            value={q}
            onChange={(e) => {
              setQuery(e.target.value)
              setOffset(0)
            }}
            data-empty={(q ?? '') === '' || undefined}
          />
          <Btn
            kind="primary"
            onClick={() => setEditor({ existing: false, value: empty(addKind) })}
          >
            添加
          </Btn>
        </div>
        {error ? <p role="alert">{error}</p> : null}
        <div className="ab-access-list" style={{ marginTop: 10, maxHeight: 'min(70vh, 560px)' }}>
          {!data && loading ? <p className="ab-muted">读取中…</p> : null}
          {data && !data.rows.length ? <p className="ab-muted">{emptyHint}</p> : null}
          {(data?.rows ?? []).map((row: Entry) => {
            const key = rowKey(row)
            const primary = String(row.name || '')
              .split(' · ')[0]
              .trim()
            const resolvedName = primary && primary !== row.id ? primary : ''
            const title = row.alias || resolvedName || row.id
            const unresolved = !row.alias && !resolvedName
            const detail = [
              unresolved ? '名字未解析' : '',
              row.nickname && row.nickname !== title && row.nickname !== primary
                ? row.nickname
                : '',
              row.account && row.account !== title ? row.account : '',
              row.id && (unresolved || (row.id !== title && row.id !== row.account))
                ? row.id
                : '',
            ]
              .filter(Boolean)
              .join(' · ')
            const levelLabel = levelBadgeLabel(row.kind, row.effective, row.owner)
            return (
              <div className="ab-identity-row" key={key}>
                <div className="ab-identity-row-main">
                  <b>{title}</b>
                  <small>{row.platform + ' · ' + (row.botId || '所有实例')}</small>
                  <small>{kinds[row.kind] + (detail ? ' · ' + detail : '')}</small>
                </div>
                <div className="ab-identity-row-actions">
                  <span
                    className={
                      'ab-access-badge' +
                      (row.effective === 0 ? ' warn' : row.owner ? ' on' : '')
                    }
                  >
                    {levelLabel}
                  </span>
                  <Btn small onClick={() => setEditor({ existing: true, value: row })}>
                    编辑
                  </Btn>
                  {!row.owner ? (
                    <Btn small disabled={removing === key} onClick={() => void removeRow(row)}>
                      移除
                    </Btn>
                  ) : null}
                </div>
              </div>
            )
          })}
        </div>
        {offset || data?.more || data?.total != null ? (
          <div className="ab-identity-pager">
            <span className="ab-muted ab-small">
              第 {pageIndex} 页{totalHint ? ` · ${totalHint}` : ''}
            </span>
            <div className="ab-flex" style={{ gap: 8 }}>
              <Btn small disabled={!offset} onClick={() => setOffset(Math.max(0, offset - pageSize))}>
                上一页
              </Btn>
              <Btn small disabled={!data?.more} onClick={() => setOffset(offset + pageSize)}>
                下一页
              </Btn>
            </div>
          </div>
        ) : null}
      </Card>
      {editor ? (
        <IdentityEditor
          title={editor.existing ? '编辑身份等级' : '添加身份等级'}
          initial={editor.value}
          existing={editor.existing}
          connections={connections}
          onClose={() => setEditor(null)}
          onSave={() => {
            setEditor(null)
            refresh((n) => n + 1)
          }}
        />
      ) : null}
    </div>
  )
}
