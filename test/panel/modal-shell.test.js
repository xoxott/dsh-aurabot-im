import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const modalTsx = readFileSync(
  new URL('../../client/core/ui/Modal.tsx', import.meta.url),
  'utf8',
)
const modalCss = readFileSync(
  new URL('../../client/core/ui/modal.css', import.meta.url),
  'utf8',
)
const ui = readFileSync(new URL('../../client/core/ui/ui.ts', import.meta.url), 'utf8')
const base = readFileSync(
  new URL('../../client/core/ui/base-styles.ts', import.meta.url),
  'utf8',
)

test('全局 Modal：头/内容/底栏分区，并挂到 ui 与全局样式', () => {
  assert.match(modalTsx, /export function Modal/, '导出 Modal')
  assert.match(modalTsx, /ab-modal-head/, '标题栏')
  assert.match(modalTsx, /ab-modal-body/, '内容区')
  assert.match(modalTsx, /ab-modal-foot|footer/, '底栏')
  assert.match(modalCss, /\.ab-modal-head/, '矮标题栏样式')
  assert.match(modalCss, /min-height:\s*40px/, '标题栏不应过高')
  assert.match(modalCss, /\.ab-modal-foot/, '底栏样式')
  assert.match(ui, /Modal\.tsx/, '从 ui 聚合导出')
  assert.match(base, /modal\.css/, '样式打进全局 CSS')
})
