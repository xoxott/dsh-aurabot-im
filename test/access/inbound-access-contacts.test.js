import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// 只做源码约束：CI 没有 DOM，用静态断言守住关键行为。
const source = readFileSync(
  new URL('../../client/tabs/access/InboundAccess.tsx', import.meta.url),
  'utf8',
)
const cache = readFileSync(
  new URL('../../client/tabs/access/contacts-cache.ts', import.meta.url),
  'utf8',
)

test('白名单 UI：分页读 /permissions/contacts，按 kind 只拉好友或群', () => {
  assert.match(source, /loadContactPage/, '选择机器人后应分页加载联系人')
  assert.match(source, /ContactKind|kind: wantsFriends/, '应按名单类型选 kind')
  assert.match(source, /hasMoreRemote|onLoadMore/, '下拉加载更多应继续请求下一页')
  assert.match(source, /onQueryChange|onContactQuery/, '搜索应走服务端 q')
  assert.match(cache, /kind/, '缓存层必须带 kind')
  assert.match(cache, /limit/, '必须带 limit')
  assert.doesNotMatch(cache, /loadContactsProgressive|整表再走/, '不要再后台整表补齐')
  assert.match(cache, /\/permissions\/contacts\?/, '应调用联系人接口')
})

test('白名单 UI：目标选择是可搜索下拉（不是原生 datalist）', () => {
  assert.doesNotMatch(source, /<datalist/, '不要用原生 datalist')
  assert.match(source, /customOption/, '下拉要支持直接输入 ID')
  assert.doesNotMatch(source, /已选：/, '选中态由 Select 自身展示，不要再叠一行「已选」')
  assert.match(source, /showIdentity/, '选中后应同时露出名字和微信号')
  assert.match(source, /通讯录里没有，按粘贴的 ID 添加/, '手动项文案要说清楚用途')
  assert.match(source, /titleOf\(rule\.id\)/, '规则行应优先显示名字而不是裸 ID')
  assert.match(source, /contactTitle|contact-label/, '展示优先级应走统一 contact-label')
})

test('白名单展示：备注 > 昵称 > 微信号 > wxid，不把 wxid 当主名', async () => {
  const { contactTitle, contactDetail } = await import(
    '../../client/tabs/access/contact-label.ts'
  )
  assert.equal(
    contactTitle('787192042', {
      name: 'wxid_280l76cylbox22',
      nick: '观山海未眠',
      alias: 'MiracleAwaits',
      wxid: 'wxid_280l76cylbox22',
    }),
    '观山海未眠',
  )
  assert.equal(
    contactDetail('787192042', {
      name: 'wxid_280l76cylbox22',
      nick: '观山海未眠',
      alias: 'MiracleAwaits',
      wxid: 'wxid_280l76cylbox22',
    }),
    'MiracleAwaits',
  )
  assert.equal(
    contactTitle('1', { remark: '南城', nick: '昵称', wxid: 'wxid_x' }),
    '南城',
  )
})

test('白名单 UI：机器人下拉改用可搜索的 Select', () => {
  assert.match(source, /<Select/, '应使用统一的下拉组件')
  assert.doesNotMatch(source, /<option value="">所有账号<\/option>/, '机器人下拉不再用原生 option')
  assert.match(source, /所有账号（不限机器人）/, '空选项要说明含义')
})

test('白名单 UI：自定义 Select 不能包在 label 里', () => {
  assert.doesNotMatch(
    source,
    /<label>\s*(?:\{[^}]+\}|机器人)/,
    '机器人/目标选择不要用 label 包裹 Select',
  )
  assert.match(source, /ab-access-add-panel|ab-access-toolbar/, '添加区用独立工具条/面板')
})

test('白名单名单：支持筛选与分页加载', () => {
  assert.match(source, /加载更多/, '名单应支持加载更多')
  assert.match(source, /setVisibleCount|visibleCount/, '名单应分页懒加载')
  assert.match(source, /筛选已添加条目|listQuery/, '应能筛选已添加条目')
})

test('可搜索下拉：空查询时限制大列表 DOM，避免几百好友卡顿', () => {
  const controls = readFileSync(new URL('../../client/core/ui/Controls.tsx', import.meta.url), 'utf8')
  assert.match(controls, /PAGE\s*=\s*40/, '下拉分页每次加载 40 项')
  assert.match(controls, /加载更多/, '应提供加载更多而不是只能靠搜索')
  assert.match(controls, /setVisibleCount/, '应维护可见条数做懒加载')
})

test('白名单联系人：移动端底部抽屉选人，桌面端保留 Select', () => {
  assert.match(source, /ContactPicker/, '白名单目标应使用 ContactPicker')
  const picker = readFileSync(
    new URL('../../client/core/ui/ContactPicker.tsx', import.meta.url),
    'utf8',
  )
  assert.match(picker, /ab-contact-sheet/, '移动端应打开底部联系人抽屉')
  assert.match(picker, /完成/, '抽屉顶栏要能关闭并回到设置')
  assert.match(picker, /clearable/, '可选支持清空已选联系人')
  assert.match(picker, /清空选择/, '清空按钮要有明确无障碍标签')
  assert.match(picker, /e\.target === e\.currentTarget/, '点遮罩应关闭抽屉')
  assert.match(picker, /max-width:640px/, '仅按窄屏进入抽屉选人，避免桌面触摸误触发')
  assert.match(picker, /加载更多/, '抽屉应支持分页加载更多')
  assert.match(picker, /onScroll/, '滚动到底应继续懒加载')
  const css = readFileSync(
    new URL('../../client/core/ui/console-controls.css', import.meta.url),
    'utf8',
  )
  assert.match(css, /dialog\.ab-contact-sheet/, '抽屉样式应挂在 contact-sheet dialog 上')
  assert.match(css, /inset:\s*auto 0 0 0/, '抽屉应从底部升起，不能整页盖死')
  assert.match(css, /78dvh/, '抽屉高度应留出背后设置页上下文')
})
