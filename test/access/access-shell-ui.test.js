import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const panel = readFileSync(new URL('../../client/tabs/access/Panel.tsx', import.meta.url), 'utf8')
const css = readFileSync(new URL('../../client/tabs/access/panel.css', import.meta.url), 'utf8')
const people = readFileSync(
  new URL('../../client/tabs/access/PeoplePermissions.tsx', import.meta.url),
  'utf8',
)
const groups = readFileSync(
  new URL('../../client/tabs/access/GroupPermissions.tsx', import.meta.url),
  'utf8',
)
const directory = readFileSync(
  new URL('../../client/tabs/access/IdentityDirectory.tsx', import.meta.url),
  'utf8',
)
const inbound = readFileSync(
  new URL('../../client/tabs/access/InboundAccess.tsx', import.meta.url),
  'utf8',
)

test('会话限制壳层：统一 access-shell 与横向可滑导航', () => {
  assert.match(panel, /ab-access-shell/, '壳层 class')
  assert.match(panel, /ab-access-page/, '内容区 class')
  assert.match(panel, /aria-label="会话限制分区"/, '顶栏可访问名称')
  assert.match(css, /scroll-snap-type:\s*x/, '顶栏横向滚动吸附')
  assert.match(css, /ab-access-master/, '主从布局')
  assert.match(css, /\.is-detail/, '移动端详情态')
})

test('私聊用户：主从 + 筛选分页 + 详情主开关', () => {
  assert.match(people, /ab-access-master/, '私聊用户主从壳')
  assert.match(people, /ab-access-hero/, '允许私聊主开关分区')
  assert.match(people, /已授权.*好友.*全部|value: 'allowed'/, '筛选分段')
  assert.match(people, /加载更多/, '列表分页')
  assert.match(people, /view === 'detail'/, '移动端详情态')
  assert.match(people, /ContactPicker/, '添加走 ContactPicker')
  assert.match(people, /clearPrivate|清除全部授权/, '应支持清除授权，不只添加')
  assert.match(people, /loadContactPage|peekContacts|contacts-cache/, '好友应走共享通讯录缓存')
  assert.doesNotMatch(people, /\/permissions\/friends\?/, '不要再单独打 friends 接口绕开缓存')
  assert.match(people, /accounts\[0\]\?\.value|默认选中第一台/, '应默认选中机器人以便补名')
  assert.match(people, /aurabot-private-user-labels|LABEL_STORE/, '名字应会话级缓存，避免刷新又变裸 ID')
})

test('群聊：主从 drill-down，白名单添加独立', () => {
  assert.match(groups, /ab-access-master/, '群聊主从壳')
  assert.match(groups, /is-detail/, '移动端详情')
  assert.match(groups, /添加并开放聊天|添加群/, '独立添加入口')
  assert.match(groups, /GroupOverrides/, '保留 GroupOverrides 导出兼容')
  assert.match(groups, /removeGroup|confirmAction/, '列表行可移除群白名单')
  assert.match(groups, /ab-access-row[\s\S]*移除/, '移除在左侧列表行')
  assert.doesNotMatch(
    groups,
    /GroupDetail[\s\S]*从群白名单移除|marginTop: 16[\s\S]*从群白名单移除/,
    '不要把移除放在右侧详情底部',
  )
})

test('平台权限：工具条分区 + 编辑弹层 + 分页文案', () => {
  assert.match(directory, /ab-identity-toolbar/, '工具条')
  assert.match(directory, /Modal|ab-modal/, '编辑应走全局 Modal')
  assert.doesNotMatch(directory, /ab-identity-sheet/, '不要再自建 identity-sheet')
  assert.match(directory, /ab-identity-form/, '表单应紧凑排布，不走通栏 Row')
  assert.match(directory, /footer=\{/, '保存/取消应在 Modal footer，不和字段混排')
  assert.match(directory, /ContactPicker/, '添加时可从通讯录选用户/群 ID')
  assert.match(directory, /用户 ID|idFieldLabel/, '字段应叫用户/群 ID，不叫平台 ID')
  assert.doesNotMatch(directory, /label="平台 ID"/, '不要再用「平台 ID」做选人标签')
  assert.match(directory, /loadContactPage|contacts-cache/, '通讯录应走共享缓存')
  assert.match(directory, /身份等级|用户=账号等级/, '文案应说明是等级而非功能授权')
  assert.match(directory, /群与频道/, '频道页应与私聊会话分开')
  assert.match(directory, /私聊会话/, '应有独立的私聊会话分类')
  assert.match(directory, /第 \$\{pageIndex\} 页|上一页/, '分页控件')
  assert.match(directory, /confirmAction|removeRow/, '列表行可直接移除')
  assert.match(directory, />\s*移除\s*</, '移除按钮在列表行')
  assert.doesNotMatch(directory, /移除记录/, '不要把移除藏在编辑弹窗里')
  assert.match(directory, /未取到昵称|名字未解析/, '缺昵称时应标明未解析，并优先露出微信号/wxid')
  assert.match(directory, /identity-levels|私聊门槛|通道的门槛/, '私聊应说明是门槛不是身份')
  assert.match(directory, /访客|成员|信任/, '等级应有可读名称')
})

test('白名单/黑名单：添加面板与名单分页', () => {
  assert.match(inbound, /ab-access-add-panel/, '添加面板')
  assert.match(inbound, /加载更多/, '名单加载更多')
  assert.match(inbound, /details className="ab-access-section"/, '说明可折叠')
})
