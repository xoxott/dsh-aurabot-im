import { PasswordInput } from './PasswordInput.tsx'
import type { ReactNode } from 'react'
import React, { useState, useEffect, useRef } from './react.ts'
import { CSS } from './base-styles.ts'
import { get } from '../api/api.ts'
import { editJsonDialog } from './dialog.ts'
import { getPath, pct, setPath } from './format.ts'
import { settingsEqual } from './settings-equal.ts'

const cx = (...a) => a.filter(Boolean).join(' ')

function useStyle() {
  React.useLayoutEffect(() => {
    let sheet = document.getElementById('aurabot-style')
    if (!sheet) {
      sheet = document.createElement('style')
      sheet.id = 'aurabot-style'
      document.head.appendChild(sheet)
    }
    if (sheet.textContent !== CSS) sheet.textContent = CSS
  }, [CSS])
}

function Switch({
  on,
  checked,
  onChange,
  disabled,
  title,
  label,
}: {
  on?: boolean
  checked?: boolean
  onChange: (value: boolean) => void
  disabled?: boolean
  title?: string
  label?: string
}) {
  const value = on === undefined ? checked : on
  return (
    <button
      type="button"
      className={cx('ab-switch', value && 'on')}
      onClick={() => !disabled && onChange(!value)}
      disabled={disabled}
      title={title || label}
      aria-label={title || label}
      role="switch"
      aria-checked={!!value}
    />
  )
}

function Row({
  label,
  hint,
  children,
  className = '',
  required = false,
  dirty = false,
  fieldKey = undefined,
  emptyRequired = false,
}: {
  label: ReactNode
  hint?: ReactNode
  children?: ReactNode
  className?: string
  required?: boolean
  dirty?: boolean
  fieldKey?: string
  emptyRequired?: boolean
}) {
  return (
    <div
      className={cx('ab-row', className)}
      data-field-key={fieldKey || undefined}
      data-required={required ? '' : undefined}
      data-empty-required={emptyRequired ? '' : undefined}
      data-dirty={dirty ? '' : undefined}
    >
      <div className="ab-label">
        <b>{label}</b>
        {hint ? <small>{hint}</small> : null}
      </div>
      <div className="ab-ctl">{children}</div>
    </div>
  )
}

function FoldHeading({ title, icon, open, toggle, summary = null, right }) {
  return (
    <div className="ab-fold-heading">
      <h3>
        <button type="button" className="ab-fold-trigger" aria-expanded={open} onClick={toggle}>
          {icon || null}
          <span>{title}</span>
          {summary ? <small>{summary}</small> : null}
          <i aria-hidden />
        </button>
      </h3>
      {right || null}
    </div>
  )
}

function Card({
  title,
  desc,
  icon,
  extra = null,
  right = extra,
  children,
  className,
  collapsible,
  defaultOpen = true,
}: {
  title?: ReactNode
  desc?: ReactNode
  icon?: ReactNode
  extra?: ReactNode
  right?: ReactNode
  children?: ReactNode
  className?: string
  collapsible?: boolean
  defaultOpen?: boolean
}) {
  const [open, setOpen] = useState(!collapsible || defaultOpen)
  const head = !title ? null : collapsible ? (
    <FoldHeading
      title={title}
      icon={icon}
      right={right}
      open={open}
      toggle={() => setOpen((v) => !v)}
    />
  ) : (
    <div className="ab-flex" style={{ marginBottom: desc ? 0 : 10 }}>
      <h3>
        {icon || null}
        {title}
      </h3>
      <div className="ab-spacer" />
      {right || null}
    </div>
  )
  return (
    <div className={cx('ab-card', className)}>
      {head}
      {desc && open ? <p className="ab-desc">{desc}</p> : null}
      {open ? children : null}
    </div>
  )
}

function Btn({
  kind,
  small,
  onClick,
  disabled,
  children,
  title,
}: {
  kind?: string
  small?: boolean
  onClick?: () => void
  disabled?: boolean
  children?: ReactNode
  title?: string
}) {
  const [busy, setBusy] = useState(false)
  return (
    <button
      type="button"
      title={title}
      className={cx('ab-btn', kind, small && 'sm')}
      disabled={disabled || busy}
      onClick={async () => {
        if (!onClick) return
        setBusy(true)
        try {
          await onClick()
        } finally {
          setBusy(false)
        }
      }}
    >
      {busy ? [<i key="s" className="ab-spin" />, ' 处理中'] : children}
    </button>
  )
}

let nextSelectId = 0

interface Choice<T> {
  disabled?: boolean
  value: T
  label: string
  optionLabel?: string
  desc?: string
  group?: string
}

function Select<T>({
  value,
  options,
  onChange,
  placeholder,
  width,
  ariaLabel,
  compact = false,
  showIdentity = false,
  onOpen,
  customOption,
  disabled = false,
  emptyLabel,
  remoteFilter = false,
  hasMoreRemote = false,
  onLoadMore,
  onQueryChange,
}: {
  value: T
  options: Choice<T>[]
  onChange: (value: T) => void
  placeholder?: string
  width?: string | number
  ariaLabel?: string
  compact?: boolean
  showIdentity?: boolean
  onOpen?: () => void
  disabled?: boolean
  /** 返回 null 表示"这次不提供自定义项"（例如输入的是名字而不是 ID） */
  customOption?: (text: string) => Choice<T> | null
  /** 无选项 / 无筛选结果时的提示；默认「没有匹配的选项」 */
  emptyLabel?: string
  /** 远程分页/搜索：不在本地再筛一遍，由父级按 q/offset 拉选项 */
  remoteFilter?: boolean
  hasMoreRemote?: boolean
  onLoadMore?: () => void
  onQueryChange?: (query: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [act, setAct] = useState(-1)
  const ref = useRef(null)
  const pop = useRef(null)
  const listId = useRef(null)
  if (!listId.current) listId.current = 'ab-sel-list-' + ++nextSelectId
  const [query, setQuery] = useState('')
  const [visibleCount, setVisibleCount] = useState(40)
  const [triggerHeight, setTriggerHeight] = useState(0)
  const needle = query.trim().toLocaleLowerCase()
  const matches = (option: Choice<T>, term: string) =>
    [option.label, option.optionLabel, option.value, option.desc, option.group].some(
      (text) => text != null && String(text).toLocaleLowerCase().includes(term),
    )
  // 选项少时不出搜索框：手机上一聚焦输入框就弹软键盘，把只有几项的列表挡住
  const searchable = options.length > 8 || Boolean(customOption) || Boolean(onQueryChange)
  const choices =
    remoteFilter || !needle ? options : options.filter((o) => matches(o, needle))
  const extra =
    customOption && needle && !options.some((o) => String(o.value) === query.trim())
      ? customOption(query.trim())
      : null
  const filtered = extra && String(extra.value) !== '' ? [...choices, extra] : choices
  const PAGE = 40
  const visible = filtered.slice(0, Math.max(PAGE, visibleCount))
  const localMore = filtered.length > visible.length
  const hasMore = localMore || Boolean(hasMoreRemote)
  const trigger = useRef(null)
  const search = useRef(null)
  const cur = options.find((o) => o.value === value)
  useEffect(() => {
    setVisibleCount(PAGE)
  }, [needle])
  useEffect(() => {
    onQueryChange?.(query)
  }, [query])
  useEffect(() => {
    if (!open) return
    const close = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])
  React.useLayoutEffect(() => {
    if (!open || !pop.current) return
    const menu = pop.current
    // 先藏起来再定位，避免第一帧出现在默认位置、随后跳到正确位置（看起来像闪一下）
    menu.style.visibility = 'hidden'
    menu.showPopover()
    search.current?.focus({ preventScroll: true })
    const position = () => {
      const anchor = ref.current.getBoundingClientRect()
      const gutter = 8
      const viewport = document.documentElement.clientWidth
      menu.style.minWidth = Math.min(anchor.width, viewport - gutter * 2) + 'px'
      const width = menu.offsetWidth
      const left = Math.max(gutter, Math.min(anchor.left, viewport - width - gutter))
      const below = innerHeight - anchor.bottom - gutter
      const above = anchor.top - gutter
      const up = below < Math.min(menu.scrollHeight, 260) && above > below
      menu.style.left = left + 'px'
      menu.style.maxHeight = Math.max(32, Math.min(320, (up ? above : below) - 4)) + 'px'
      menu.style.top = (up ? anchor.top - menu.offsetHeight - 4 : anchor.bottom + 4) + 'px'
    }
    const observer = new ResizeObserver(position)
    observer.observe(menu)
    position()
    menu.style.visibility = ''
    const reposition = (e) => {
      if (!menu.contains(e.target)) position()
    }
    window.addEventListener('scroll', reposition, true)
    window.addEventListener('resize', position)
    // 移动端点开下拉会弹起软键盘，视口变小后原先算好的位置会跑到键盘底下，
    // visualViewport 的 resize/scroll 能把菜单拉回可见区域。
    const vv = window.visualViewport
    vv?.addEventListener('resize', position)
    vv?.addEventListener('scroll', position)
    return () => {
      observer.disconnect()
      window.removeEventListener('scroll', reposition, true)
      window.removeEventListener('resize', position)
      vv?.removeEventListener('resize', position)
      vv?.removeEventListener('scroll', position)
      menu.hidePopover()
    }
  }, [open])
  useEffect(() => {
    const menu = pop.current
    const el = open && menu?.querySelector('.act')
    if (!el) return
    // 不用 scrollIntoView：它会连带滚动外层页面，打开下拉时整页跳一下
    if (el.offsetTop < menu.scrollTop) menu.scrollTop = el.offsetTop
    else if (el.offsetTop + el.offsetHeight > menu.scrollTop + menu.clientHeight)
      menu.scrollTop = el.offsetTop + el.offsetHeight - menu.clientHeight
  }, [act, open])
  const closeMenu = () => {
    setOpen(false)
    // 下一帧再聚焦：同一轮点击若在 <label> 里，聚焦会再次激活触发器把菜单打开
    queueMicrotask(() => trigger.current?.focus({ preventScroll: true }))
  }
  const pick = (o, e?: { preventDefault(): void; stopPropagation(): void }) => {
    if (o.disabled) return
    e?.preventDefault()
    e?.stopPropagation()
    // 先关菜单再通知父级，避免父级重渲染时菜单仍显示为打开
    setOpen(false)
    onChange(o.value)
    const focus = () => trigger.current?.focus?.({ preventScroll: true })
    if (typeof queueMicrotask === 'function') queueMicrotask(focus)
    else Promise.resolve().then(focus)
  }
  const openAt = () => {
    if (disabled) return
    setTriggerHeight(trigger.current?.getBoundingClientRect().height || 0)
    setQuery('')
    const index =
      cur && !cur.disabled ? options.indexOf(cur) : options.findIndex((o) => !o.disabled)
    setVisibleCount(Math.max(PAGE, (index >= 0 ? index : 0) + 1))
    setAct(index)
    setOpen(true)
    onOpen?.()
  }
  const onKey = (e) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'Escape' && open) {
      e.preventDefault()
      e.stopPropagation()
      closeMenu()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) return openAt()
      const direction = e.key === 'ArrowDown' ? 1 : -1
      const navList = visible
      let index = act < 0 && direction < 0 ? 0 : act
      for (let i = 0; i < navList.length; i++) {
        index = (index + direction + navList.length) % navList.length
        if (!navList[index].disabled) {
          setAct(index)
          break
        }
      }
    } else if (e.key === 'Enter' || (!open && e.key === ' ')) {
      e.preventDefault()
      e.stopPropagation()
      if (!open) openAt()
      else if (visible[act]) pick(visible[act], e)
    }
  }
  let lastGroup = null
  const items = []
  if (open)
    visible.forEach((o, i) => {
      if (o.group && o.group !== lastGroup)
        items.push(
          <div key={'g' + i} className="ab-sel-group">
            {o.group}
          </div>,
        )
      lastGroup = o.group || lastGroup
      items.push(
        <div
          key={'o' + i}
          id={listId.current + '-' + i}
          role="option"
          aria-disabled={o.disabled || undefined}
          aria-selected={o.value === value}
          className={cx('ab-sel-opt', o.value === value && 'on', i === act && 'act')}
          onMouseEnter={() => setAct(i)}
          onMouseDown={(e) => {
            // 阻止默认以免抢走焦点；阻止冒泡以免外层 <label> 再次点开触发器
            e?.preventDefault?.()
            e?.stopPropagation?.()
            pick(o, e)
          }}
          onClick={(e) => {
            e?.preventDefault?.()
            e?.stopPropagation?.()
            // 无事件对象时视为测试夹具直接调用（正式点击已在 mousedown 选中）
            if (e == null) pick(o)
          }}
        >
          <span className="ck">{o.value === value ? '✓' : ''}</span>
          <span className="tx">
            <span className="ab-sel-label">{o.optionLabel || o.label}</span>
            {o.desc ? <span className="ds">{o.desc}</span> : null}
          </span>
        </div>,
      )
    })
  if (open && hasMore)
    items.push(
      <button
        key="more"
        type="button"
        className="ab-sel-more"
        onMouseDown={(e) => {
          e?.preventDefault?.()
          e?.stopPropagation?.()
          if (localMore) setVisibleCount((count) => count + PAGE)
          else onLoadMore?.()
        }}
      >
        {localMore
          ? `加载更多（还剩 ${filtered.length - visible.length}）`
          : '加载更多'}
      </button>,
    )
  return (
    <div
      className={cx('ab-sel', open && 'open', compact && 'ab-sel-compact')}
      ref={ref}
      style={
        width ? ({ '--ab-sel-w': typeof width === 'number' ? width + 'px' : width } as any) : null
      }
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false)
      }}
    >
      {(!open || !searchable) && (
        <button
          type="button"
          ref={trigger}
          role="combobox"
          tabIndex={0}
          className="ab-sel-btn"
          data-empty={cur ? undefined : true}
          disabled={disabled}
          onClick={() => (open ? closeMenu() : openAt())}
          onKeyDown={onKey}
          aria-label={ariaLabel}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listId.current : undefined}
          aria-activedescendant={open && visible[act] ? listId.current + '-' + act : undefined}
        >
          {showIdentity && cur?.desc ? (
            <span className="ab-selected-identity">
              <b>{cur.optionLabel || cur.label}</b>
              <small>{cur.desc}</small>
            </span>
          ) : (
            <span className="v">
              {cur ? cur.label : <span className="ab-muted">{placeholder || '请选择'}</span>}
            </span>
          )}
          <svg
            className="chev"
            width={12}
            height={12}
            viewBox="0 0 12 12"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.8}
          >
            <path d="M3 4.5 6 7.5 9 4.5" />
          </svg>
        </button>
      )}
      {open && searchable && (
        <input
          ref={search}
          role="combobox"
          aria-label={ariaLabel || '筛选候选项'}
          aria-autocomplete="list"
          aria-controls={listId.current}
          aria-expanded={true}
          aria-activedescendant={visible[act] ? listId.current + '-' + act : undefined}
          className="ab-sel-search"
          style={triggerHeight ? { height: triggerHeight } : undefined}
          placeholder="输入关键词筛选"
          value={query}
          onKeyDown={onKey}
          onChange={(e) => {
            const next = e.target.value
            setQuery(next)
            const term = next.trim().toLocaleLowerCase()
            const matchesQuery = options.filter((option) => !term || matches(option, term))
            const first = matchesQuery.findIndex((option) => !option.disabled)
            setAct(first >= 0 || !customOption || !term ? first : matchesQuery.length)
          }}
        />
      )}
      {open ? (
        <div
          id={listId.current}
          ref={pop}
          popover="manual"
          className="ab-sel-pop"
          role="listbox"
          aria-label={ariaLabel}
        >
          {items.length ? (
            items
          ) : (
            <div className="ab-sel-group">
              {emptyLabel || (needle ? '没有匹配的选项' : '暂无可选项')}
            </div>
          )}
        </div>
      ) : null}
    </div>
  )
}

function Choices({ value, options, onChange }) {
  return (
    <div className="ab-choices" role="radiogroup">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          className={cx('ab-choice', o.value === value && 'on')}
          onClick={() => onChange(o.value)}
        >
          <b>
            {o.icon || null}
            {o.label}
          </b>
          {o.desc ? <small>{o.desc}</small> : null}
        </button>
      ))}
    </div>
  )
}

function FaceMapCard({ sources = [] }) {
  const [selected, setSelected] = useState('')
  const current = sources.find((row) => row.route === selected) || sources[0]
  const source = current?.route
  const [data, setData] = useState(null)
  const [q, setQ] = useState('')
  const [kind, setKind] = useState('all')
  const [copied, setCopied] = useState('')
  useEffect(() => {
    let alive = true
    setData(null)
    if (!source) return
    get(source)
      .then((r) => {
        if (alive && r && r.ok !== false) setData(r)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [source])
  if (!source) return null
  const faces = data ? data.faces || [] : []
  const emojis = data ? data.emojis || [] : []
  const all = [
    ...faces.map((x) => ({
      image: x.image,
      // 微信表情没有单张图源，用精灵图 + background-position 裁切
      sprite: x.sprite as { index: number } | undefined,
      kind: 'face',
      name: String(x.name),
      id: String(x.id),
      label: String(x.name),
    })),
    ...emojis.map((x) => ({
      kind: 'emoji',
      name: String(x.name),
      id: String(x.id),
      label: x.char + ' ' + x.name,
    })),
  ]
  const key = String(q || '')
    .trim()
    .toLowerCase()
  const rows = all.filter(
    (x) =>
      (kind === 'all' || x.kind === kind) &&
      (!key ||
        x.name.toLowerCase().includes(key) ||
        x.id.includes(key) ||
        x.label.toLowerCase().includes(key)),
  )
  const copy = (x) => {
    try {
      navigator.clipboard.writeText(x.id)
    } catch (e) {}
    setCopied(x.id)
    setTimeout(() => setCopied(''), 1200)
  }
  return (
    <Card
      title={'消息回应表情编号' + (all.length ? '（' + all.length + ' 条）' : '')}
      desc={'来自 ' + current.platform + ' · ' + current.label + '。点一行复制表情编号。'}
      right={
        sources.length > 1 ? (
          <Select
            value={source}
            options={sources.map((x) => ({ value: x.route, label: x.label }))}
            onChange={setSelected}
          />
        ) : null
      }
    >
      <div
        style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' }}
      >
        <Seg
          value={kind}
          options={[
            { value: 'all', label: '全部' },
            { value: 'face', label: '平台表情 ' + faces.length },
            { value: 'emoji', label: 'emoji ' + emojis.length },
          ]}
          onChange={setKind}
        />
        <input
          className="ab-input sm"
          placeholder="搜名字或编号"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          style={{ width: 180 }}
          data-empty={(q ?? '') === '' || undefined}
        />
        {copied ? (
          <span className="ab-small" style={{ color: 'var(--ab-ok)' }}>
            {'已复制 ' + copied}
          </span>
        ) : null}
      </div>
      {data === null ? (
        <div className="ab-muted ab-small">正在读表情目录…</div>
      ) : rows.length === 0 ? (
        <div className="ab-muted ab-small">没有匹配的</div>
      ) : (
        <div className="ab-face-map">
          {rows.map((x) => (
            <button
              key={x.kind + x.id}
              type="button"
              title={x.name + ' · 复制 ' + x.id}
              onClick={() => copy(x)}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                gap: 8,
                alignItems: 'center',
                font: 'inherit',
                fontSize: 12,
                padding: '4px 8px',
                borderRadius: 6,
                border: '1px solid rgba(127,127,127,.22)',
                background: 'rgba(127,127,127,.06)',
                color: 'inherit',
                cursor: 'pointer',
                textAlign: 'left',
              }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                {x.kind === 'face' && x.sprite && data?.sprite ? (
                  <span
                    aria-hidden="true"
                    style={{
                      flex: '0 0 auto',
                      width: 18,
                      height: 18,
                      borderRadius: 3,
                      backgroundImage: `url(${data.sprite.url})`,
                      // 精灵图：单元 60px、间隙 2px、11 列；缩放到 18px 显示
                      backgroundSize: `${data.sprite.pitch * data.sprite.columns * (18 / data.sprite.cell)}px auto`,
                      backgroundPosition: `${-((x.sprite.index % data.sprite.columns) * data.sprite.pitch) * (18 / data.sprite.cell)}px ${-(Math.floor(x.sprite.index / data.sprite.columns) * data.sprite.pitch) * (18 / data.sprite.cell)}px`,
                      backgroundRepeat: 'no-repeat',
                    }}
                  />
                ) : x.kind === 'face' && x.image ? (
                  <img
                    src={x.image}
                    alt=""
                    width={18}
                    height={18}
                    loading="lazy"
                    style={{ flex: '0 0 auto', width: 18, height: 18, objectFit: 'contain' }}
                    onError={(e) => {
                      e.currentTarget.style.visibility = 'hidden'
                    }}
                  />
                ) : null}
                <span
                  style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                >
                  {x.kind === 'emoji' ? x.label : x.name}
                </span>
              </span>
              <span
                style={{
                  fontFamily: 'ui-monospace, Consolas, monospace',
                  opacity: 0.75,
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                }}
              >
                {x.id}
              </span>
            </button>
          ))}
        </div>
      )}
    </Card>
  )
}

function Range({
  value,
  min,
  max,
  step,
  onChange,
  fmt,
}: {
  value: number
  min: number
  max: number
  step?: number
  onChange(value: number): void
  fmt?(value: number): ReactNode
}) {
  return (
    <div className="ab-range">
      <input
        type="range"
        min={min}
        max={max}
        step={step || 1}
        value={value ?? min}
        onChange={(e) => onChange(Number(e.target.value))}
        data-empty={(value ?? min ?? '') === '' || undefined}
      />
      <span className="val">{fmt ? fmt(value) : value}</span>
    </div>
  )
}

function Seg<T>({
  value,
  options,
  onChange,
  disabled,
}: {
  value: T
  options: Choice<T>[]
  onChange: (value: T) => void
  disabled?: boolean
}) {
  return (
    <div className={'ab-seg' + (disabled ? ' off' : '')}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          className={value === o.value ? 'on' : ''}
          disabled={!!disabled}
          onClick={() => {
            if (!disabled) onChange(o.value)
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

function Empty({ icon, text }: { icon?: ReactNode; text: ReactNode }) {
  return (
    <div className="ab-empty">
      <div className="big">{icon || '🐋'}</div>
      {text}
    </div>
  )
}

function ListArea({ value, onChange, placeholder, numbers }) {
  const parse = (t) =>
    t
      .split(numbers ? /[\n,，;；\s]+/ : /[\n,，;；]+/)
      .map((s) => s.trim())
      .filter(Boolean)
  const [text, setText] = useState(value.join('\n'))

  useEffect(() => {
    if (parse(text).join('\n') !== value.join('\n')) setText(value.join('\n'))
  }, [value.join('\n')])
  return (
    <textarea
      className="ab-textarea"
      style={{ minHeight: 60 }}
      placeholder={placeholder}
      value={text}
      onChange={(e) => {
        setText(e.target.value)
        onChange(parse(e.target.value))
      }}
      onBlur={() => setText(parse(text).join('\n'))}
      data-empty={(text ?? '') === '' || undefined}
    />
  )
}

export const FieldDefaults = React.createContext({})
export const FieldSaved = React.createContext({})

const FieldMenuIcon = ({ kind }: { kind: 'more' | 'json' | 'undo' | 'reset' }) => {
  if (kind === 'more') {
    return (
      <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true">
        <circle cx="5.5" cy="12" r="1.65" />
        <circle cx="12" cy="12" r="1.65" />
        <circle cx="18.5" cy="12" r="1.65" />
      </svg>
    )
  }
  if (kind === 'json') {
    return (
      <svg
        viewBox="0 0 24 24"
        width="15"
        height="15"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <polyline points="8 7 3 12 8 17" />
        <polyline points="16 7 21 12 16 17" />
        <line x1="14" y1="5" x2="10" y2="19" />
      </svg>
    )
  }
  if (kind === 'undo') {
    return (
      <svg
        viewBox="0 0 24 24"
        width="15"
        height="15"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M3 10a9 9 0 1 0 3-6.7L3 6" />
        <path d="M3 3v3h3" />
      </svg>
    )
  }
  return (
    <svg
      viewBox="0 0 24 24"
      width="15"
      height="15"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m7 21-4.3-4.3a1 1 0 0 1 0-1.4l9.6-9.6a1 1 0 0 1 1.4 0l5.6 5.6a1 1 0 0 1 0 1.4L13 19" />
      <path d="M22 21H7" />
      <path d="m5 11 9 9" />
    </svg>
  )
}

export function ResetValue({
  label,
  onReset,
  children,
  modified = false,
  dirty = false,
  onUndo = undefined,
  value = undefined,
  onEditJson = undefined,
}: {
  label: string
  onReset?: () => void
  children?: ReactNode
  modified?: boolean
  dirty?: boolean
  onUndo?: () => void
  value?: unknown
  onEditJson?: (next: unknown) => void
}) {
  const [open, setOpen] = useState(false)
  const menuWrapRef = useRef(null as HTMLDivElement | null)
  const canUndo = Boolean(onUndo && dirty)
  const canReset = Boolean(onReset && modified)
  const canEdit = Boolean(onEditJson)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      const root = menuWrapRef.current
      if (root && !root.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [open])

  const handleEditJson = async () => {
    setOpen(false)
    if (!onEditJson) return
    const res = await editJsonDialog(label, value)
    if (res?.ok) onEditJson(res.value)
  }

  return (
    <div
      className="ab-setting-actions"
      data-dirty={canUndo ? '' : undefined}
      data-modified={modified ? '' : undefined}
    >
      {children}
      <div
        ref={menuWrapRef}
        className="ab-field-more-wrap"
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setOpen(false)
            ;(menuWrapRef.current?.querySelector('.ab-field-more') as HTMLElement | null)?.focus()
          }
        }}
      >
        <button
          type="button"
          className={cx('ab-field-more', open && 'is-open')}
          title="配置项操作"
          aria-label={label + ' · 更多操作'}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
        >
          <FieldMenuIcon kind="more" />
        </button>
        {open && (
          <div className="ab-field-menu" role="menu">
            <button
              type="button"
              role="menuitem"
              className="ab-field-menu-item"
              disabled={!canEdit}
              onClick={handleEditJson}
            >
              <FieldMenuIcon kind="json" />
              <span>编辑 JSON</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="ab-field-menu-item"
              disabled={!canUndo}
              onClick={() => {
                setOpen(false)
                onUndo?.()
              }}
            >
              <FieldMenuIcon kind="undo" />
              <span>撤销更改</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="ab-field-menu-item"
              disabled={!canReset}
              onClick={() => {
                setOpen(false)
                onReset?.()
              }}
            >
              <FieldMenuIcon kind="reset" />
              <span>恢复默认值</span>
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

export function BoundField({ path, draft, setDraft, children }) {
  const defaults = React.useContext(FieldDefaults)
  const saved = React.useContext(FieldSaved)
  const defaultValue = getPath(defaults, path)
  const savedValue = getPath(saved, path)
  const currentValue = getPath(draft, path)
  const hasDefault = defaultValue !== undefined
  const hasSaved = savedValue !== undefined || getPath(saved, path + 'Set') !== undefined
  const hasBaseline = hasSaved || hasDefault
  if (!hasBaseline) return children
  const reset = () =>
    setDraft(
      setPath(
        draft,
        path,
        getPath(draft, path + 'Set') === true && defaultValue === ''
          ? null
          : structuredClone(defaultValue),
      ),
    )
  const undo = () =>
    setDraft(
      setPath(
        draft,
        path,
        savedValue !== undefined
          ? structuredClone(savedValue)
          : hasDefault
            ? structuredClone(defaultValue)
            : undefined,
      ),
    )
  const effectiveCurrent = currentValue === undefined && hasDefault ? defaultValue : currentValue
  const effectiveSaved = savedValue === undefined && hasDefault ? defaultValue : savedValue
  const isDirty = hasBaseline && !settingsEqual(effectiveCurrent, effectiveSaved)
  const isModified =
    hasDefault &&
    (getPath(draft, path + 'Set') === true || !settingsEqual(effectiveCurrent, defaultValue))
  return (
    <ResetValue
      label={path}
      value={currentValue}
      onEditJson={(next) => setDraft(setPath(draft, path, next))}
      onUndo={hasBaseline ? undo : undefined}
      dirty={isDirty}
      onReset={hasDefault ? reset : undefined}
      modified={isModified}
    >
      {children}
    </ResetValue>
  )
}

function useField(draft, setDraft): any {
  const controls = {
    sw: (path, extra) => (
      <Switch
        on={!!getPath(draft, path)}
        onChange={(v) => setDraft(setPath(draft, path, v))}
        {...(extra || {})}
      />
    ),
    text: (path, props) =>
      props?.type === 'password' ? (
        <PasswordInput
          id={props.id}
          className={cx('ab-input', props.size)}
          source={{ path }}
          saved={getPath(draft, path + 'Set')}
          value={getPath(draft, path)}
          aria-label={props['aria-label'] || path}
          placeholder={props.placeholder}
          onValue={(v) => setDraft((current) => setPath(current, path, v))}
        />
      ) : (
        <input
          id={props?.id}
          className={cx('ab-input', props && props.size)}
          value={getPath(draft, path) ?? ''}
          placeholder={props && props.placeholder}
          type={(props && props.type) || 'text'}
          onChange={(e) => setDraft(setPath(draft, path, e.target.value))}
          data-empty={(getPath(draft, path) ?? '') === '' || undefined}
        />
      ),
    area: (path, props) => (
      <textarea
        className={cx('ab-input', props && props.size)}
        rows={(props && props.rows) || 3}
        spellCheck={false}
        style={{
          fontFamily: 'ui-monospace, Consolas, monospace',
          fontSize: 12,
          lineHeight: 1.5,
          resize: 'vertical',
        }}
        value={getPath(draft, path) ?? ''}
        placeholder={props && props.placeholder}
        onChange={(e) => setDraft(setPath(draft, path, e.target.value))}
        data-empty={(getPath(draft, path) ?? '') === '' || undefined}
      />
    ),
    num: (path, props) => (
      <input
        className="ab-input sm"
        type="number"
        min={props && props.min}
        max={props && props.max}
        step={(props && props.step) || 1}
        value={getPath(draft, path) ?? ''}
        onChange={(e) =>
          setDraft(setPath(draft, path, e.target.value === '' ? '' : Number(e.target.value)))
        }
        data-empty={(getPath(draft, path) ?? '') === '' || undefined}
      />
    ),
    percent: (path) => (
      <Range
        min={0}
        max={100}
        value={pct(getPath(draft, path))}
        onChange={(v) => setDraft(setPath(draft, path, v / 100))}
        fmt={(v) => v + '%'}
      />
    ),
    range: (path, min, max, step, fmt) => (
      <Range
        min={min}
        max={max}
        step={step}
        value={getPath(draft, path)}
        onChange={(v) => setDraft(setPath(draft, path, v))}
        fmt={fmt}
      />
    ),
    list: (path, props) => (
      <ListArea
        value={getPath(draft, path) || []}
        placeholder={props && props.placeholder}
        numbers={props && props.numbers}
        onChange={(v) => setDraft(setPath(draft, path, v))}
      />
    ),
    select: (path, options, props) => (
      <Select
        value={getPath(draft, path) ?? ''}
        options={options}
        onChange={(v) => setDraft(setPath(draft, path, v))}
        {...(props || {})}
      />
    ),
    choices: (path, options) => (
      <Choices
        value={getPath(draft, path)}
        options={options}
        onChange={(v) => setDraft(setPath(draft, path, v))}
      />
    ),
  }
  return Object.fromEntries(
    Object.entries(controls).map(([name, render]) => [
      name,
      (path, ...args) => (
        <BoundField path={path} draft={draft} setDraft={setDraft}>
          {Reflect.apply(render, undefined, [path, ...args])}
        </BoundField>
      ),
    ]),
  )
}

function Fold({ title, summary = null, icon, children, defaultOpen = true, right = null }) {
  const [open, setOpen] = useState(!!defaultOpen)
  return (
    <div className="ab-card">
      <FoldHeading
        title={title}
        icon={icon}
        summary={summary}
        right={right}
        open={open}
        toggle={() => setOpen((v) => !v)}
      />
      {open ? <div className="ab-fold-body">{children}</div> : null}
    </div>
  )
}

function usePersisted(key, initial) {
  const full = 'aurabot.pref.' + key
  const [v, setV] = useState(() => {
    try {
      const raw = localStorage.getItem(full)
      if (raw === null) return initial
      const parsed = JSON.parse(raw)

      return typeof parsed === typeof initial ? parsed : initial
    } catch (e) {
      return initial
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(full, JSON.stringify(v))
    } catch (e) {}
  }, [v])
  return [v, setV]
}

export {
  cx,
  CSS,
  useStyle,
  Switch,
  Row,
  Card,
  Btn,
  nextSelectId,
  Select,
  Choices,
  FaceMapCard,
  Range,
  Seg,
  Empty,
  ListArea,
  useField,
  Fold,
  usePersisted,
}
