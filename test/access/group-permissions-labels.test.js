import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const groupSource = readFileSync(
  new URL('../../client/tabs/access/GroupPermissions.tsx', import.meta.url),
  'utf8',
)
const peopleSource = readFileSync(
  new URL('../../client/tabs/access/PeoplePermissions.tsx', import.meta.url),
  'utf8',
)
const globalSource = readFileSync(
  new URL('../../client/tabs/global/Panel.tsx', import.meta.url),
  'utf8',
)
const directorySource = readFileSync(
  new URL('../../client/tabs/access/IdentityDirectory.tsx', import.meta.url),
  'utf8',
)

test('群聊权限：从 /permissions/contacts 拉群名并提供可搜索 Select 选群', () => {
  assert.match(groupSource, /useGroupCatalog/, '应有群目录缓存 hook')
  assert.match(groupSource, /\/permissions\/contacts/, '应调用联系人接口')
  assert.match(groupSource, /ariaLabel="选择或输入群"/, '添加群白名单应使用可搜索 Select')
  assert.match(groupSource, /titleOf\(groupId\)|titleOf\(id\)|titleOf\(gid\)/, '列表/芯片要用群名')
})

test('私聊权限：展示好友备注/微信号/wxid，并支持按账号字段搜索', () => {
  assert.match(peopleSource, /subOf\(/, '应汇总昵称与微信号副标题')
  assert.match(peopleSource, /titleOf\(/, '列表/详情应用可读名称而不是裸 ID')
  assert.match(peopleSource, /knownLabels|rememberLabel|\/permissions\/names/, '添加后应补全名字')
  assert.match(peopleSource, /f\?\.alias \|\| f\?\.wxid|known\?\.alias \|\| f\?\.alias/, '副标题应露出微信号或 wxid')
})

test('全局设置：OwnersField 解析主人名字，待办通知提供 noticeTarget 配置入口', () => {
  assert.match(globalSource, /\/permissions\/names/, 'OwnersField 应解析主人名字')
  assert.match(globalSource, /NoticeTargetField/, '待办通知应提供通知接收对象配置')
  assert.match(globalSource, /noticeTarget/, '应读写 draft.noticeTarget')
  assert.match(globalSource, /ab-notice-summary/, '通知目标应有当前摘要，避免只剩两个裸下拉')
  assert.match(globalSource, /用哪个机器人发/, '机器人选择要有明确步骤标签')
  assert.match(globalSource, /发给哪位好友/, '接收人选择要有明确步骤标签')
  assert.match(globalSource, /ContactPicker/, '接收人应走 ContactPicker（窄屏底部抽屉）')
  assert.match(globalSource, /clearable/, '已选接收人应可清空，不能只能换人')
  assert.match(globalSource, /looksLikeId/, '自定义接收人只接受像账号 ID 的粘贴，不能把搜索名当 ID')
  assert.match(
    globalSource,
    /通讯录里没有，按粘贴的 ID 作为接收人/,
    '仅在粘贴真实 ID 时才提示按 ID 添加',
  )
})

test('身份目录：搜索去抖且不清空列表导致闪烁，添加权限支持快捷选机器人', () => {
  assert.match(directorySource, /debouncedQuery/, '搜索应去抖')
  assert.match(directorySource, /快捷选机器人/, '添加权限应支持快捷选择机器人实例')
  assert.match(
    directorySource,
    /split\(' · '\)\[0\]/,
    '标题应剥掉聊天展示串里的「 · 微信号」，避免和副信息重复',
  )
})
