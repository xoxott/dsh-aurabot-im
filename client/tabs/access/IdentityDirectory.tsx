import React from '../../core/ui/react.ts'
import { useEffect, useState } from '../../core/ui/react.ts'
import { get, post } from '../../core/api/api.ts'
import { Btn, Card, Row, Seg, Select } from '../../core/ui/ui.ts'

type Kind = 'user' | 'group' | 'channel' | 'private'
interface Entry {
  kind: Kind
  platform: string
  botId: string
  id: string
  alias: string
  level: number | null
  name?: string
  nickname?: string
  /** 微信号或 wxid（接口从通讯录补上） */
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

function Editor({ initial, existing, connections = [], onClose, onSave }) {
  const [value, setValue] = useState(initial as Entry)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (key: string, next) => setValue((current) => ({ ...current, [key]: next }))
  const field = (label: string, key: string, fixed = false) => (
    <Row label={label}>
      <input
        className="ab-input"
        aria-label={label}
        value={value[key]}
        disabled={existing && fixed}
        onChange={(e) => set(key, e.target.value)}
        data-empty={(value[key] ?? '') === '' || undefined}
      />
    </Row>
  )
  const write = async (action: string) => {
    setBusy(true)
    const result = await post('/panel/identities/edit', { ...value, action })
    setBusy(false)
    if (!result.ok) {
      setError(result.message)
      return
    }
    onSave()
  }
  const botKey = value.platform && value.botId ? JSON.stringify([value.platform, value.botId]) : ''
  return (
    <Card title={existing ? '编辑权限' : '添加权限'}>
      <Row label="对象">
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
      </Row>
      {!existing && connections.length ? (
        <Row label="快捷选机器人" hint="选中后自动填入平台与机器人实例；也可在下方手动填写。">
          <Select
            ariaLabel="快捷选机器人"
            value={botKey}
            placeholder="从已有机器人选择（可选）"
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
              if (!next) return
              const [platform, botId] = JSON.parse(String(next))
              setValue((current) => ({ ...current, platform, botId }))
            }}
          />
        </Row>
      ) : null}
      {field('平台', 'platform', true)}
      {field('机器人实例', 'botId', true)}
      {field('平台 ID', 'id', true)}
      {field('备注', 'alias')}
      <Row
        label={value.kind === 'user' ? '用户等级' : '进入所需等级'}
        hint={
          value.kind === 'user'
            ? '4、5 级需通过机器人私聊绑定。机器人实例留空时，封禁覆盖此平台的所有实例。'
            : '0 为关闭频道，1 至 5 为最低用户等级。'
        }
      >
        <Select
          ariaLabel="等级"
          value={value.level == null ? '' : String(value.level)}
          disabled={value.owner}
          onChange={(level) => set('level', level === '' ? null : Number(level))}
          options={[
            {
              value: '',
              label: value.owner ? (value.effective === 4 ? '管理员 · 4' : '拥有者 · 5') : '默认',
            },
            ...(value.kind !== 'user' ? [0, 1, 2, 3, 4, 5] : value.botId ? [0, 1, 2, 3] : [0]).map(
              (n) => ({ value: String(n), label: String(n) }),
            ),
          ]}
        />
      </Row>
      {error ? <p role="alert">{error}</p> : null}
      <div className="ab-flex">
        <Btn kind="primary" disabled={busy} onClick={() => write('save')}>
          保存
        </Btn>
        <Btn disabled={busy} onClick={onClose}>
          取消
        </Btn>
        {existing ? (
          <Btn disabled={busy} onClick={() => write('remove')}>
            移除记录
          </Btn>
        ) : null}
      </div>
    </Card>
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
  if (editor)
    return (
      <Editor
        initial={editor.value}
        existing={editor.existing}
        connections={connections}
        onClose={() => setEditor(null)}
        onSave={() => {
          setEditor(null)
          refresh((n) => n + 1)
        }}
      />
    )
  return (
    <Card title="平台权限" desc="收到消息时自动登记用户和频道。同一平台内按机器人实例区分。">
      <div className="ab-flex">
        <Seg
          value={table}
          options={[
            { value: 'users', label: '用户' },
            { value: 'channels', label: '频道' },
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
          onClick={() =>
            setEditor({ existing: false, value: empty(table === 'users' ? 'user' : 'group') })
          }
        >
          添加
        </Btn>
      </div>
      {error ? <p role="alert">{error}</p> : null}
      {!data && loading ? (
        <p className="ab-muted">读取中…</p>
      ) : data && !data.rows.length ? (
        <p className="ab-muted">没有匹配的记录</p>
      ) : null}
      {(data?.rows ?? []).map((row: Entry) => {
        // 历史数据里 name 可能残留聊天展示串「备注 · wxid」；标题只留主名
        const primary = String(row.name || '')
          .split(' · ')[0]
          .trim()
        const title = row.alias || primary || row.id
        const detail = [
          row.nickname && row.nickname !== title && row.nickname !== primary ? row.nickname : '',
          row.account && row.account !== title ? row.account : '',
          row.id && row.id !== title && row.id !== row.account ? row.id : '',
        ]
          .filter(Boolean)
          .join(' · ')
        return (
          <div
            className="ab-identity-row"
            key={JSON.stringify([row.platform, row.botId, row.kind, row.id])}
          >
            <b>{title}</b>
            <small>{row.platform + ' · ' + (row.botId || '所有实例')}</small>
            <small>{kinds[row.kind] + (detail ? ' · ' + detail : '')}</small>
            <Btn small onClick={() => setEditor({ existing: true, value: row })}>
              {row.owner
                ? row.effective === 4
                  ? '管理员 · 4'
                  : '拥有者 · 5'
                : row.effective === 0
                  ? '已封禁'
                  : '等级 ' + row.effective}
            </Btn>
          </div>
        )
      })}
      {offset || data?.more ? (
        <div className="ab-flex">
          <Btn small disabled={!offset} onClick={() => setOffset(Math.max(0, offset - pageSize))}>
            上一页
          </Btn>
          <Btn small disabled={!data?.more} onClick={() => setOffset(offset + pageSize)}>
            下一页
          </Btn>
        </div>
      ) : null}
    </Card>
  )
}
