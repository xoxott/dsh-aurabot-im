import React from '../../core/ui/react.ts'
import { useEffect, useRef, useState } from '../../core/ui/react.ts'
import { get, post } from '../../core/api/api.ts'
import { copy } from '../../core/ui/format.ts'
import { Btn } from '../../core/ui/ui.ts'

export function BindOwner({ row, owners, toast, reload, auto = false, onBoundChange = undefined }) {
  const [ticket, setTicket] = useState(null)
  const [busy, setBusy] = useState(false)
  const [copyWindow, setCopyWindow] = useState(false)
  const [labels, setLabels] = useState({} as Record<string, string>)
  const copyTimer = useRef(null as ReturnType<typeof setTimeout> | null)
  const current = owners.filter((o) => o.platform === row.platform && o.botId === row.id)
  const stale = owners.filter((o) => o.platform === row.platform && !o.botId)
  const hasOwner = current.some((o) => (o.role ?? 5) === 5)
  useEffect(() => {
    onBoundChange?.(hasOwner)
  }, [hasOwner])
  useEffect(() => {
    const ids = current.map((o) => o.userId).filter(Boolean)
    if (!ids.length || !row?.platform || !row?.id) return
    let alive = true
    void get(
      `/permissions/names?platform=${encodeURIComponent(row.platform)}&botId=${encodeURIComponent(row.id)}&ids=${encodeURIComponent(ids.join(','))}`,
    )
      .then((r) => {
        if (!alive || !r?.ok) return
        const next: Record<string, string> = {}
        for (const id of ids) {
          const name = r.names?.[id]
          const account = r.aliases?.[id] || r.wxids?.[id]
          if (name && account && name !== account) next[id] = `${name} · ${account}`
          else if (name) next[id] = name
          else if (account) next[id] = account
        }
        if (Object.keys(next).length) setLabels((prev) => ({ ...prev, ...next }))
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [row?.platform, row?.id, current.map((o) => o.userId).join(',')])
  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current)
    },
    [],
  )
  const bind = async () => {
    setBusy(true)
    try {
      const result = await post('/panel/connect/owner', {
        instance: row.instance,
        platform: row.platform,
        botId: row.id,
        selfId: row.selfId,
      })
      if (!result.ok) {
        toast(result.message, 'err')
        return
      }
      setTicket({ ...result, count: current.length })
      if (copyTimer.current) clearTimeout(copyTimer.current)
      setCopyWindow(true)
      copyTimer.current = setTimeout(() => {
        copyTimer.current = null
        setCopyWindow(false)
      }, 6000)
      await reload()
    } finally {
      setBusy(false)
    }
  }
  // 机器人就是操作者本人的号（微信这类没法单独开号）时走这条：
  // 扫码登录已经证明所有权，不需要再把验证码发给自己。
  const bindSelf = async () => {
    setBusy(true)
    try {
      const result = await post('/panel/connect/self-owner', {
        instance: row.instance,
        platform: row.platform,
        botId: row.id,
      })
      toast(result.ok ? '已把本机登录账号设为主人' : result.message, result.ok ? 'ok' : 'err')
      if (result.ok) await reload()
    } finally {
      setBusy(false)
    }
  }
  const issued = useRef(false)
  useEffect(() => {
    if (auto && !issued.current && !hasOwner) {
      issued.current = true
      void bind()
    }
  }, [auto, hasOwner])
  const activeTicket = ticket && ticket.count === current.length && ticket.expires > Date.now()
  return (
    <div className="ab-bind-owner">
      {/* 账号名在左侧已经展示过，这里不再重复，只留身份信息 */}
      {current.length ? (
        <span className="ab-bind-tags">
          {current.map((o) => (
            <small key={o.userId}>
              {(o.role === 4 ? '管理员' : '拥有者') +
                ' · ' +
                (labels[o.userId] || o.userId) +
                (labels[o.userId] && labels[o.userId] !== o.userId ? `（${o.userId}）` : '')}
            </small>
          ))}
        </span>
      ) : null}
      {activeTicket && (
        <div className="ab-note" role="status">
          机器人已上线，请将此验证码私聊发送给机器人以绑定主人（五分钟有效）
          <code className="ab-bind-code">{ticket.code}</code>
        </div>
      )}
      {hasOwner ? (
        <small className="ab-muted ab-small">主人可在已放行的会话中授权管理员、管理名单</small>
      ) : activeTicket && copyWindow ? (
        <Btn
          small
          kind="primary"
          onClick={() => copy(ticket.code, toast, '验证码已复制，请私聊发送给机器人')}
        >
          一键复制
        </Btn>
      ) : (
        <div className="ab-bind-actions">
          <Btn small disabled={busy} onClick={bind}>
            {activeTicket ? '重新生成验证码' : '让好友私聊绑定'}
          </Btn>
          <Btn small kind={activeTicket ? 'ghost' : 'primary'} disabled={busy} onClick={bindSelf}>
            这台就是我的号，直接设为主人
          </Btn>
        </div>
      )}
      {hasOwner ? null : (
        <small className="ab-muted">
          个人号没法给机器人单独开号时，用「直接设为主人」：扫码登录本身就能证明是你的号。
        </small>
      )}
      {stale.length ? (
        <div className="ab-note" role="status">
          检测到 {stale.length}{' '}
          条未绑定机器人实例的旧主人记录，闹钟与主动私聊无法投递。请对本账号重新「绑定主人」。
        </div>
      ) : null}
    </div>
  )
}
