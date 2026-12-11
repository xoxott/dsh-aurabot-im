import { type ConnectHooks, type Data, type ScanSessions } from './types.ts'

const record = (value: unknown): Data =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Data) : {}

export function qqOfficialHooks(sessions: ScanSessions): ConnectHooks {
  return {
    adapterId: 'adapter-qq-official',
    scan: { path: '/panel/qq-official/scan', platform: 'qq', sessions },
    accountField: 'appId',
    prepareNew({ input, base, rows, instance, revising, baseDisabled }) {
      const appId = String(input.appId || '').trim()
      if (!/^\d{1,40}$/.test(appId)) return '请填写数字格式的机器人 AppID'
      input.appId = appId
      if (
        revising &&
        instance &&
        String(record(rows.find((r) => r.id === instance)?.config).appId) !== appId
      )
        return '更换机器人 AppID 请另行添加账号'
      if (revising) return
      if (
        (!baseDisabled && String(base.appId) === appId) ||
        rows.some((r) => String(record(r.config).appId) === appId)
      )
        return '这个 AppID 已有机器人实例，请在机器人账号中管理'
      return { instance: appId }
    },
    disableBase: (base) => !base.appId,
  }
}
