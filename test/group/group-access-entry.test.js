import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clientBundleText, injectExports } from '../helpers/client-bundle.js'
import { Script } from 'node:vm'
import { normalize } from '../../src/core/config/index.ts'
const source = clientBundleText()
const publicPanel = source.includes('function GroupPermissions(')
const entry = publicPanel ? 'GroupPermissions' : 'Access'
function fixture() {
  let loader,
    cursor = 0,
    slots = [],
    draft = normalize({
      owners: [{ platform: 'onebot', userId: '10000001' }],
      allow: { private: ['10000001', '20000002'], groups: ['30000003'] },
      group: { moduleOnlyGroups: ['30000003'] },
    })
  const visits = []
  const React = {
    Component: class {},
    createContext: (value) => ({ value }),
    useContext: (ctx) => ctx.value,
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
    useEffect() {},
    Fragment: 'fragment',
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useRef: (v) => ({ current: v }),
    useState: (init) => {
      const i = cursor++
      if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init
      return [slots[i], (v) => (slots[i] = typeof v === 'function' ? v(slots[i]) : v)]
    },
  }
  new Script(injectExports(source, `{ Entry: ${entry}, GroupOverrides }`)).runInNewContext({
    structuredClone,
    window: {
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
      __ModuleLoader__: { load: (v) => (loader = v) },
    },
  })
  const components = loader.factory(() => React)
  return {
    visits,
    get draft() {
      return draft
    },
    render(name = 'Entry') {
      cursor = 0
      return components[name]({
        draft,
        setDraft: (v) => (draft = JSON.parse(JSON.stringify(v))),
        st: { config: draft, modules: [], connections: [] },
        toast() {},
        reload() {},
        go: (tab) => visits.push(tab),
        setSection() {},
      })
    },
  }
}
const nodes = (root) => [
  root,
  ...(root?.children || [])
    .flat(Infinity)
    .filter((v) => v && typeof v === 'object')
    .flatMap(nodes),
]
const text = (n) =>
  typeof n === 'string' ? n : (n?.children || []).flat(Infinity).map(text).join('')
const find = (root, fn) => {
  const n = nodes(root).find(fn)
  assert.ok(n)
  return n
}
test('群设置主入口直接跳转；主从布局可浏览名单', () => {
  const p = fixture(),
    before = structuredClone(p.draft),
    tree = p.render()
  const card = find(tree, (n) => n.props.title === '群聊' || n.props.title === '群消息设置')
  const link = card.props.right
  assert.equal(text(link), '打开群聊设置')
  link.props.onClick()
  assert.deepEqual(p.visits, ['group'])
  assert.deepEqual(p.draft, before)
  assert.match(text(card), /添加群|搜索群/)
  assert.ok(
    nodes(tree).some((n) => n.props.className && String(n.props.className).includes('ab-access-master')),
    '群权限页使用主从布局',
  )
})
test('仅模块不显示旁听；不响应时开关紧跟模式，不改别的设置', () => {
  const p = fixture(),
    gid = '30000003',
    title = '群 ' + gid + ' 不响应时仍旁听'
  let tree = p.render('GroupOverrides')
  assert.ok(!nodes(tree).some((n) => n.props.title === title))
  find(tree, (n) => n.props.ariaLabel === '群 ' + gid + ' 响应模式').props.onChange('off')
  tree = p.render('GroupOverrides')
  const row = find(tree, (n) => n.props.label === '群响应模式')
  const [select, label] = row.children
  assert.equal(select.props.value, 'off')
  assert.equal(label.type, 'label')
  const before = structuredClone(p.draft)
  find(label, (n) => n.props.title === title).props.onChange(true)
  assert.deepEqual(p.draft, { ...before, memory: { ...before.memory, passiveGroups: [gid] } })
})
test('仅模块隐藏 AI 聊天设置；改回允许 AI 聊天后重新出现', () => {
  const p = fixture(),
    gid = '30000003'
  let tree = p.render('GroupOverrides')
  assert.match(text(tree), /AI 聊天设置已隐藏/)
  assert.ok(!nodes(tree).some((n) => n.props['aria-label'] === '群 ' + gid + ' 插话概率'))
  find(tree, (n) => n.props.ariaLabel === '群 ' + gid + ' 响应模式').props.onChange('chat')
  tree = p.render('GroupOverrides')
  assert.ok(find(tree, (n) => n.props['aria-label'] === '群 ' + gid + ' 插话概率'))
  assert.doesNotMatch(text(tree), /AI 聊天设置已隐藏/)
})
