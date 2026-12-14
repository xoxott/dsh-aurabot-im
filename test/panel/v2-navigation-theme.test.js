import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  emptyOrder,
  mergedOrder,
  moveEntry,
  ordered,
  resetOrder,
  collapsedFor,
} from '../../client/core/nav-order.ts'
import { readAppearance, resolvedKey } from '../../client/tabs/system/theme-state.ts'
import { themes, tokens } from '../../src/core/config/themes.ts'
import { schemeIds } from '../../src/core/config/appearance-css.ts'

test('恢复顺序，保留手动排序，合并后来安装与已卸载的插件', () => {
  assert.deepEqual(mergedOrder(['b', 'a', 'c'], ['a', 'gone', 'b']), ['a', 'b', 'c'])
  const defaults = ['a', 'b', 'c'],
    base = emptyOrder()
  assert.equal(moveEntry(base, '插件', 'a', '服务', 'b', defaults), base)
  const next = moveEntry(base, '插件', 'c', '插件', 'a', defaults)
  assert.deepEqual(ordered(next, '插件', defaults), ['c', 'a', 'b'])
  assert.deepEqual(resetOrder(next, '插件'), base)
  assert.deepEqual(resetOrder({ ...next, groups: ['平台'] }), base)
})

test('窄屏抽屉始终展开，桌面只在用户手动收起时折叠且切页不自动收起', () => {
  for (const wide of [false, true])
    for (const manual of [null, false, true]) {
      assert.equal(collapsedFor(wide, true, manual), false)
      assert.equal(collapsedFor(wide, false, manual), manual === true)
    }
})

test('首次打开迁移旧外观，保留旧值，后续只读取新方案', () => {
  const map = new Map([['aurabot.appearance', '{"palette":"rose","mode":"dark"}']])
  const storage = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) }
  assert.deepEqual(readAppearance(storage), {
    scheme: 'default',
    mode: 'dark',
    accent: 'rose',
    reducedMotion: false,
  })
  map.set('aurabot.theme', 'nord')
  assert.equal(readAppearance(storage).scheme, 'nord')
  assert.ok(map.has('aurabot.appearance'))
})

function luminance(hex) {
  const [r, g, b] = hex
    .slice(1)
    .match(/../g)
    .map((x) => parseInt(x, 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrast(a, b) {
  const x = luminance(a),
    y = luminance(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}
test('13 套主题与默认明暗的色值完整，正文和状态文字对比度至少 4.5', () => {
  assert.equal(schemeIds.length, 13)
  assert.equal(resolvedKey({ scheme: 'mono', mode: 'system' }, true), 'mono-dark')
  assert.equal(resolvedKey({ scheme: 'mono', mode: 'light' }, true), 'mono-light')
  assert.equal(resolvedKey({ scheme: 'dsh', mode: 'system' }, true), 'dsh-dark')
  assert.equal(resolvedKey({ scheme: 'dsh', mode: 'light' }, true), 'dsh-light')
  for (const [id, theme] of Object.entries(themes)) {
    const colors = theme.colors.split(' '),
      keys = tokens.split(' ')
    assert.equal(colors.length, keys.length)
    const c = Object.fromEntries(keys.map((k, i) => [k, colors[i]]))
    for (const [key, bg] of [
      ['ink', 'surface'],
      ['sub', 'surface'],
      ['acc', 'surface'],
      ['ok', 'okBg'],
      ['warn', 'warnBg'],
      ['err', 'errBg'],
      ['off', 'offBg'],
      ['accInk', 'accFill'],
    ]) {
      assert.ok(
        contrast(c[key], c[bg]) >= 4.5,
        id + ' ' + key + ' / ' + bg + ' = ' + contrast(c[key], c[bg]),
      )
    }
  }
})

test('导航菜单拖拽禁用文本选中，且触屏二级菜单不依赖 hover 显隐触发二次点击', () => {
  const root = process.cwd()
  const redesignCss = readFileSync(resolve(root, 'client/core/ui/redesign.css'), 'utf8')
  const tideCss = readFileSync(resolve(root, 'client/core/ui/tide.css'), 'utf8')
  const dragTs = readFileSync(resolve(root, 'client/core/nav-drag.ts'), 'utf8')
  const navTsx = readFileSync(resolve(root, 'client/core/Navigation.tsx'), 'utf8')

  // 1) 菜单与拖拽态禁用文本选中，同时保留导航内输入框的文本选择
  assert.match(redesignCss, /\.v2-nav\{[^}]*user-select:\s*none/)
  assert.match(redesignCss, /\.v2-nav\{[^}]*-webkit-touch-callout:\s*none/)
  assert.match(redesignCss, /\.v2-nav input,\.v2-nav textarea\{[^}]*user-select:\s*text/)
  assert.match(redesignCss, /\.v2-nav-dragging,\.v2-nav-dragging \*\{[^}]*user-select:\s*none/)
  assert.match(redesignCss, /\.v2-nav\[data-dragging\] \.v2-nav-scroll\{[^}]*touch-action:\s*none/)
  assert.match(dragTs, /v2-nav-dragging/)
  assert.match(dragTs, /selectstart/)
  assert.match(dragTs, /removeAllRanges/)
  assert.match(navTsx, /data-dragging=\{sorting\.drag \? 'true' : undefined\}/)

  // 2) :hover 显隐归档/拖拽手柄必须限定在 (hover:hover) and (pointer:fine) 下，防止移动端二级菜单首击被吞
  assert.doesNotMatch(
    redesignCss,
    /(?:^|\n)\.v2-item:hover>\.v2-archive-grip/,
    '不可在顶层无条件使用 .v2-item:hover>.v2-archive-grip，否则移动端 WebKit 需点击两次',
  )
  assert.doesNotMatch(
    redesignCss,
    /(?:^|\n)\.v2-item:hover>\.v2-grip/,
    '不可在顶层无条件使用 .v2-item:hover>.v2-grip',
  )
  assert.match(
    redesignCss,
    /@media\(hover:hover\) and \(pointer:fine\)\{[^\n]*\.v2-item:hover>\.v2-archive-grip/,
  )
  assert.match(
    redesignCss,
    /@media\(hover:none\),\(pointer:coarse\)\{[^\n]*\.v2-grip,\.v2-archive-grip\{display:none\}/,
  )

  // 3) 移动端「整理」编辑模式：独立 36px 拖拽手柄与归档按钮分离，touchmove 防滚动且浏览态不抢触屏手势
  assert.match(navTsx, /className="v2-sort-toggle"/)
  assert.match(navTsx, /className="v2-organize-bar"/)
  assert.match(navTsx, /className="v2-drag-handle"/)
  assert.match(navTsx, /className="v2-archive-action"/)
  assert.match(navTsx, /touchHandleOnly:\s*touchUi/)
  assert.match(dragTs, /addEventListener\('touchmove',\s*preventTouchScroll,\s*\{\s*passive:\s*false\s*\}/)
  assert.match(dragTs, /closest\('\.v2-grip,\s*\.v2-drag-handle'\)/)
  assert.match(redesignCss, /\.v2-archive-action,\.v2-drag-handle\{[^}]*width:\s*36px;height:\s*36px/)
  assert.match(redesignCss, /\.v2-drag-handle\{[^}]*touch-action:\s*none/)
  assert.match(tideCss, /\.v2-sort-toggle\+\.v2-sidebar-toggle\{margin-left:0\}/)

  // 4) 移动端抽屉菜单点击外部遮罩区域自动关闭，且从菜单内拖出不误关
  assert.match(navTsx, /className="v2-drawer"[\s\S]*?onPointerDown=[\s\S]*?onClick=[\s\S]*?drawer\.current\?\.close\(\)/)
})
