import React from '../../../../client/core/ui/react.ts'
import { useEffect, useRef, useState } from '../../../../client/core/ui/react.ts'
import { accountName } from '../../../../client/core/ui/bot-account.ts'
import { Card, Select } from '../../../../client/core/ui/ui.ts'
import { get, post } from '../../../../client/core/api/api.ts'
import { bindingKey } from '../../../../src/persona/bindings.ts'

const kinds = { group: '群聊', private: '私聊', channel: '频道', user: '用户' }
const targetLabel = (scope) =>
  [scope.platform, scope.botId, scope.type && kinds[scope.type] + ' ' + scope.id]
    .filter(Boolean)
    .join(' / ')

export function PersonaBindings({ st, toast, reload }) {
  const editor = useRef(null)
  useEffect(() => {
    if (window.matchMedia('(max-width: 760px)').matches) editor.current?.focus()
  }, [])
  const cards = st.personas || []
  const config = st.config.persona
  const bindings = config.bindings || []
  const [selected, select] = useState(config.current || cards[0]?.id || '')
  const [platform, setPlatform] = useState('')
  const [botId, setBot] = useState('')
  const [type, setType] = useState('')
  const [channel, setChannel] = useState('')
  const [busy, setBusy] = useState(false)
  const [channels, setChannels] = useState([])
  const connections = st.connections || []
  const platforms = [
    ...new Set<string>([...connections, ...bindings].map((row) => row.platform).filter(Boolean)),
  ]
  const chosenPlatform = platform || platforms[0] || ''
  const bots = connections.filter((row) => row.platform === chosenPlatform && row.id)
  const identityKey = JSON.stringify(bots.map((row) => [row.id, row.status]))
  useEffect(() => {
    let active = true
    setChannels([])
    if (chosenPlatform)
      get(
        '/persona/targets?platform=' +
          encodeURIComponent(chosenPlatform) +
          '&botId=' +
          encodeURIComponent(botId),
      ).then((r) => {
        if (active) setChannels(r.rows || [])
      })
    return () => {
      active = false
    }
  }, [chosenPlatform, botId, identityKey])
  const bind = async (scope, persona) => {
    if (busy) return
    setBusy(true)
    try {
      const result = await post('/persona/bind', { ...scope, persona })
      if (!result.ok) return toast(result.message || '保存绑定失败', 'err')
      await reload()
      toast(persona ? '人格绑定已保存' : '已解除绑定', 'ok')
    } catch (error) {
      toast(error.message || '保存绑定失败', 'err')
    } finally {
      setBusy(false)
    }
  }
  const scope = {
    platform: chosenPlatform,
    ...(botId && { botId }),
    ...(type && { type, id: channel.trim() }),
  }
  const targetKind = type === 'user' ? 'private' : type
  const fieldsReady = chosenPlatform && (!type || channel.trim())
  const options = cards.map((card) => ({ value: card.id, label: card.name }))
  return (
    <section ref={editor} tabIndex={-1} aria-label="配置单个会话的人格卡" className="ab-grid">
      <Card
        title="配置单个会话的人格卡"
        desc="已绑定的群聊、频道和私聊优先使用自己的角色卡。其他会话依次使用发言用户、机器人、平台和默认人格。"
      >
        <form
          className="ab-binding-form"
          onSubmit={(e) => {
            e.preventDefault()
            if (fieldsReady && selected) bind(scope, selected)
          }}
        >
          <div className="ab-binding-field">
            <span>平台</span>
            <Select
              ariaLabel="平台"
              value={chosenPlatform}
              placeholder="请先接入机器人"
              onChange={(p) => {
                setPlatform(p)
                setBot('')
                setChannel('')
              }}
              options={platforms.map((p) => ({ value: p, label: p }))}
            />
          </div>
          <div className="ab-binding-field">
            <span>机器人</span>
            <Select
              ariaLabel="机器人"
              value={botId}
              onChange={(id) => {
                setBot(id)
                setChannel('')
              }}
              options={[
                { value: '', label: '此平台全部机器人' },
                ...bots.map((row) => ({ value: row.id, label: accountName(row, bots) })),
              ]}
            />
          </div>
          <div className="ab-binding-field">
            <span>范围</span>
            <Select
              ariaLabel="范围"
              value={type}
              onChange={(k) => {
                setType(k)
                setChannel('')
              }}
              options={[
                { value: '', label: '全部会话' },
                ...Object.entries(kinds).map(([k, v]) => ({ value: k, label: String(v) })),
              ]}
            />
          </div>
          {type && (
            <div className="ab-binding-field">
              <span>已知会话</span>
              <Select
                ariaLabel="已知会话"
                value={
                  channels.some((c) => c.kind === targetKind && c.id === channel) ? channel : ''
                }
                onChange={setChannel}
                options={[
                  { value: '', label: '选择或填写 ID' },
                  ...channels
                    .filter((c) => c.kind === targetKind)
                    .map((c) => ({ value: c.id, label: c.name || c.id })),
                ]}
              />
            </div>
          )}
          {type && (
            <label className="ab-binding-field">
              <span>{kinds[type] + ' ID'}</span>
              <input
                aria-label={kinds[type] + ' ID'}
                required
                className="ab-input"
                value={channel}
                onChange={(e) => setChannel(e.target.value)}
              />
            </label>
          )}
          <div className="ab-binding-field">
            <span>角色卡</span>
            <Select ariaLabel="角色卡" value={selected} onChange={select} options={options} />
          </div>
          <button
            type="submit"
            className="ab-btn primary"
            disabled={busy || !fieldsReady || !selected}
          >
            保存绑定
          </button>
        </form>
      </Card>
      {bindings.length > 0 && (
        <Card title="已绑定的范围">
          {bindings.map((row) => (
            <div key={bindingKey(row)} className="ab-list-row">
              <div className="ab-list-main">
                <b>{cards.find((card) => card.id === row.persona)?.name || row.persona}</b>
                <small>{targetLabel(row)}</small>
              </div>
              <button
                type="button"
                className="ab-btn sm"
                disabled={busy}
                onClick={() => bind(row, null)}
              >
                解除绑定
              </button>
            </div>
          ))}
        </Card>
      )}
    </section>
  )
}
