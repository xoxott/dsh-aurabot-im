import React, { useState } from '../../../../client/core/ui/react.ts'
import { post, get } from '../../../../client/core/api/api.ts'
import { Btn, Card, Row, Switch } from '../../../../client/core/ui/ui.ts'

const leftText = (ms: number) => {
  const min = Math.max(0, Math.round(ms / 60000))
  return min < 60 ? min + ' 分钟' : Math.round(min / 60) + ' 小时'
}

/**
 * 需要主人拍板的事：待确认的行动单、熔断后的复核、被压下去的话题、浏览模块接管。
 * 都没有时整张卡不显示。
 */
export function AutotelicInbox({ s, toast, reload }) {
  const [busy, setBusy] = useState('')
  if (!s) return null
  const pending = s.pendingConfirms || []
  const fb = s.feedback || null
  const parked = fb ? Object.entries(fb.park || {}) : []
  const suppressed = fb ? (fb.suppress || []).filter((tag) => !fb.park?.[tag]) : []
  const takeover = s.takeover || { active: false, targets: [] }

  const run = async (key: string, path: string, body: Record<string, unknown>) => {
    setBusy(key)
    try {
      const r = await post(path, body)
      toast(r.message || (r.ok === false ? '没成功' : '好了'), r.ok === false ? 'err' : 'ok')
    } finally {
      setBusy('')
      reload()
    }
  }
  const toggleTakeover = async (on: boolean) => {
    if (on) {
      const probe = await get('/autotelic/takeover-status')
      if (probe.ok && !(probe.candidates || []).length)
        return toast('没找到可接管的浏览模块，装了抖音 / B 站之类的模块再开', 'err')
    }
    return run('takeover', '/autotelic/takeover', { on })
  }

  const hasWork = pending.length || fb?.needsReview || parked.length || suppressed.length
  return (
    <Card
      title="需要你处理"
      desc={
        hasWork
          ? '她想做但要你点头的事，以及被你压下去的话题。行动单过了确认窗口会自动作废。'
          : '现在没有要你拍板的事。'
      }
    >
      {pending.length ? (
        <div className="ab-autotelic-inbox">
          {pending.map((item) => (
            <div key={item.ticketId} className="ab-autotelic-ticket">
              <div className="ab-autotelic-ticket-main">
                <b>{item.intent || item.ticketId}</b>
                <small className="ab-muted">
                  {[item.tag, '还剩 ' + leftText(item.expiresAt - Date.now())]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </div>
              <div className="ab-autotelic-ticket-actions">
                <Btn
                  small
                  kind="primary"
                  disabled={Boolean(busy)}
                  onClick={() =>
                    run('ok:' + item.ticketId, '/autotelic/confirm', { ticketId: item.ticketId })
                  }
                >
                  {busy === 'ok:' + item.ticketId ? '执行中…' : '让她去做'}
                </Btn>
                <Btn
                  small
                  kind="ghost"
                  disabled={Boolean(busy)}
                  onClick={() =>
                    run('no:' + item.ticketId, '/autotelic/confirm', {
                      ticketId: item.ticketId,
                      action: 'cancel',
                    })
                  }
                >
                  取消
                </Btn>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {fb?.needsReview ? (
        <div className="ab-note warn ab-autotelic-review">
          <span>
            {fb.silent ? '她连续被纠偏，已进入静默期，' : '她连续被纠偏过，'}
            等你看一眼最近的任务再放行。
          </span>
          <Btn
            small
            disabled={Boolean(busy)}
            onClick={() => run('review', '/autotelic/feedback', { action: 'clearReview' })}
          >
            看过了，放行
          </Btn>
        </div>
      ) : null}

      {parked.length || suppressed.length ? (
        <Row label="压下去的话题" hint="被纠偏后她暂时不碰这些方向；点一下让她重新可以聊">
          <div className="ab-autotelic-tags">
            {[
              ...parked.map(([tag, info]: [string, any]) => ({
                tag,
                note: info?.until ? leftText(info.until - Date.now()) + '后' : '',
              })),
              ...suppressed.map((tag) => ({ tag, note: '' })),
            ].map(({ tag, note }) => (
              <button
                key={tag}
                type="button"
                className="ab-chip solid"
                title={note ? note + '自动恢复，点击现在恢复' : '点击恢复'}
                disabled={Boolean(busy)}
                onClick={() =>
                  run('resume:' + tag, '/autotelic/feedback', {
                    action: 'resume',
                    tag,
                    source: 'panel',
                  })
                }
              >
                {tag} ✕
              </button>
            ))}
          </div>
        </Row>
      ) : null}

      <Row
        label="接管浏览模块"
        hint={
          takeover.active
            ? '已接管：' + takeover.targets.map((t) => t.id || t.key).join('、') + '。关掉会还原原配置'
            : '打开后，抖音 / B 站之类模块的自动浏览改由她的回味决定刷什么'
        }
      >
        <Switch
          on={Boolean(takeover.active)}
          disabled={busy === 'takeover'}
          onChange={(on) => toggleTakeover(on)}
        />
      </Row>
    </Card>
  )
}

/** v5 预览：最近注意到的事和下一次回味时间 */
export function PreviewNote({ pv }) {
  const recent = pv.recent || []
  const next = pv.nextFireAt || pv.schedule?.nextFireAt
  return (
    <div className="ab-note" style={{ marginTop: 8 }}>
      <div className="ab-small">
        {'观察 ' +
          (pv.observe?.total ?? recent.length) +
          ' 条' +
          (next ? ' · 下一次回味在 ' + leftText(next - Date.now()) + '后' : '')}
      </div>
      {recent.length ? (
        recent.map((r) => (
          <div key={r.id} className="ab-small ab-muted" style={{ marginTop: 4 }}>
            {'· [' + (r.source || r.tag || '观察') + '] ' + String(r.text || '').slice(0, 80)}
          </div>
        ))
      ) : (
        <div className="ab-small ab-muted" style={{ marginTop: 4 }}>
          最近没有新的观察，下一轮会跳过模型。
        </div>
      )}
      {pv.hint ? (
        <div className="ab-small ab-muted" style={{ marginTop: 6 }}>
          {pv.hint}
        </div>
      ) : null}
    </div>
  )
}
