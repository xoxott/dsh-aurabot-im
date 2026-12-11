import { accountSessionFile } from '../bilibili-session.ts'
import { writeSession } from '../../../../adapters/bilibili/src/session.ts'
import { type ConnectHooks, type Data, type ScanSessions } from './types.ts'

const record = (value: unknown): Data =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Data) : {}

export function bilibiliHooks(sessions: ScanSessions): ConnectHooks {
  return {
    adapterId: 'adapter-bilibili',
    scan: {
      path: '/panel/bilibili/scan',
      platform: 'bilibili',
      sessions,
      apply(input, credential) {
        if (!('appId' in credential)) return void Object.assign(input, credential)
        input.selfId = credential.appId
        return String(credential.clientSecret ?? '')
      },
    },
    rejectInput: (input) =>
      Object.hasOwn(input, 'cookie') || Object.hasOwn(input, 'selfId')
        ? '请通过扫码设置哔哩哔哩登录账号'
        : undefined,
    prepareNew({ input, base, rows, instance, revising, baseDisabled, scanned }) {
      if (!scanned) return '请使用哔哩哔哩手机端扫码接入账号'
      const uid = String(input.selfId)
      if (
        ((!revising || instance) && !baseDisabled && String(base.selfId) === uid) ||
        rows.some((row) => row.id !== instance && String(record(row.config).selfId) === uid)
      )
        return '这个 UID 已有机器人实例'
    },
    sessionFile: (instance, settings) =>
      settings.selfId ? accountSessionFile(instance, String(settings.selfId)) : '',
    writeSession,
  }
}
