import { sandboxAdapterId } from '../../../src/core/bot/sandbox.ts'
import React from '../../core/ui/react.ts'
import { confirmAction } from '../../core/ui/dialog.ts'
import { post } from '../../core/api/api.ts'
import { Btn } from '../../core/ui/ui.ts'
import { accountNumber, platformLabel, reasonText, STATUS_TEXT } from '../../core/ui/bot-account.ts'
import { instanceAccount, instanceNetworkLabel } from '../../core/ui/adapter-networks.ts'
import { BindOwner } from './BindOwner.tsx'
import { ConnectionDiagnose } from './Diagnose.tsx'

const presenceOf = (status: string) =>
  status === 'online'
    ? 'online'
    : status === 'connecting' || status === 'waiting'
      ? 'connecting'
      : 'offline'

export function BotList({ rows, owners, st, adapters = [], toast, reload, go }) {
  const reconnect = async (instance?: string) => {
    const r = await post('/bots/reconnect', instance ? { instance } : {})
    toast(r.message, r.ok ? 'ok' : 'err')
    reload()
  }
  const remove = async (row) => {
    if (!(await confirmAction('删除机器人 ' + row.instance + ' 并断开该连接？'))) return
    const result = await post('/panel/connect/remove', {
      instance: row.instance,
    })
    toast(result.ok ? '机器人已移除' : result.message, result.ok ? 'ok' : 'err')
    if (result.ok) await reload()
  }
  if (!rows.length)
    return <div className="ab-empty-hint">还没有机器人，点右上角「添加机器人」接入第一个账号。</div>
  const staleOwners = (owners || []).filter((o) => !o.botId)
  return (
    <div className="ab-bot-cards">
      {staleOwners.length ? (
        <div className="ab-note" role="status">
          有 {staleOwners.length}{' '}
          条主人记录缺少机器人实例（botId）。同平台多账号时不会自动猜测投递目标，请在对应机器人上重新绑定主人。
        </div>
      ) : null}
      {rows.map((row) => {
        const displayName =
          row.nickname ||
          accountNumber(row) ||
          instanceAccount(adapters, row.instance) ||
          row.instance ||
          '未登录'
        const presence = presenceOf(row.status)
        const online = row.status === 'online'
        return (
          <article
            key={row.instance + ':' + row.platform + ':' + row.id}
            className="ab-bot-card"
            data-presence={presence}
          >
            <header className="ab-bot-card-head">
              <span className="ab-account-avatar ab-bot-list-avatar" aria-hidden>
                <b>{Array.from(String(displayName))[0]}</b>
                {row.avatar ? (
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
              </span>
              <div className="ab-bot-card-title">
                <b>{displayName}</b>
                <span className="ab-muted ab-small">
                  {[
                    instanceNetworkLabel(adapters, row.instance) || platformLabel(row.platform),
                    accountNumber(row) || '未登录',
                    !row.appId && row.instance,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>
              <span className="ab-bot-status" data-presence={presence}>
                {STATUS_TEXT[row.status] || row.status}
              </span>
            </header>
            {row.reason ? <p className="ab-bot-card-reason">{reasonText(row.reason)}</p> : null}
            {online && row.instance !== sandboxAdapterId ? (
              <BindOwner row={row} owners={owners} toast={toast} reload={reload} />
            ) : null}
            {!online && row.instance ? (
              <ConnectionDiagnose st={st} instance={row.instance} />
            ) : null}
            <footer className="ab-bot-card-actions">
              {row.instance ? (
                <Btn small onClick={() => go('ext:' + row.instance)}>
                  {online ? '连接设置' : '编辑连接参数'}
                </Btn>
              ) : null}
              {!online && row.instance ? (
                <Btn small kind="ghost" onClick={() => reconnect(row.instance)}>
                  重连
                </Btn>
              ) : null}
              <Btn small kind="danger" onClick={() => remove(row)}>
                删除机器人
              </Btn>
            </footer>
          </article>
        )
      })}
    </div>
  )
}
