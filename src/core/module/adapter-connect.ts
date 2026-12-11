/**
 * 适配器在「添加机器人 / 连接设置」里需要的交互，由适配器自己声明。
 * 面板只认这些能力，不按适配器 id 或平台名写分支。
 */
export interface AdapterConnect {
  /** 面板里展示的协议名，例如「OneBot v11」；不填就用模块名 */
  label?: string
  /** 扫码登录：面板对该路由发 start / status / cancel，扫码成功后由服务端创建实例 */
  scan?: {
    path: string
    /** 二维码上方显示的平台名，例如「手机 QQ」 */
    provider: string
    /** 允许改为手动填写凭据 */
    manual?: boolean
  }
  /** 登录账号由适配器在服务端核对，面板不再比对填写的账号 */
  verifiesAccount?: boolean
  /** 账号字段：「沿用已有网关再加一个账号」时只清空它，其余连接参数照抄 */
  account?: string
  /** 先向服务端读取已登录账号，再让用户选择其中一个 */
  accountPicker?: {
    path: string
    /** 选中后写入的字段：[平台字段, 账号字段] */
    fields: [string, string]
    /** 读取前必须填好的字段 */
    needs?: string[]
    /** 向导选的平台 → 服务端可能报告的平台名 */
    platformAliases?: Record<string, string[]>
  }
  /**
   * 同一个协议能接的聊天网络（如 OneBot 接 QQ / 微信）。
   * 向导按网络列出入口，选中后把 field 设为 value、再填入 preset；列表也用它认出实例属于哪个网络。
   */
  networks?: {
    field: string
    options: AdapterNetwork[]
  }
}

export interface AdapterNetwork {
  value: string
  label: string
  hint?: string
  preset?: Record<string, string | number | boolean>
}

const str = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
const route = (value: unknown) => {
  const path = str(value)
  return /^\/[\w\-/.]+$/.test(path) && !path.includes('..') ? path : ''
}
const strings = (value: unknown) => (Array.isArray(value) ? value.map(str).filter(Boolean) : [])

/** 清洗清单 / 插件导出里的声明；无效的项直接丢掉 */
export function adapterConnect(raw: unknown): AdapterConnect | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const input = raw as Record<string, any>
  const out: AdapterConnect = {}

  const label = str(input.label).slice(0, 40)
  if (label) out.label = label

  const scanPath = route(input.scan?.path)
  if (scanPath)
    out.scan = {
      path: scanPath,
      provider: str(input.scan.provider) || '手机',
      ...(input.scan.manual === true && { manual: true }),
    }

  if (input.verifiesAccount === true) out.verifiesAccount = true
  const account = str(input.account)
  if (/^[\w-]+$/.test(account)) out.account = account

  const picker = input.accountPicker
  const pickerPath = route(picker?.path)
  const fields = strings(picker?.fields)
  if (pickerPath && fields.length === 2) {
    const aliases: Record<string, string[]> = {}
    if (picker.platformAliases && typeof picker.platformAliases === 'object')
      for (const [key, list] of Object.entries(picker.platformAliases)) {
        const names = strings(list)
        if (str(key) && names.length) aliases[str(key)] = names
      }
    out.accountPicker = {
      path: pickerPath,
      fields: [fields[0], fields[1]],
      ...(strings(picker.needs).length && { needs: strings(picker.needs) }),
      ...(Object.keys(aliases).length && { platformAliases: aliases }),
    }
  }

  const networkField = str(input.networks?.field)
  const networks = Array.isArray(input.networks?.options)
    ? input.networks.options.map(network).filter(Boolean)
    : []
  if (networkField && networks.length) out.networks = { field: networkField, options: networks }

  return Object.keys(out).length ? out : undefined
}

function network(raw: unknown): AdapterNetwork | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const input = raw as Record<string, unknown>
  const value = str(input.value)
  const label = str(input.label).slice(0, 20)
  if (!value || !label) return undefined
  const preset: Record<string, string | number | boolean> = {}
  if (input.preset && typeof input.preset === 'object')
    for (const [key, v] of Object.entries(input.preset))
      if (str(key) && ['string', 'number', 'boolean'].includes(typeof v))
        preset[str(key)] = v as string | number | boolean
  const hint = str(input.hint).slice(0, 300)
  return {
    value,
    label,
    ...(hint && { hint }),
    ...(Object.keys(preset).length && { preset }),
  }
}
