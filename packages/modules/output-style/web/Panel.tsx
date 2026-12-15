import React, { useEffect, useState } from '../../../../client/core/ui/react.ts'
import { get, post } from '../../../../client/core/api/api.ts'
import { BoundField, Btn, Card, Row, Select, Switch } from '../../../../client/core/ui/ui.ts'
import { toneSettings, type ToneSettings } from '../settings.ts'
import { OutboundPolicy } from './OutboundPolicy.tsx'

const levels = [
  { value: 'light', label: '轻' },
  { value: 'normal', label: '中' },
  { value: 'max', label: '强' },
] as const

interface DemoSample {
  topic: string
  personaName?: string
  personaSummary?: string
  original: string
  rewritten: string
}

interface StatItem {
  label: string
  value: number
  hint?: string
}

type PanelDraft = {
  ext?: Record<string, any>
  [key: string]: unknown
}

type PanelToast = ((message: string, kind?: string) => void) | undefined

function asStatItems(value: unknown): StatItem[] {
  if (!Array.isArray(value)) return []
  const out: StatItem[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    if (typeof row.label !== 'string') continue
    const next: StatItem = { label: row.label, value: Number(row.value) || 0 }
    if (typeof row.hint === 'string') next.hint = row.hint
    out.push(next)
  }
  return out
}

export function OutputStyle({
  draft,
  setDraft,
  toast,
}: {
  draft: PanelDraft
  setDraft: (edit: (current: PanelDraft) => PanelDraft) => void
  toast?: PanelToast
}) {
  const [demo, setDemo] = useState(null as DemoSample | null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [stats, setStats] = useState([] as StatItem[])
  const [statsSince, setStatsSince] = useState('自本次启动以来')
  const [statsBusy, setStatsBusy] = useState(false)
  const saved = (draft.ext?.['output-style'] || {}) as Record<string, unknown>
  const tone = toneSettings(saved)
  const change = (patch: Partial<ToneSettings>) =>
    setDraft((current: PanelDraft) => ({
      ...current,
      ext: {
        ...current.ext,
        'output-style': { ...(current.ext?.['output-style'] || {}), ...patch },
      },
    }))
  const loadStats = () =>
    get('/output-style/stats').then((r: { ok?: boolean; stats?: unknown; since?: unknown }) => {
      if (!r?.ok) return
      setStats(asStatItems(r.stats))
      if (typeof r.since === 'string' && r.since) setStatsSince(r.since)
    })
  useEffect(() => {
    void loadStats()
    const timer = setInterval(() => void loadStats(), 10000)
    return () => clearInterval(timer)
  }, [])
  async function resetStats() {
    if (statsBusy) return
    setStatsBusy(true)
    try {
      const r = (await post('/output-style/stats/reset', {})) as {
        ok?: boolean
        message?: string
        stats?: unknown
      }
      if (!r?.ok) throw new Error(r?.message || '清零失败')
      setStats(asStatItems(r.stats))
      toast?.('已清零风格审核统计', 'ok')
    } catch (err) {
      toast?.(err instanceof Error ? err.message : '清零失败', 'err')
    } finally {
      setStatsBusy(false)
    }
  }
  async function generateDemo() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const res = (await post('/output-style/live-demo', {
        ...tone,
        previous: demo?.topic || '',
      })) as {
        ok?: boolean
        message?: string
        topic?: string
        personaName?: string
        personaSummary?: string
        original?: string
        rewritten?: string
      }
      if (!res?.ok) throw new Error(res?.message || '生成对比失败')
      setDemo({
        topic: res.topic || '',
        personaName: res.personaName || '',
        personaSummary: res.personaSummary || '',
        original: res.original || '',
        rewritten: res.rewritten || '',
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : '生成对比失败'
      setError(message)
      toast?.(message, 'err')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="ab-grid">
      <OutboundPolicy toast={toast} />
      <Card
        title="去掉模型的人机味"
        desc="通过提示词引导并在发送文本、语音正文与合并转发前由独立持续会话按当前人格简述审核（quote、at 及图片等非语言块原样保留）：符合人格直接放行，人机味过重时自动改写后再发送。"
        right={
          <BoundField path="ext.output-style.toneEnabled" draft={draft} setDraft={setDraft}>
            <Switch
              on={tone.toneEnabled}
              title="去掉模型的人机味"
              onChange={(toneEnabled) => change({ toneEnabled })}
            />
          </BoundField>
        }
      >
        {stats.length ? (
          <>
            <div className="ab-flex" style={{ gap: 8, flexWrap: 'wrap', margin: '0 0 8px' }}>
              {(stats as StatItem[]).map((s: StatItem) => (
                <div
                  key={s.label}
                  className="ab-card"
                  style={{ flex: '1 1 88px', padding: '8px 10px' }}
                  title={s.hint}
                >
                  <div className="ab-muted ab-small">{s.label}</div>
                  <b>{s.value}</b>
                </div>
              ))}
            </div>
            <div
              className="ab-muted ab-small"
              style={{
                margin: '-2px 0 10px',
                display: 'flex',
                gap: 8,
                alignItems: 'center',
                flexWrap: 'wrap',
              }}
            >
              <span>{statsSince} · 与上方「主动推送」统计分开</span>
              <button
                type="button"
                className="ab-btn sm"
                disabled={statsBusy}
                onClick={() => void resetStats()}
              >
                清零
              </button>
            </div>
          </>
        ) : null}
        {tone.toneEnabled && (
          <>
            <Row label="口语强度">
              <BoundField path="ext.output-style.strength" draft={draft} setDraft={setDraft}>
                <Select
                  value={tone.strength}
                  options={[...levels]}
                  onChange={(strength) => change({ strength })}
                />
              </BoundField>
            </Row>
            <Row label="语气修饰" hint="控制草稿中「也」「好像」等词的使用频率。">
              <BoundField path="ext.output-style.marks" draft={draft} setDraft={setDraft}>
                <Select
                  value={tone.marks}
                  options={[{ value: 'off' as const, label: '关' }, ...levels]}
                  onChange={(marks) => change({ marks })}
                />
              </BoundField>
            </Row>
            <Row label="修正草稿语病">
              <BoundField path="ext.output-style.grammar" draft={draft} setDraft={setDraft}>
                <Switch
                  on={tone.grammar}
                  title="修正草稿语病"
                  onChange={(grammar) => change({ grammar })}
                />
              </BoundField>
            </Row>
            <Row
              label="持续会话轮数上限"
              hint="首次向审核会话发送人格简述，后续仅发待审文本；达到轮数上限后自动开启新会话。"
            >
              <BoundField path="ext.output-style.maxHistoryTurns" draft={draft} setDraft={setDraft}>
                <input
                  type="number"
                  min={1}
                  max={50}
                  className="ab-input"
                  aria-label="持续会话轮数上限"
                  value={tone.maxHistoryTurns}
                  onChange={(event) => {
                    const next = event.currentTarget.valueAsNumber
                    if (Number.isInteger(next) && next >= 1 && next <= 50)
                      change({ maxHistoryTurns: next })
                  }}
                />
              </BoundField>
            </Row>
            <Row
              label="实时效果对比"
              hint="由模型生成一段带人机口吻的示例，再按当前人格简述执行一轮发送前风格审核并对比效果。"
            >
              <Btn kind="primary" disabled={busy} onClick={() => void generateDemo()}>
                {busy ? '生成与润色中…' : '现在就修改一版'}
              </Btn>
            </Row>
            {error && (
              <p className="ab-note" role="alert" style={{ color: 'var(--err, #ef4444)' }}>
                {error}
              </p>
            )}
            {demo && (
              <div style={{ display: 'grid', gap: 10 }}>
                {demo.topic && (
                  <div className="ab-hint">
                    示例话题：{demo.topic}
                    {demo.personaName ? ` · 当前人格：${demo.personaName}` : ''}
                  </div>
                )}
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
                    gap: 12,
                  }}
                >
                  <div
                    className="ab-note"
                    style={{ margin: 0, display: 'grid', gap: 6, alignContent: 'start' }}
                  >
                    <strong style={{ fontSize: 'var(--ab-text-sm, 12px)', color: 'var(--sub)' }}>
                      原人机口吻
                    </strong>
                    <div
                      aria-label="原人机口吻"
                      style={{ whiteSpace: 'pre-wrap', lineHeight: 1.65 }}
                    >
                      {demo.original}
                    </div>
                  </div>
                  <div
                    className="ab-note"
                    style={{
                      margin: 0,
                      display: 'grid',
                      gap: 6,
                      alignContent: 'start',
                      borderColor: 'color-mix(in srgb, var(--acc) 45%, var(--line))',
                    }}
                  >
                    <strong style={{ fontSize: 'var(--ab-text-sm, 12px)', color: 'var(--acc)' }}>
                      优化后内容
                    </strong>
                    <div
                      aria-label="优化后内容"
                      style={{ whiteSpace: 'pre-wrap', lineHeight: 1.65 }}
                    >
                      {demo.rewritten}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </Card>
    </div>
  )
}
