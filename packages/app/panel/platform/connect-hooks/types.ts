import type { qqScanSessions } from '../../../../adapters/qq/qq-official/src/qr.ts'

export type Data = Record<string, unknown>
export type Failure = { ok: false; message: string }
export type ScanSessions = ReturnType<typeof qqScanSessions>

export const fail = (message: string): Failure => ({ ok: false, message })

/** 新建账号前交给适配器核对的上下文 */
export interface NewAccountContext {
  /** 将要写入的配置，可以就地改写 */
  input: Data
  /** 适配器的根配置（含 instances） */
  base: Data
  /** 已有的命名实例 */
  rows: Data[]
  /** 当前实例名，空串是根实例 */
  instance: string
  /** 正在修改向导里刚建的同一个账号 */
  revising: boolean
  baseDisabled: boolean
  /** 本次是否经过扫码 */
  scanned: boolean
}

/**
 * 适配器在控制台连接流程里的服务端行为。connect.ts 只遍历这些钩子，
 * 新增平台时加一个钩子文件并在 index.ts 里登记即可。
 */
export interface ConnectHooks {
  adapterId: string
  /** 扫码登录；path 要与插件导出的 connect.scan.path 一致 */
  scan?: {
    path: string
    platform: string
    sessions: ScanSessions
    /** 把扫码凭据写进配置；返回值是不进配置、单独落盘的会话密钥 */
    apply?: (input: Data, credential: Data) => string | void
  }
  /** 额外的面板路由（如读取服务端已登录账号）；saved 读取本适配器某个实例的已存配置 */
  routes?: Record<
    string,
    (
      body: Data,
      saved: (instance: unknown, fields: { key: string; type?: string }[]) => Data | null,
    ) => Promise<unknown> | unknown
  >
  /** 连接列表里当作账号号码展示的配置项 */
  accountField?: string
  /** 拒绝面板直接写入的配置项，返回错误信息 */
  rejectInput?: (input: Data) => string | void
  /** 新建账号前核对：返回字符串表示拒绝的原因，返回对象可指定实例名 */
  prepareNew?: (ctx: NewAccountContext) => string | { instance: string } | void
  /** 写入命名实例时是否同时停用根实例 */
  disableBase?: (base: Data) => boolean
  /** 会话密钥文件；没有账号时返回空串 */
  sessionFile?: (instance: string, settings: Data) => string
  writeSession?: (file: string, secret: string) => void
}
