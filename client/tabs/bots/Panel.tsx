import { sandboxAdapterId } from '../../../src/core/bot/sandbox.ts'
import styles from './panel.css'
import React from '../../core/ui/react.ts'
import { AccountPicker } from '../../core/ui/AccountPicker.tsx'
import { ScanLogin, useScanLogin } from './ScanLogin.tsx'
import { BindOwner } from './BindOwner.tsx'
import { BotList } from './BotList.tsx'
import { ConnectionDiagnose } from './Diagnose.tsx'
import { confirmAction } from '../../core/ui/dialog.ts'
import { useEffect, useRef, useState } from '../../core/ui/react.ts'
import { get, post } from '../../core/api/api.ts'
import { Btn, Card, Row, Select, cx } from '../../core/ui/ui.ts'
import { SchemaField, fieldVisible } from '../system/schema-field.ts'
import {
  adapterInstances,
  connectEntries,
  entryPlatform,
  networkOf,
  type AdapterNetwork,
  type ConnectEntry,
} from '../../core/ui/adapter-networks.ts'

import {
  AccountIdentity,
  accountNumber,
  adapterAccountName,
  adapterLabel,
  isAccountEnabled,
  platformHomepage,
  platformLabel,
  reasonText,
  STATUS_DOT,
  STATUS_TEXT,
} from '../../core/ui/bot-account.ts'

interface Field {
  key: string
  type: string
  label?: string
  hint?: string
  hidden?: boolean
  required?: boolean
  default?: unknown
}
interface Adapter {
  id: string
  name: string
  platforms: string[]
  reusable: boolean
  connect?: {
    label?: string
    scan?: { path: string; provider: string; manual?: boolean }
    verifiesAccount?: boolean
    account?: string
    networks?: { field: string; options: AdapterNetwork[] }
    accountPicker?: {
      path: string
      fields: [string, string]
      needs?: string[]
      platformAliases?: Record<string, string[]>
    }
  }
  fields: Field[]
  settings: Record<string, any>
}
interface Connection {
  instance: string
  platform: string
  id: string
  selfId: string
  status: string
  reason?: string
  adapterEnabled?: boolean
}

const defaults = (fields: Field[]) =>
  Object.fromEntries(fields.filter((f) => f.default !== undefined).map((f) => [f.key, f.default]))

function useAdapters() {
  const [data, setData] = useState(
    null as {
      adapters: Adapter[]
      connections: Connection[]
      owners: any[]
    } | null,
  )
  const [error, setError] = useState('')
  const lastSnap = useRef('')
  const load = async (force = false) => {
    if (!force && document.hidden) return
    const r = await get('/panel/adapters')
    if (r.ok === false) return setError(String(r.message || '读不到适配器列表'))
    setError('')
    const next = {
      adapters: r.adapters || [],
      connections: r.connections || [],
      owners: r.owners || [],
    }
    const snap = JSON.stringify(next)
    if (force || snap !== lastSnap.current) {
      lastSnap.current = snap
      setData(next)
    }
  }
  useEffect(() => {
    load(true)
    const timer = setInterval(() => load(false), 4000)
    return () => clearInterval(timer)
  }, [])
  return { data, error, load: () => load(true) }
}

const docsUrl = 'https://aureth-labs.github.io/dsh-aurabot-qq-docs/'
const steps = ['选择平台', '选择适配器', '连接参数', '绑定人格', '验证主人账号']

export function ConnectGuide({
  adapters,
  st,
  initialId = '',
  initialPlatform = '',
  initialSettings = {},
  assisted = false,
  autoCreate = false,
  onDone,
  onBusy = (_busy: boolean) => {},
  toast,
}) {
  const externalAdapters: Adapter[] = adapters.filter((adapter) => adapter.id !== sandboxAdapterId)
  const entries = connectEntries(externalAdapters)
  const first: Adapter | undefined = externalAdapters.find((a) => a.id === initialId)
  const firstPlatform = first?.platforms.length === 1 ? first.platforms[0] : ''
  const firstEntry = (() => {
    const options = first?.connect?.networks?.options
    if (options?.length) return networkOf(first, initialSettings)?.value ?? options[0].value
    return initialPlatform || firstPlatform
  })()
  const presetFor = (target: Adapter | undefined, key: string) => {
    const network = entries.find((e) => e.key === key)?.networks?.[target?.id || '']
    return {
      ...defaults(target?.fields || []),
      ...(network && { ...network.option.preset, [network.field]: network.option.value }),
    }
  }
  const [step, setStep] = useState(first?.platforms.includes(initialPlatform) ? 2 : 0)
  const [entryKey, setEntryKey] = useState(firstEntry)
  const [adapterId, setAdapterId] = useState(initialId || '')
  const [created, setCreated] = useState('')
  const [ownerBound, setOwnerBound] = useState(false)
  const [settings, setSettings] = useState(
    first ? { ...presetFor(first, firstEntry), ...initialSettings } : {},
  )
  const [inherit, setInherit] = useState('')
  const cards = st.personas || []
  const visibleSteps = cards.length === 1 ? [0, 1, 2, 4] : [0, 1, 2, 3, 4]
  const progress = visibleSteps.indexOf(step) + 1
  const [search, setSearch] = useState('')
  const [persona, setPersona] = useState(
    cards.find((card) => card.id === st.config.persona.current)?.id || cards[0]?.id || '',
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const heading = useRef(null)
  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
    heading.current?.closest('dialog')?.scrollTo({ top: 0 })
  }, [step])
  const pending = useRef(false)
  const [requestId] = useState(() =>
    [...crypto.getRandomValues(new Uint8Array(16))]
      .map((n) => n.toString(16).padStart(2, '0'))
      .join(''),
  )
  const entry: ConnectEntry | undefined = entries.find((e) => e.key === entryKey)
  const available = externalAdapters.filter((a) => entry?.adapterIds.includes(a.id))
  const adapter: Adapter | undefined = available.find((a) => a.id === adapterId)
  const network = adapter ? entry?.networks?.[adapter.id] : undefined
  const platform = entryPlatform(entry, adapter)
  const fields =
    adapter?.fields.filter(
      (f) => f.key !== 'platform' && f.key !== network?.field && fieldVisible(f, settings),
    ) || []
  // 同一个网络上已有的连接：选一个就照抄它的网关参数，只换账号（一个 wxbot 挂多个微信号）
  const siblings =
    adapter?.reusable && network
      ? adapterInstances(adapter).filter((row) => {
          const value = row.config[network.field]
          return !value || value === 'auto' || value === network.option.value
        })
      : []
  const chooseEntry = (key: string) => {
    if (key === entryKey) return
    setEntryKey(key)
    setAdapterId('')
    setCreated('')
    setInherit('')
    setSettings({})
  }
  const chooseInherit = (key: string) => {
    setInherit(key)
    const source = siblings.find((row) => row.key === key)
    const known = new Set(adapter.fields.map((f) => f.key))
    const copied = source
      ? Object.fromEntries(
          Object.entries(source.config).filter(
            ([k]) => known.has(k) && k !== adapter.connect?.account,
          ),
        )
      : {}
    setSettings({
      ...presetFor(adapter, entryKey),
      ...copied,
      [network.field]: network.option.value,
    })
  }
  const [method, setMethod] = useState(
    Object.keys(initialSettings).some((key) => key !== 'platform') ? 'manual' : 'qr',
  )
  const scanLogin = adapter?.connect?.scan
  const picker = adapter?.connect?.accountPicker
  const scanning = Boolean(scanLogin) && (!scanLogin.manual || method === 'qr')
  const scan = useScanLogin(scanning && step >= 2, requestId, scanLogin?.path || '')
  const valid = [
    Boolean(entry),
    Boolean(adapter),
    scanning
      ? Boolean(scan.state.instance)
      : (!picker || picker.fields.every((key) => Boolean(settings[key]))) &&
        fields.every((f) => !f.required || String(settings[f.key] ?? '').trim()),
    cards.some((card) => card.id === persona),
    true,
  ]
  const changeAdapter = (id: string) => {
    if (id !== adapterId) {
      setAdapterId(id)
      setCreated('')
      setInherit('')
      setSettings(
        presetFor(
          externalAdapters.find((a) => a.id === id),
          entryKey,
        ),
      )
    }
  }
  const advance = async () => {
    if (pending.current || !valid[step]) return
    setError('')
    if (step < 2) {
      if (step === 0 && !adapter) changeAdapter(available[0]?.id || '')
      setStep(step + 1)
      return
    }
    pending.current = true
    setBusy(true)
    onBusy(true)
    try {
      const request = { adapterId, platform, requestId, newAccount: true }
      let instance = created
      if (step === 2) {
        if (scanning) instance = scan.state.instance
        else {
          const connected = await post('/panel/connect', {
            ...request,
            phase: 'connect',
            settings,
            ...(inherit && { inherit }),
            revise: Boolean(created),
          })
          if (!connected.ok) {
            setError(connected.message || '无法保存连接参数')
            return
          }
          instance = connected.instance
        }
        setCreated(instance)
        if (cards.length !== 1) {
          setStep(3)
          return
        }
      }
      const r = await post('/panel/connect', {
        ...request,
        phase: 'persona',
        instanceKey: instance,
        persona,
      })
      if (!r.ok) {
        setError(r.message || '无法添加机器人')
        return
      }
      setCreated(r.instance)
      setStep(4)
      toast('已保存机器人的人格', 'ok')
    } finally {
      pending.current = false
      setBusy(false)
      onBusy(false)
    }
  }
  const submitted = useRef(false)
  useEffect(() => {
    if (!autoCreate || submitted.current || step !== 2 || !valid.every(Boolean)) return
    submitted.current = true
    void advance()
  }, [])
  const option = (id, title, selected, choose, href = '') => (
    <div
      key={id}
      className={cx('ab-guide-option', selected === id && 'is-selected')}
      onClick={() => choose(id)}
    >
      <label className="ab-guide-option-main" onClick={(event) => event.stopPropagation()}>
        <input
          type="radio"
          name={'ab-guide-' + step}
          value={id}
          checked={selected === id}
          onChange={() => choose(id)}
        />
        <span>{title}</span>
      </label>
      {href ? (
        <a
          className="ab-guide-option-link"
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(event) => event.stopPropagation()}
        >
          跳转到该平台
        </a>
      ) : null}
    </div>
  )
  return (
    <div className="ab-connect ab-guide">
      <div
        className="ab-guide-progress"
        aria-label={'第 ' + progress + ' 步，共 ' + visibleSteps.length + ' 步'}
      >
        {visibleSteps.map((i) => (
          <i key={i} className={i <= step ? 'filled' : ''} />
        ))}
      </div>
      <div key={step} className="ab-guide-step">
        <h3 ref={heading} tabIndex={-1}>
          <small>{progress + ' / ' + visibleSteps.length}</small>
          {steps[step]}
        </h3>
        {step === 0 && (
          <div className="ab-guide-fields">
            {entries.map((e) =>
              option(e.key, e.label, entryKey, chooseEntry, platformHomepage(e.key)),
            )}
            {!entries.length && <p className="ab-muted">请先在模块市场安装声明了平台的适配器。</p>}
          </div>
        )}
        {step === 1 && (
          <div className="ab-guide-fields">
            {available.map((a) => option(a.id, adapterLabel(a), adapterId, changeAdapter))}
          </div>
        )}
        {step === 4 && (
          <PairNewBot
            instance={created}
            selfId={settings.selfId || ''}
            toast={toast}
            onBoundChange={setOwnerBound}
          />
        )}
        {step === 2 && (
          <div className="ab-schema-form">
            {network?.option.hint && <p className="ab-muted ab-small">{network.option.hint}</p>}
            {!scanning && siblings.length > 0 && (
              <Row
                label="网关"
                hint={
                  inherit
                    ? '沿用所选连接的地址和令牌，只需填写新账号。'
                    : '同一个网关登录了多个账号时，选已有连接即可再加一个账号。'
                }
              >
                <Select
                  value={inherit}
                  ariaLabel="网关"
                  options={[
                    { value: '', label: '新的网关（自己填写）' },
                    ...siblings.map((row) => ({
                      value: row.key,
                      label:
                        '沿用 ' +
                        (row.config[adapter.connect?.account || ''] || row.key) +
                        ' 的网关',
                    })),
                  ]}
                  onChange={chooseInherit}
                />
              </Row>
            )}
            {scanLogin?.manual && (
              <div className="ab-guide-fields" role="radiogroup" aria-label="连接方式">
                {option('qr', '手机' + scanLogin.provider + '扫码', method, setMethod)}
                {option('manual', '手动填写凭据', method, setMethod)}
              </div>
            )}
            {scanning && (
              <ScanLogin provider={scanLogin.provider} state={scan.state} retry={scan.retry} />
            )}
            {scanning && scan.state.instance && (
              <ConnectionProgress
                st={st}
                instance={scan.state.instance}
                enabled={st.config.enabled}
              />
            )}
            {!scanning &&
              fields.map((f) => (
                <Row
                  key={f.key}
                  label={f.label || f.key}
                  hint={f.hint !== f.label ? f.hint : undefined}
                >
                  <SchemaField
                    field={f}
                    siblings={settings}
                    value={settings[f.key]}
                    saved={false}
                    onChange={(v) =>
                      setSettings((prev) => ({
                        ...prev,
                        ...(picker &&
                          !picker.fields.includes(f.key) &&
                          Object.fromEntries(picker.fields.map((key) => [key, '']))),
                        [f.key]: v,
                      }))
                    }
                  />
                </Row>
              ))}
            {picker && (
              <AccountPicker
                picker={picker}
                settings={settings}
                platform={platform}
                change={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
              />
            )}
          </div>
        )}
        {step === 3 && (
          <div className="ab-guide-fields">
            <ConnectionProgress st={st} instance={created} enabled={st.config.enabled} />
            {cards.length > 6 && (
              <input
                className="ab-input"
                type="search"
                placeholder="搜索人格名称或 ID"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                data-empty={(search ?? '') === '' || undefined}
              />
            )}
            <div style={{ maxHeight: 'min(42vh,24rem)', overflowY: 'auto' }}>
              {cards
                .filter((card) =>
                  (card.name + ' ' + card.id).toLowerCase().includes(search.trim().toLowerCase()),
                )
                .map((card) => option(card.id, card.name, persona, setPersona))}
            </div>
            <small className="ab-muted">
              {[network?.option.label, adapter ? adapterLabel(adapter) : platformLabel(platform)]
                .filter(Boolean)
                .join(' · ')}
            </small>
          </div>
        )}
      </div>
      {error && (
        <p role="alert" className="ab-note err">
          {error}
        </p>
      )}
      <div className="ab-guide-actions">
        <a href={docsUrl} target="_blank" rel="noreferrer">
          接入文档 ↗
        </a>
        {step > 0 && (
          <Btn
            small
            disabled={busy}
            onClick={() => {
              setError('')
              setStep(step === 4 && cards.length === 1 ? 2 : step - 1)
            }}
          >
            上一步
          </Btn>
        )}
        <Btn
          kind="primary"
          disabled={busy || !valid[step]}
          onClick={step === 4 ? () => onDone(created) : advance}
        >
          {busy
            ? '正在保存…'
            : step === 4
              ? ownerBound
                ? '完成'
                : '完成（可稍后绑定）'
              : step === 3
                ? '保存人格'
                : step === 2 && !scanning
                  ? '连接并继续'
                  : '下一步'}
        </Btn>
      </div>
    </div>
  )
}

function ConnectionProgress({ st, instance, enabled }) {
  const { data, error, load } = useAdapters()
  const [retrying, setRetrying] = useState(false)
  const [message, setMessage] = useState('')
  const row = data?.connections.find((bot) => bot.instance === instance)
  const lampState = !enabled
    ? 'error'
    : error || row?.status === 'error' || row?.status === 'offline'
      ? 'error'
      : row?.status === 'online'
        ? 'online'
        : 'connecting'
  const displayName =
    row?.nickname ||
    accountNumber(row) ||
    (row?.status === 'online' ? row.id : '正在获取机器人信息…')
  const displayId = row?.selfId || row?.appId || row?.id || '等待获取账号 ID'
  const statusText = !enabled
    ? '已保存，开启机器人总开关后连接'
    : error ||
      (row?.status === 'online'
        ? '机器人已上线'
        : retrying
          ? '正在重试连接…'
          : message || reasonText(row?.reason) || '正在连接机器人…')
  async function reconnect() {
    setRetrying(true)
    try {
      const result = await post('/bots/reconnect', { instance })
      setMessage(result.ok ? '' : result.message)
      await load()
    } finally {
      setRetrying(false)
    }
  }
  return (
    <>
      <div className="ab-connect-status-card" data-state={lampState}>
        <span className="ab-bot-list-avatar ab-connect-avatar" aria-hidden="true">
          <b>{Array.from(String(displayName))[0] || '🤖'}</b>
          {row?.avatar ? (
            <img
              key={row.avatar}
              src={row.avatar}
              alt=""
              referrerPolicy="no-referrer"
              onError={(e) => {
                e.currentTarget.hidden = true
              }}
            />
          ) : null}
          <i className="ab-conn-lamp" data-state={lampState} />
        </span>
        <div className="ab-connect-meta">
          <div className="ab-connect-name-line">
            <b>{displayName}</b>
            <span className="ab-connect-id">{displayId}</span>
          </div>
          <p className="ab-connect-state-text" role="status" title={statusText}>
            <i className="ab-conn-lamp-dot" data-state={lampState} aria-hidden="true" />
            <span>{statusText}</span>
          </p>
        </div>
        <div className="ab-connect-action">
          {enabled && (row?.status === 'error' || row?.status === 'offline') ? (
            <Btn small disabled={retrying} onClick={reconnect}>
              重试连接
            </Btn>
          ) : null}
        </div>
      </div>
      {enabled && lampState === 'error' ? (
        <ConnectionDiagnose st={st} instance={instance} compact />
      ) : null}
    </>
  )
}

function PairNewBot({ instance, selfId, toast, onBoundChange = undefined }) {
  const { data, error, load } = useAdapters()
  const row = data?.connections.find((bot) => bot.instance === instance)
  useEffect(() => {
    if (!row || row.status !== 'online') onBoundChange?.(false)
  }, [row?.status])
  // OneBot 的账号由服务端核对（可填数字 ID、wxid 或昵称），核对不通过不会上线
  const adapterId = String(instance || '').split('@')[0]
  const verifiedByServer = Boolean(
    data?.adapters.find((a) => a.id === adapterId)?.connect?.verifiesAccount,
  )
  if (row?.status === 'online' && selfId && !verifiedByServer && String(selfId) !== row.selfId)
    return (
      <p role="alert">{`实际登录的是 ${row.selfId}，与填写的 ${selfId} 不符。请返回修改账号或网关地址。`}</p>
    )
  if (!row || row.status !== 'online')
    return (
      <p role="status">
        {error || reasonText(row?.reason) || '正在核对登录账号。可以返回修改连接参数，或稍后绑定。'}
      </p>
    )
  return (
    <BindOwner
      key={row.selfId}
      auto
      row={row}
      owners={data.owners}
      toast={toast}
      reload={load}
      onBoundChange={onBoundChange}
    />
  )
}

export function AccountCards({ rows, go, right, toast, reload, onAdd }) {
  const [pending, setPending] = useState('')
  const restart = async (row) => {
    if (
      !(await confirmAction(
        '重新开始「' +
          (row.nickname || accountNumber(row) || row.id) +
          '」的所有会话？该账号的旧会话会归档。',
      ))
    )
      return
    setPending(row.platform + '/' + row.id)
    try {
      const result = await post('/sessions/reset', {
        platform: row.platform,
        botId: row.id,
        selfId: row.selfId,
      })
      toast(result.message, result.ok ? 'ok' : 'err')
      if (result.ok) await reload()
    } finally {
      setPending('')
    }
  }
  return (
    <section className="ab-accounts" aria-label="机器人账号">
      <header>
        <h2>机器人账号</h2>
        {right}
      </header>
      <div className="ab-account-grid">
        {rows.map((row) => {
          const status = row.status
          return (
            <div
              className="ab-account-card"
              key={JSON.stringify([row.instanceId, row.platform, row.id])}
            >
              <button
                type="button"
                className="ab-account"
                title={row.instanceId === sandboxAdapterId ? '打开聊天沙盒' : '查看机器人配置'}
                onClick={() =>
                  go(
                    row.instanceId === sandboxAdapterId
                      ? 'page:/sandbox'
                      : row.instanceId
                        ? 'ext:' + row.instanceId
                        : 'bots',
                  )
                }
              >
                <AccountIdentity row={row} rows={rows} />
                <span className="ab-account-status">
                  <i className={cx('ab-dot', STATUS_DOT[status])} />
                  {row.instanceId === sandboxAdapterId ? '沙盒' : STATUS_TEXT[status] || status}
                </span>
              </button>
              <Btn
                small
                disabled={Boolean(pending) || !row.id || !row.platform}
                onClick={() => restart(row)}
              >
                {pending === row.platform + '/' + row.id ? '处理中…' : '重新开始会话'}
              </Btn>
            </div>
          )
        })}
        <button type="button" className="ab-account-add" onClick={onAdd}>
          <span aria-hidden="true">＋</span>
          <span>
            <b>添加机器人</b>
            <small>连接平台账号，绑定人格和主人</small>
          </span>
        </button>
      </div>
    </section>
  )
}

function AddBotDialog({ data, st, go, toast, reload, close, welcome = false, error = null }) {
  const dialog = useRef(null)
  const completed = useRef(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    dialog.current?.showModal()
  }, [])
  return (
    <dialog
      className="ab-add-bot"
      ref={dialog}
      aria-labelledby="ab-add-bot-title"
      onClose={() => close(completed.current)}
      onCancel={(e) => {
        if (busy) e.preventDefault()
      }}
      onClick={(e) => {
        if (!busy && e.target === dialog.current) {
          const r = dialog.current.getBoundingClientRect()
          if (
            e.clientX < r.left ||
            e.clientX > r.right ||
            e.clientY < r.top ||
            e.clientY > r.bottom
          )
            dialog.current.close()
        }
      }}
    >
      <style>{styles}</style>
      <header>
        <h2 id="ab-add-bot-title">{welcome ? '接入机器人' : '添加机器人'}</h2>
        <Btn small kind="ghost" disabled={busy} onClick={() => dialog.current.close()}>
          {welcome ? '跳过引导' : '关闭'}
        </Btn>
      </header>
      {!data ? (
        <p role={error ? 'alert' : 'status'}>{error || '正在读取适配器配置…'}</p>
      ) : (
        <ConnectGuide
          adapters={data.adapters}
          st={st}
          toast={toast}
          onBusy={setBusy}
          onDone={async (instance) => {
            completed.current = true
            await reload()
            dialog.current?.close()
            if (!welcome) go('ext:' + instance)
          }}
        />
      )}
    </dialog>
  )
}

export function WelcomeGuide({ st, go, toast, reloadAccounts, close }) {
  const { data, error } = useAdapters()
  return (
    <AddBotDialog
      data={data}
      error={error}
      st={st}
      go={go}
      toast={toast}
      reload={reloadAccounts}
      close={close}
      welcome
    />
  )
}

export function NewBot({ st, go, toast, reloadAccounts, adapterId }) {
  const { data, error } = useAdapters()
  return (
    <Card title="添加机器人">
      {data ? (
        <ConnectGuide
          key={adapterId}
          initialId={adapterId}
          adapters={data.adapters}
          st={st}
          toast={toast}
          onDone={async (instance) => {
            await reloadAccounts()
            go('ext:' + instance)
          }}
        />
      ) : (
        error || '正在读取适配器配置…'
      )}
    </Card>
  )
}

export function Bots({ toast, st, go, reloadAccounts }) {
  const [adding, setAdding] = useState(false)
  const { data, error, load } = useAdapters()
  return (
    <div className="ab-grid">
      <style>{styles}</style>
      <Card
        title="机器人账号"
        desc={
          <span>
            {'按平台添加机器人，每个账号可独立设置主人与人格。 '}
            <a href={docsUrl} target="_blank" rel="noreferrer">
              查看接入文档 ↗
            </a>
          </span>
        }
        right={
          <Btn kind="primary" disabled={!data} onClick={() => setAdding(true)}>
            添加机器人
          </Btn>
        }
      >
        {error ? (
          <div className="ab-note err">{error}</div>
        ) : !data ? (
          <i className="ab-spin" />
        ) : (
          <BotList
            go={go}
            st={st}
            adapters={data.adapters}
            rows={data.connections.filter(
              (row) => isAccountEnabled(row) && row.instance !== sandboxAdapterId,
            )}
            owners={data.owners}
            toast={toast}
            reload={async () => {
              await load()
              await reloadAccounts()
            }}
          />
        )}
      </Card>
      {adding && data ? (
        <AddBotDialog
          data={data}
          st={st}
          go={go}
          toast={toast}
          reload={async () => {
            await reloadAccounts()
            await load()
          }}
          close={() => setAdding(false)}
        />
      ) : null}
    </div>
  )
}
