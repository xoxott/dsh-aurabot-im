import React from './react.ts'
import { useRef, useState, useEffect } from './react.ts'
import { post } from '../api/api.ts'
import { Btn, Row, Select } from './ui.ts'

interface Picker {
  path: string
  fields: [string, string]
  needs?: string[]
  platformAliases?: Record<string, string[]>
}

/**
 * 适配器声明了 connect.accountPicker 时显示：把当前填写的连接参数交给适配器的接口，
 * 列出服务端已登录的账号，选中后写回声明里的两个字段。
 */
export function AccountPicker({
  picker,
  settings,
  change,
  instance = '',
  platform = settings.platform,
}: {
  picker: Picker
  settings: Record<string, any>
  change: (patch: Record<string, string>) => void
  instance?: string
  platform?: string
}) {
  const [platformKey, idKey] = picker.fields
  const [list, setList] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const request = useRef(0)
  const needs = picker.needs || []
  const inputs = Object.fromEntries(
    Object.entries(settings).filter(([key]) => key !== platformKey && key !== idKey),
  )
  const inputKey = JSON.stringify([inputs, platform, instance])
  useEffect(() => {
    setList(null)
    setError('')
    setBusy(false)
    return () => {
      request.current++
    }
  }, [inputKey])
  const discover = async () => {
    const n = ++request.current
    setBusy(true)
    setError('')
    const result = await post(picker.path, { ...inputs, instance })
    if (n !== request.current) return
    setBusy(false)
    if (!result.ok) {
      setList(null)
      setError(result.message)
      return
    }
    const accepted = platform ? picker.platformAliases?.[platform] : undefined
    const bots = (result.logins || []).filter((bot) => !accepted || accepted.includes(bot.platform))
    setList(bots)
    if (!bots.length) setError('服务端没有返回这个平台的账号，请检查服务端登录状态。')
  }
  const key = (p, id) => JSON.stringify([p || '', id])
  const value = settings[idKey] ? key(settings[platformKey], settings[idKey]) : ''
  const options = (list || []).map((bot) => ({
    value: key(bot.platform, bot.selfId),
    label: [bot.name, bot.platform, bot.selfId, bot.online ? '在线' : '离线']
      .filter(Boolean)
      .join(' · '),
  }))
  if (value && !options.some((o) => o.value === value))
    options.unshift({
      value,
      label: [settings[platformKey], settings[idKey], '已保存'].filter(Boolean).join(' · '),
    })
  return (
    <Row label="服务端账号" hint="先填好连接参数，读取账号后选择要接入的那一个。">
      <div className="ab-account-picker">
        <Btn
          small
          disabled={busy || needs.some((k) => !String(settings[k] ?? '').trim())}
          onClick={discover}
        >
          {busy ? '正在读取…' : list ? '刷新账号' : '读取账号'}
        </Btn>
        {options.length > 0 && (
          <Select
            ariaLabel="服务端账号"
            value={value}
            options={options}
            placeholder="选择一个账号"
            onChange={(raw) => {
              const [loginPlatform, selfId] = JSON.parse(raw)
              change({ [platformKey]: loginPlatform, [idKey]: selfId })
            }}
          />
        )}
        {error && (
          <small role="alert" className="ab-note err">
            {error}
          </small>
        )}
      </div>
    </Row>
  )
}
