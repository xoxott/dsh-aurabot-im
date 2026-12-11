import React from '../core/ui/react.ts'

export function usePanelSubview(key: string, fallback: string, alternatives: string[]) {
  const [value, setValue] = React.useState(() => {
    try {
      const saved = localStorage.getItem(key)
      return alternatives.includes(saved) ? saved : fallback
    } catch {
      return fallback
    }
  })
  function select(next: string) {
    setValue(next)
    try {
      localStorage.setItem(key, next)
    } catch {}
  }
  return [value, select] as const
}

export function PanelLayout({ navigation, children }) {
  return (
    <div className="ab-wrap">
      <a
        className="ab-skip-content"
        href="#aurabot-content"
        onClick={(event) => {
          event.preventDefault()
          event.currentTarget.closest('.ab-wrap')?.querySelector('main')?.focus()
        }}
      >
        跳到主要内容
      </a>
      {navigation}
      <main className="ab-content" id="aurabot-content" tabIndex={-1}>
        {children}
      </main>
    </div>
  )
}

export function CapabilityNotice({
  title,
  usage,
  names,
  command = false,
}: {
  title: string
  usage: string
  names?: string[]
  command?: boolean
}) {
  if (!names?.length) return null
  const list = (items: string[]) => (
    <ul>
      {items.map((name) => (
        <li key={name}>
          <code>{command ? '/' + name : name}</code>
        </li>
      ))}
    </ul>
  )
  const preview = names.length > 5 ? 2 : names.length
  return (
    <section className="ab-note ab-capability-note" aria-label={title}>
      <header>
        <strong>{title}</strong>
        <span className="ab-muted">{usage}</span>
      </header>
      {list(names.slice(0, preview))}
      {preview < names.length && (
        <details>
          <summary>
            {'其余 ' + (names.length - preview) + (command ? ' 条指令' : ' 个工具')}
          </summary>
          {list(names.slice(preview))}
        </details>
      )}
    </section>
  )
}
