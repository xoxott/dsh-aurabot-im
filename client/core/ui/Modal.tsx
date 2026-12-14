import type { ReactNode } from 'react'
import React, { useEffect, useRef } from './react.ts'
import { Btn, cx } from './Controls.tsx'

export type ModalSize = 'sm' | 'md' | 'lg'

export interface ModalProps {
  open: boolean
  title: ReactNode
  onClose: () => void
  children?: ReactNode
  /** 底栏操作区；与内容分离，始终贴在弹层底部 */
  footer?: ReactNode
  size?: ModalSize
  className?: string
  /** 关闭按钮文案；传空字符串则不渲染关闭按钮 */
  closeLabel?: string
}

/**
 * 全局弹层壳：矮标题栏 + 可滚动内容 + 可选底栏。
 * 用原生 &lt;dialog&gt;，窄屏自动铺满。业务页只填 title / body / footer。
 */
export function Modal({
  open,
  title,
  onClose,
  children,
  footer,
  size = 'md',
  className = '',
  closeLabel = '关闭',
}: ModalProps) {
  const node = useRef(null)
  useEffect(() => {
    const dialog = node.current as HTMLDialogElement | null
    if (!open || !dialog) return
    if (!dialog.open) dialog.showModal()
    return () => {
      if (dialog.open) dialog.close()
    }
  }, [open])
  if (!open) return null
  return (
    <dialog
      ref={node}
      className={cx('ab-modal', className)}
      data-size={size}
      aria-label={typeof title === 'string' ? title : undefined}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
    >
      <header className="ab-modal-head">
        <h2 className="ab-modal-title">{title}</h2>
        {closeLabel ? (
          <Btn small kind="ghost" onClick={onClose}>
            {closeLabel}
          </Btn>
        ) : null}
      </header>
      <div className="ab-modal-body">{children}</div>
      {footer != null ? <footer className="ab-modal-foot">{footer}</footer> : null}
    </dialog>
  )
}
