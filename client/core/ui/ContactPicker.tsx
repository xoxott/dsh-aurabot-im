import React, { useEffect, useRef, useState } from './react.ts'
import { Select, cx } from './Controls.tsx'

type Choice<T> = {
  value: T
  label: string
  optionLabel?: string
  desc?: string
  group?: string
  disabled?: boolean
}

const PAGE = 40

/**
 * 联系人/群选择：
 * - 桌面端继续用可搜索 Select（带分页加载更多）
 * - 移动端改为全屏选人层（盖在当前设置页上），选完/返回后回到原页面
 */
export function ContactPicker<T>({
  value,
  options,
  onChange,
  placeholder,
  ariaLabel,
  showIdentity = false,
  onOpen,
  customOption,
  disabled = false,
  emptyLabel,
}: {
  value: T
  options: Choice<T>[]
  onChange: (value: T) => void
  placeholder?: string
  ariaLabel?: string
  showIdentity?: boolean
  onOpen?: () => void
  customOption?: (text: string) => Choice<T> | null
  disabled?: boolean
  emptyLabel?: string
}) {
  const [mobile, setMobile] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(max-width:640px)').matches,
  )
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [visibleCount, setVisibleCount] = useState(PAGE)
  const sheet = useRef(null)
  const search = useRef(null)
  const title = ariaLabel || '选择联系人'

  const close = () => {
    setOpen(false)
    setQuery('')
  }

  useEffect(() => {
    // 只用宽度判断：DevTools 开手机模式时 pointer:coarse 也会亮，
    // 但真正要的是窄屏全屏选人，避免桌面触摸屏误进 sheet。
    const media = window.matchMedia('(max-width:640px)')
    const sync = () => setMobile(media.matches)
    sync()
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  }, [])

  useEffect(() => {
    setVisibleCount(PAGE)
  }, [query, open])

  useEffect(() => {
    const node = sheet.current
    if (!open || !mobile || !node) return
    if (!node.open) node.showModal()
    queueMicrotask(() => search.current?.focus({ preventScroll: true }))
    onOpen?.()
    return () => {
      if (node.open) node.close()
    }
  }, [open, mobile])

  if (!mobile) {
    return (
      <Select
        value={value}
        options={options}
        onChange={onChange}
        placeholder={placeholder}
        ariaLabel={ariaLabel}
        showIdentity={showIdentity}
        onOpen={onOpen}
        customOption={customOption}
        disabled={disabled}
        emptyLabel={emptyLabel}
      />
    )
  }

  const needle = query.trim().toLocaleLowerCase()
  const matches = (option: Choice<T>, term: string) =>
    [option.label, option.optionLabel, option.value, option.desc, option.group].some(
      (text) => text != null && String(text).toLocaleLowerCase().includes(term),
    )
  const choices = needle ? options.filter((o) => matches(o, needle)) : options
  const extra =
    customOption && needle && !options.some((o) => String(o.value) === query.trim())
      ? customOption(query.trim())
      : null
  const filtered = extra && String(extra.value) !== '' ? [...choices, extra] : choices
  const visible = filtered.slice(0, visibleCount)
  const hasMore = filtered.length > visible.length
  const cur = options.find((o) => o.value === value)

  const pick = (option: Choice<T>) => {
    if (option.disabled) return
    onChange(option.value)
    close()
  }

  return (
    <div className="ab-contact-picker">
      <button
        type="button"
        className="ab-sel-btn ab-contact-trigger"
        disabled={disabled}
        data-empty={cur ? undefined : true}
        aria-label={title}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          if (disabled) return
          setOpen(true)
        }}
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
          aria-hidden
        >
          <path d="M3 4.5 6 7.5 9 4.5" />
        </svg>
      </button>
      <dialog
        ref={sheet}
        className="ab-contact-sheet"
        aria-label={title}
        onClose={close}
        onCancel={(e) => {
          e.preventDefault()
          close()
        }}
      >
        <header className="ab-contact-sheet-head">
          <button type="button" className="ab-btn sm ab-contact-sheet-back" onClick={close}>
            ← 返回
          </button>
          <b className="ab-contact-sheet-title">{title}</b>
          <button type="button" className="ab-btn sm" onClick={close}>
            关闭
          </button>
        </header>
        <p className="ab-contact-sheet-hint">从好友里选一位，或搜索备注/昵称/ID。选好后会回到设置页。</p>
        <input
          ref={search}
          className="ab-input ab-contact-sheet-search"
          type="search"
          placeholder="搜索备注/昵称，或粘贴 ID"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          data-empty={(query ?? '') === '' || undefined}
        />
        <div
          className="ab-contact-sheet-list"
          role="listbox"
          aria-label={title}
          onScroll={(e) => {
            if (!hasMore) return
            const el = e.currentTarget
            if (el.scrollTop + el.clientHeight >= el.scrollHeight - 48) {
              setVisibleCount((count) => count + PAGE)
            }
          }}
        >
          {visible.length ? (
            visible.map((option) => (
              <button
                key={String(option.value)}
                type="button"
                role="option"
                aria-selected={option.value === value}
                disabled={option.disabled}
                className={cx('ab-contact-sheet-item', option.value === value && 'on')}
                onClick={() => pick(option)}
              >
                <span className="ab-contact-sheet-label">{option.optionLabel || option.label}</span>
                {option.desc ? <small>{option.desc}</small> : null}
              </button>
            ))
          ) : (
            <p className="ab-muted ab-contact-sheet-empty">
              {emptyLabel || (needle ? '没有匹配的选项' : '暂无可选项')}
            </p>
          )}
          {hasMore ? (
            <button
              type="button"
              className="ab-btn ab-contact-sheet-more"
              onClick={() => setVisibleCount((count) => count + PAGE)}
            >
              加载更多（还剩 {filtered.length - visible.length}）
            </button>
          ) : null}
        </div>
      </dialog>
    </div>
  )
}
