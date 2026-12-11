import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readClientFile, readClientSource } from '../helpers/client-source.js'

const src = readClientSource()
const about = readClientFile('tabs/about/Panel.tsx')

test('面板源码契约：「关于」在独立侧栏底部，全局设置固定，组件表与搜索索引都接上了', () => {
  assert.ok(src.includes("{ id: 'about', label: '关于' }"), '缺「关于」页签')
  assert.ok(src.includes("const footer = ['appearance', 'about']"), '底部入口固定为外观、关于')
  assert.ok(
    src.includes("const PINNED = ['global', 'archive', ...footer]"),
    '固定入口不能重复进入分组',
  )
  assert.match(src, /className="v2-foot-actions">\s*\{item\('appearance'\)\}\s*\{item\('about'\)\}/)
  assert.ok(
    src.includes(
      "const pinned = ['overview', 'global', 'archive', 'page:/sandbox', 'database', 'logs']",
    ),
  )
  assert.match(about, /<BrandMark\s+size=\{160\}\s+interactive\s*\/>/)

  assert.ok(src.includes('about: About'), '组件表缺 about → About 的接线')
  assert.ok(src.includes("about: '关于 关于我们 版本 许可 鸣谢 开源'"), '搜索索引缺「关于」关键词')
  assert.ok(src.includes('function About({ st, openLayoutTour })'), '缺 About 组件')
})

test('面板源码契约：「关于」页移除核心开发者和贡献者文字描述，只保留贡献者头像与鸣谢', () => {
  assert.ok(!about.includes('title="核心开发者"'), '不应保留「核心开发者」卡')
  assert.ok(!about.includes('写代码的'), '不应保留贡献者文字名单')
  assert.ok(!about.includes('报问题、提建议的'), '不应保留报问题文字名单')
  assert.ok(about.includes('title="贡献者"'), '应保留贡献者头像卡片')
  assert.ok(about.includes('title="鸣谢与许可"'), '应保留鸣谢与许可卡片')
  assert.ok(
    about.includes("const UPSTREAM = 'aureth-labs/dsh-aurabot-qq-v2'"),
    '派生项目要注明上游出处',
  )
  assert.ok(about.includes("repo + '/blob/main/LICENSE'"), '鸣谢与许可要链接本仓库的许可文件')
})

test('面板源码契约：贡献者头像墙走 contrib.rocks 自动更新', () => {
  assert.ok(
    /'https:\/\/contrib\.rocks\/image\?repo=' \+\s*REPO/.test(about),
    '贡献者头像墙地址没了，新人提交就不会自动出现',
  )
  assert.ok(src.includes('referrerPolicy="no-referrer"'), '头像墙要带 no-referrer')
  assert.ok(src.includes('loading="lazy"'), '头像墙要懒加载，别拖慢面板首屏')
})

test('面板源码契约：仓库地址指向本仓库，不带上游社区群和模块仓库', () => {
  assert.ok(about.includes("const REPO = 'xoxott/dsh-aurabot-im'"), '主仓库地址要指向本仓库')
  assert.ok(about.includes("const repo = 'https://github.com/' + REPO"))
  assert.ok(!about.includes('1130575035'), '不保留上游的 QQ 交流群')
  assert.ok(!about.includes('dsh-aurabot-qq-market-dev-plugins'), '不保留上游模块仓库入口')
  assert.ok(!about.includes('dsh-aurabot-qq-docs'), '不保留上游文档站链接')
})

test('面板源码契约：「关于」页是只读的，不走任何写接口', () => {
  assert.doesNotMatch(about, /\bpost\s*\(/)
  assert.doesNotMatch(about, /savePet\s*\(/)
})
