import React from '../../core/ui/react.ts'
import { useState } from '../../core/ui/react.ts'
import { get } from '../../core/api/api.ts'
import { Btn } from '../../core/ui/ui.ts'

interface Check {
  id: string
  label: string
  ok: boolean
  detail: string
  hint?: string
}

/** 适配器实例自己注册的扩展路由；没注册就返回空串，调用方据此隐藏入口 */
export function instanceRoute(st, instance: string, name: string) {
  const [id, suffix] = String(instance || '').split('@')
  if (!id) return ''
  const path = '/ext/' + id + (suffix ? '/i/' + suffix : '') + '/' + name
  const routes = (st?.modules || []).flatMap((m) => [
    ...(m.routes || []),
    ...(m.instances || []).flatMap((item) => item.routes || []),
  ])
  return routes.includes(path) ? path : ''
}

export function ConnectionDiagnose({ st, instance, compact = false }) {
  const diagnoseUrl = instanceRoute(st, instance, 'diagnose')
  const testUrl = instanceRoute(st, instance, 'test')
  const [busy, setBusy] = useState('')
  const [checks, setChecks] = useState(null as Check[] | null)
  const [summary, setSummary] = useState(null as { ok: boolean; text: string } | null)
  if (!diagnoseUrl && !testUrl) return null

  const run = async (kind: 'diagnose' | 'test') => {
    setBusy(kind)
    try {
      const r = await get(kind === 'diagnose' ? diagnoseUrl : testUrl)
      if (kind === 'diagnose') {
        setChecks(Array.isArray(r.items) ? r.items : [])
        setSummary({
          ok: Boolean(r.ok),
          text: r.ok ? '各项检查都通过了' : r.problem || r.message || '有检查没通过，看下面的提示',
        })
      } else {
        setSummary({
          ok: Boolean(r.ok),
          text: r.message || (r.ok ? '连接正常' : '测试失败'),
        })
      }
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="ab-diagnose" data-compact={compact ? '1' : undefined}>
      <div className="ab-diagnose-actions">
        {testUrl ? (
          <Btn small disabled={Boolean(busy)} onClick={() => run('test')}>
            {busy === 'test' ? '测试中…' : '测试连接'}
          </Btn>
        ) : null}
        {diagnoseUrl ? (
          <Btn small kind="ghost" disabled={Boolean(busy)} onClick={() => run('diagnose')}>
            {busy === 'diagnose' ? '诊断中…' : '诊断问题'}
          </Btn>
        ) : null}
      </div>
      {summary ? (
        <p className="ab-diagnose-summary" data-ok={summary.ok ? '1' : '0'} role="status">
          {summary.text}
        </p>
      ) : null}
      {checks?.length ? (
        <ul className="ab-diagnose-list">
          {checks.map((item) => (
            <li key={item.id} data-ok={item.ok ? '1' : '0'}>
              <span className="ab-diagnose-badge">{item.ok ? '通过' : '异常'}</span>
              <div>
                <b>{item.label}</b>
                <small>{item.detail}</small>
                {!item.ok && item.hint ? (
                  <small className="ab-diagnose-hint">{item.hint}</small>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
