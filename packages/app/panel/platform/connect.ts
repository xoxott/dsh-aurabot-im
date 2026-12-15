import { oneBotAccountId } from '../../../../src/core/config/state/onebot.ts'
import { pruneBotOverridesForAdapter } from '../../../../src/core/config/bot-overrides.ts'
import { type OwnerPairing } from '../../../../src/core/bot/owner-pairing.ts'
import { listPersonas } from '../../../../src/persona/personas.ts'
import { randomUUID } from 'node:crypto'
import { existsSync, rmSync } from 'node:fs'
import { connectHooks, type ConnectHooks, type ScanSessions } from './connect-hooks/index.ts'
import { redact } from '../../../../src/core/support/log/redact.ts'
import { sandboxAdapterId } from '../../../../src/core/bot/sandbox.ts'
import { isDeepStrictEqual } from 'node:util'
import type { createHttp } from '../../http.ts'
import type { AdapterRegistry } from '../../../../src/core/bot/adapter/registry.ts'
import type { createModules } from '../../../../src/core/module/kernel/create.ts'
import type { AurabotConfig } from '../../../../src/core/config/shape/defaults.ts'
import type { BotProfiles } from '../../../../src/core/store/bot-profiles.ts'
import { mergeFromPanel } from '../../../../src/core/config/panel.ts'
import {
  instanceSettings,
  publicPluginSettings,
} from '../../../../src/core/config/plugin-settings.ts'
import { INSTANCE_RE, instanceKey } from '../../../../src/core/module/loader.ts'
import {
  enrichOwnersLive,
  enrichOwnersSync,
} from '../../../../src/core/config/owner-display.ts'
import { normalizeContactUser } from '../system/contact-fields.ts'
import type { createIdentityDirectory } from '../../../../src/core/store/identity.ts'
type Data = Record<string, unknown>
interface Options {
  biliScans?: ScanSessions
  qqScans?: ScanSessions
  hooks?: ConnectHooks[]
  pairing?: OwnerPairing
  http: ReturnType<typeof createHttp>
  mods: ReturnType<typeof createModules>
  adapterRegistry: AdapterRegistry
  botProfiles?: BotProfiles
  directory?: ReturnType<typeof createIdentityDirectory>
  getConfig: () => AurabotConfig
  setConfig: (next: AurabotConfig) => unknown
  onReloadError: (error: Error) => void
}
function record(value: unknown): Data {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Data) : {}
}
const fail = (message: string) => ({ ok: false, message })
export function registerConnectionRoutes({
  pairing,
  http,
  mods,
  adapterRegistry,
  botProfiles,
  directory,
  getConfig,
  setConfig,
  onReloadError,
  qqScans,
  biliScans,
  hooks = connectHooks({ qqScans, biliScans }),
}: Options) {
  const hookOf = (id: unknown) => hooks.find((hook) => hook.adapterId === id)
  let catalogRevision = -1
  let catalog: ReturnType<typeof mods.adapterCatalog.list> = []
  function connections() {
    const rows = adapterRegistry.connections()
    void botProfiles?.sync(rows)
    for (const { instance, reason } of mods.failedAdapters()) {
      if (!rows.some((row) => row.instance === instance))
        rows.push({
          instance,
          platform: '',
          id: '',
          selfId: '',
          status: 'error',
          reason: redact(reason).slice(0, 400),
        })
    }
    const cfg = getConfig()
    const revision = mods.navigationRevision()
    if (catalogRevision !== revision) {
      catalog = mods.adapterCatalog.list()
      catalogRevision = revision
    }
    const appIds = new Map<string, string>()
    const configured = new Set<string>()
    const disabled = new Set<string>()
    for (const adapter of catalog) {
      const base = record(cfg.ext[adapter.id])
      const instances = Array.isArray(base.instances) ? base.instances.map(record) : []
      const enabled = cfg.modules[adapter.id]?.enabled
      if (
        !cfg.modules[adapter.id]?.baseDisabled &&
        (cfg.modules[adapter.id]?.instanceBotIds?.includes(adapter.id) ||
          adapter.fields.some((field) => Object.hasOwn(base, field.key)))
      )
        instances.unshift({ id: '', enabled, config: base })
      for (const item of instances) {
        const instance = item.id ? instanceKey(adapter.id, String(item.id)) : adapter.id
        configured.add(instance)
        if (enabled === false || item.enabled === false) disabled.add(instance)
        const settings = record(item.config)
        // 优先 hook 指定字段（QQ appId），否则用适配器 connect.account（OneBot selfId）
        const accountField = hookOf(adapter.id)?.accountField || adapter.connect?.account
        if (accountField && settings[accountField])
          appIds.set(instance, String(settings[accountField]))
        // 在线连接带来的 wxid 已在 row.appId；配置里的账号作离线时的展示兜底
        const platform = String(
          settings.platform || base.platform || adapter.platforms.find((p) => p !== '*') || '',
        )
        const existing = rows.find((row) => row.instance === instance)
        if (existing) {
          if (!existing.platform) existing.platform = platform
          continue
        }
        rows.push({
          instance,
          platform,
          id: instance,
          selfId: '',
          status: 'offline',
          reason: item.enabled === false || !enabled ? '已停用' : '等待连接',
        })
      }
    }
    return rows.map((row) => {
      const appId = appIds.get(row.instance)
      const cached = botProfiles?.get(row.instance)
      const selfId = row.selfId || cached?.selfId || ''
      const platform = row.platform || cached?.platform || ''
      const nickname = row.nickname || cached?.name || undefined
      const avatar = row.avatar || cached?.avatar || undefined
      const displayAppId = appId || row.appId
      return {
        ...row,
        platform,
        selfId,
        ...(nickname ? { nickname } : {}),
        ...(avatar ? { avatar } : {}),
        ...(displayAppId && {
          appId: displayAppId,
          nickname: nickname === selfId || nickname === displayAppId ? undefined : nickname,
        }),
        instanceScoped:
          cfg.modules[row.instance.split('@')[0]]?.instanceBotIds?.includes(row.instance) === true,
        adapterEnabled: !disabled.has(row.instance),
        configured: configured.has(row.instance) || row.status === 'online',
      }
    })
  }
  // 只读：写配置会触发适配器重载，机器人会短暂掉线
  http.route('/panel/connections', () => ({ ok: true, connections: connections() }))
  const scanRoutes = hooks.flatMap((hook) =>
    hook.scan
      ? [
          {
            path: hook.scan.path,
            adapterId: hook.adapterId,
            platform: hook.scan.platform,
            scans: hook.scan.sessions,
          },
        ]
      : [],
  )
  for (const { path, adapterId, platform, scans } of scanRoutes)
    http.route(path, async (req) => {
      if (req.method !== 'POST') return fail('请使用 POST')
      const { action, ticket, requestId } = await http.readBody(req)
      if (action === 'start')
        return {
          ok: true,
          ticket: scans.start(String(requestId || ''), (scanTicket) =>
            connectAccount({
              adapterId,
              platform,
              phase: 'connect',
              newAccount: true,
              revise: true,
              requestId,
              scanTicket,
            }),
          ),
        }
      if (typeof ticket !== 'string') return fail('缺少扫码会话')
      if (action === 'cancel') {
        scans.cancel(ticket)
        return { ok: true }
      }
      if (action === 'status') {
        const scan = scans.status(ticket)
        const connection =
          scan.instance && connections().find((row) => row.instance === scan.instance)
        return {
          ok: true,
          ...scan,
          connection: connection?.status,
          reason: connection?.reason,
          enabled: getConfig().enabled,
        }
      }
      return fail('无效的扫码操作')
    })
  http.route('/panel/adapters', async () => {
    const cfg = getConfig()
    const installed = mods.adapterCatalog.list()
    const forms = publicPluginSettings(cfg.ext, new Map(installed.map((d) => [d.id, d.fields])))
    const seeded = enrichOwnersSync(cfg.owners || [], directory)
    const owners = await enrichOwnersLive(
      seeded,
      { get: (id, platform) => adapterRegistry.get(id, platform) as any },
      (user) => normalizeContactUser(user as never),
    )
    return {
      ok: true,
      owners,
      adapters: installed.map(({ validate, normalize, ...d }) => ({
        ...d,
        enabled: cfg.modules[d.id]?.enabled === true,
        settings: forms[d.id] ?? {},
      })),
      connections: connections(),
    }
  })
  for (const hook of hooks)
    for (const [path, handle] of Object.entries(hook.routes || {}))
      http.route(path, async (req) => {
        if (req.method !== 'POST') return fail('请使用 POST')
        return handle(record(await http.readBody(req)), (instance, fields) => {
          const [id, suffix, extra] = String(instance).split('@')
          if (
            id !== hook.adapterId ||
            extra !== undefined ||
            (suffix !== undefined && !INSTANCE_RE.test(suffix))
          )
            return null
          return instanceSettings(getConfig().ext[id], fields, suffix)
        })
      })
  http.route('/panel/connect/remove', async (req) => {
    if (req.method !== 'POST') return fail('请使用 POST')
    const { instance } = record(await http.readBody(req))
    if (typeof instance !== 'string') return fail('机器人实例无效')
    const [id, suffix, extra] = instance.split('@')
    const adapter = mods.adapterCatalog.list().find((row) => row.id === id)
    if (!adapter || extra !== undefined || (suffix !== undefined && !INSTANCE_RE.test(suffix)))
      return fail('找不到适配器实例')
    const cfg = getConfig()
    const old = record(cfg.ext[id])
    const rows = Array.isArray(old.instances) ? old.instances.map(record) : []
    const listed = suffix
      ? rows.some((row) => row.id === suffix)
      : !cfg.modules[id]?.baseDisabled
    const tracked = cfg.modules[id]?.instanceBotIds?.includes(instance) === true
    const live = connections().some((row) => row.instance === instance)
    // 已彻底清掉时直接成功；配置已清但仍有连接/名单残留时继续走清理，避免删不掉
    if (!listed && !tracked && !live) return { ok: true }
    const remaining = suffix
      ? rows.filter((row) => row.id !== suffix)
      : rows.map((row) => ({
          ...row,
          config: instanceSettings(old, adapter.fields, String(row.id)),
        }))
    const settings = suffix ? { ...old, instances: remaining } : { instances: remaining }
    const baseDisabled = !suffix || Boolean(cfg.modules[id]?.baseDisabled)
    const modules = {
      ...cfg.modules,
      [id]: {
        ...cfg.modules[id],
        baseDisabled,
        instanceBotIds: cfg.modules[id]?.instanceBotIds?.filter((key) => key !== instance),
        enabled: cfg.modules[id]?.enabled === true && (!baseDisabled || remaining.length > 0),
      },
    }
    const priorBots = cfg.modules[id]?.legacyOneBotInstances
    if (priorBots) modules[id].legacyOneBotInstances = priorBots.filter((key) => key !== instance)
    const botIds = new Set([
      instance,
      oneBotAccountId(instance, priorBots),
      ...connections()
        .filter((row) => row.instance === instance)
        .map((row) => row.id),
    ])
    const platforms = new Set(
      connections()
        .filter((row) => row.instance === instance)
        .map((row) => row.platform),
    )
    const removedScope = (scope: { botId?: string; platform: string }) =>
      scope.botId &&
      botIds.has(scope.botId) &&
      (scope.botId === instance || platforms.has(scope.platform))
    const bots = { ...cfg.chatModels?.bots }
    const pendingBots = { ...cfg.chatModels?.pendingBots }
    delete pendingBots[instance]
    for (const key of Object.keys(bots)) {
      if (!key.startsWith('[')) continue
      try {
        const [platform, botId] = JSON.parse(key)
        if (removedScope({ platform, botId })) delete bots[key]
      } catch {}
    }
    const botOverrides = pruneBotOverridesForAdapter(cfg.botOverrides, {
      adapterInstance: instance,
      matchesScope: removedScope,
    })
    setConfig({
      ...cfg,
      modules,
      botOverrides,
      chatModels: { ...cfg.chatModels, bots, pendingBots },
      ext: { ...cfg.ext, [id]: settings },
      ...(cfg.persona && {
        persona: {
          ...cfg.persona,
          bindings: (cfg.persona.bindings || []).filter((row) => !removedScope(row)),
        },
      }),
      ...(cfg.inboundAccess && {
        inboundAccess: {
          ...cfg.inboundAccess,
          allBots: cfg.inboundAccess.allBots?.filter((row) => !removedScope(row)),
          privateUsers: cfg.inboundAccess.privateUsers.filter((row) => !removedScope(row)),
          groups: cfg.inboundAccess.groups.filter((row) => !removedScope(row)),
          blockedUsers: cfg.inboundAccess.blockedUsers.filter((row) => !removedScope(row)),
          blockedGroups: cfg.inboundAccess.blockedGroups?.filter((row) => !removedScope(row)),
        },
      }),
      owners: cfg.owners.filter((owner) => !removedScope(owner)),
    })
    mods.disposeBotScopes?.({ adapterInstance: instance, matchesScope: removedScope })
    void botProfiles?.remove(instance)
    const sessionFile = hookOf(id)?.sessionFile
    if (sessionFile) {
      const settings = suffix
        ? { ...old, ...record(rows.find((r) => String(r.id ?? r.name) === suffix)?.config) }
        : old
      const file = sessionFile(suffix || '', settings)
      if (file) rmSync(file, { force: true })
    }
    await mods.sync()
    return { ok: true }
  })
  // 自助绑定：机器人就是操作者本人的号（微信这种没法单独开号的平台）。
  // 扫码登录已经证明所有权，不需要再发一次配对码给"自己"。
  http.route('/panel/connect/self-owner', async (req) => {
    if (req.method !== 'POST') return fail('请使用 POST')
    const { instance, platform, botId } = record(await http.readBody(req))
    const bot = connections().find(
      (row) =>
        row.instance === instance &&
        row.platform === platform &&
        row.instance !== sandboxAdapterId &&
        row.id === botId &&
        row.status === 'online',
    )
    if (!bot) return fail('请等待机器人上线后再绑定主人')
    if (!pairing) return fail('当前宿主不支持绑定主人')
    if (!bot.selfId) return fail('还没拿到机器人自身账号，请稍后再试')
    try {
      if (!pairing.bindSelf(bot.platform, bot.id, bot.selfId))
        return fail('此机器人已有主人，或该账号不适用自助绑定')
      return { ok: true, platform: bot.platform, botId: bot.id, userId: bot.selfId }
    } catch (error) {
      return fail(error.message)
    }
  })

  http.route('/panel/connect/owner', async (req) => {
    if (req.method !== 'POST') return fail('请使用 POST')
    const { instance, platform, botId, ownerId, selfId } = record(await http.readBody(req))
    const bot = connections().find(
      (row) =>
        row.instance === instance &&
        row.platform === platform &&
        row.instance !== sandboxAdapterId &&
        row.id === botId &&
        row.status === 'online',
    )
    if (!bot) return fail('请等待机器人上线后再绑定主人')
    if (ownerId !== undefined) return fail('请通过私聊验证码绑定主人')
    if (selfId && bot.selfId !== selfId) return fail('登录账号已变化，请重新核对账号')
    if (!pairing || !bot.selfId) return fail('请等待机器人上线')
    try {
      return { ok: true, ...pairing.issue(bot.platform, bot.id, bot.selfId) }
    } catch (error) {
      return fail(error.message)
    }
  })
  http.route('/panel/connect', async (req) => {
    if (req.method !== 'POST') return fail('请使用 POST')
    return connectAccount(record(await http.readBody(req)))
  })
  async function connectAccount(body: Data) {
    const { adapterId, platform } = body
    if (body.instance !== undefined && typeof body.instance !== 'string') return fail('实例名无效')
    let instance = typeof body.instance === 'string' ? body.instance : ''
    const adapter = await mods.adapterCatalog.resolve(adapterId)
    if (!adapter) return fail('请选择已安装的平台适配器')
    if (
      typeof platform !== 'string' ||
      !/^[a-z][\w.-]{0,63}$/.test(platform) ||
      !adapter.platforms.includes(platform)
    )
      return fail('平台与适配器不匹配')
    const requestId = body.requestId
    if (
      requestId !== undefined &&
      (typeof requestId !== 'string' || !/^[a-f0-9]{32}$/i.test(requestId))
    )
      return fail('无效的接入请求')
    if (
      body.phase !== undefined &&
      (body.newAccount !== true ||
        !requestId ||
        !['connect', 'persona'].includes(String(body.phase)))
    )
      return fail('接入步骤无效')
    let setupModel: { provider: string; model: string } | undefined
    if (body.setupModel !== undefined) {
      const { provider, model } = record(body.setupModel)
      if (
        body.newAccount !== true ||
        typeof provider !== 'string' ||
        typeof model !== 'string' ||
        Boolean(provider) !== Boolean(model) ||
        [provider, model].some((v) => v.length > 512 || /[\p{Cc}]/u.test(v))
      )
        return fail('所选模型无效')
      setupModel = { provider, model }
    }
    if (body.newAccount === true) {
      if (adapter.id === sandboxAdapterId) return fail('请在聊天沙盒的插件设置中管理本地机器人')
      if (
        body.ownerIds !== undefined &&
        (!Array.isArray(body.ownerIds) || body.ownerIds.length > 0)
      )
        return fail('请在机器人上线后通过私聊绑定主人')
      if (
        body.phase !== 'connect' &&
        (typeof body.persona !== 'string' ||
          !listPersonas().some((card) => card.id === body.persona))
      )
        return fail('请选择可用的角色卡')
    }
    if (instance && (!adapter.reusable || !INSTANCE_RE.test(instance)))
      return fail('此适配器不支持该实例名')
    const cfg = getConfig()
    const id = adapter.id
    if (
      body.settings !== undefined &&
      (body.settings === null || typeof body.settings !== 'object' || Array.isArray(body.settings))
    )
      return fail('适配器配置应为对象')
    const input = { ...record(body.settings) }
    const hook = hookOf(id)
    let sessionSecret = ''
    const rejected = hook?.rejectInput?.(input)
    if (rejected) return fail(rejected)
    const keys = new Set(adapter.fields.map((f) => f.key))
    if (Object.keys(input).some((key) => !keys.has(key))) return fail('含有适配器未声明的配置项')
    if (keys.has('platform')) input.platform = platform
    const old = record(cfg.ext[id])
    const rows = Array.isArray(old.instances) ? old.instances.map(record) : []
    if (body.inherit !== undefined) {
      // 在已有网关上再加一个账号：面板拿不到令牌明文，留空的密钥字段从被沿用的实例取
      const [from, suffix, extra] = String(body.inherit).split('@')
      if (
        body.newAccount !== true ||
        typeof body.inherit !== 'string' ||
        from !== id ||
        extra !== undefined ||
        (suffix !== undefined && !rows.some((row) => row.id === suffix))
      )
        return fail('沿用的连接无效')
      const source = instanceSettings(old, adapter.fields, suffix)
      for (const f of adapter.fields)
        if (f.type === 'password' && !input[f.key] && source[f.key]) input[f.key] = source[f.key]
    }
    const baseTaken =
      !cfg.modules[id]?.baseDisabled &&
      (adapterRegistry.connections().some((r) => r.instance === id) ||
        adapter.fields.some((f) => Object.hasOwn(old, f.key)) ||
        cfg.modules[id]?.enabled === true)
    let revising = false
    if (body.newAccount === true && typeof requestId === 'string') {
      const prior = rows.find(
        (row) => row.creationId === requestId || row.id === 'bot-' + requestId,
      )
      const replay =
        cfg.modules[id]?.baseCreationId === requestId && !cfg.modules[id]?.baseDisabled
          ? id
          : prior
            ? instanceKey(id, String(prior.id))
            : ''
      if (body.phase === 'persona' && replay && body.instanceKey === replay) {
        const savedPlatform = record(prior?.config || old).platform
        if (savedPlatform && savedPlatform !== platform) return fail('接入平台已改变')
        const botId = oneBotAccountId(replay, cfg.modules[id]?.legacyOneBotInstances)
        const bindings = cfg.persona.bindings.filter(
          (b) => !(b.platform === platform && b.botId === botId && !b.type),
        )
        bindings.push({ platform, botId, persona: String(body.persona) })
        if (!isDeepStrictEqual(bindings, cfg.persona.bindings))
          setConfig({ ...cfg, persona: { ...cfg.persona, bindings } })
        return { ok: true, instance: replay, platform }
      }
      if (body.phase === 'persona') return fail('接入会话已改变，请返回连接参数重新确认')
      if (replay && !body.revise) return { ok: true, instance: replay, platform }
      if (replay) {
        if (
          body.revise &&
          cfg.owners.some(
            (owner) =>
              owner.platform === platform &&
              owner.botId === oneBotAccountId(replay, cfg.modules[id]?.legacyOneBotInstances),
          )
        ) {
          return fail('此实例已经绑定主人，请到机器人页面管理已绑定的账号')
        }
        revising = true
        instance = replay === id ? '' : String(prior.id)
      }
    }
    if (body.scanTicket !== undefined) {
      const route = scanRoutes.find(
        (route) => route.adapterId === id && route.platform === platform,
      )
      if (
        !route ||
        body.newAccount !== true ||
        typeof requestId !== 'string' ||
        typeof body.scanTicket !== 'string'
      )
        return fail('扫码会话与适配器不匹配')
      const credential = route.scans.credentials(body.scanTicket, requestId)
      if (!credential) return fail('扫码授权尚未完成或已过期，请返回重新扫码')
      const apply = hook?.scan?.apply
      if (apply) sessionSecret = apply(input, credential) || ''
      else Object.assign(input, credential)
    }
    if (body.newAccount === true && hook?.prepareNew) {
      const prepared = hook.prepareNew({
        input,
        base: old,
        rows,
        instance,
        revising,
        baseDisabled: Boolean(cfg.modules[id]?.baseDisabled),
        scanned: Boolean(body.scanTicket),
      })
      if (typeof prepared === 'string') return fail(prepared)
      if (prepared) instance = prepared.instance
    }
    if (body.newAccount === true && !revising && (baseTaken || rows.length > 0)) {
      if (!adapter.reusable) return fail('此适配器只支持一个账号')
      if (!instance) instance = 'bot-' + (requestId || randomUUID().slice(0, 8))
    }
    if (
      body.newAccount === true &&
      !revising &&
      instance &&
      rows.some((row) => row.id === instance)
    )
      return fail('实例名已被使用')
    const row = rows.find((r) => (r.id ?? r.name) === instance)
    const changes = {
      ...row,
      ...(requestId && body.newAccount === true && { creationId: requestId }),
      id: instance,
      enabled: true,
      config: { ...record(row?.config), ...input },
    }
    const settings = instance
      ? { instances: row ? rows.map((r) => (r === row ? changes : r)) : [...rows, changes] }
      : input
    const moduleSwitch = {
      enabled: true,
      ...(instance && hook?.disableBase?.(old) && { baseDisabled: true }),
      ...(!instance && {
        baseDisabled: false,
        ...(typeof requestId === 'string' && { baseCreationId: requestId }),
      }),
    }
    const patch = { modules: { [id]: moduleSwitch }, ext: { [id]: settings } }
    const next = mergeFromPanel(cfg, patch, new Map(mods.fields).set(id, adapter.fields))
    const result = adapter.validate(instanceSettings(next.ext[id], adapter.fields, instance))
    if (result && !result.ok) return fail(result.error || '适配器配置无效')
    try {
      next.ext[id] = adapter.normalize(old, next.ext[id])
    } catch (error) {
      return fail(error instanceof Error ? error.message : '适配器配置无效')
    }
    const key = instance ? instanceKey(id, instance) : id
    if (body.newAccount === true) {
      next.setupGuideDismissed = true
      if (setupModel) {
        if (setupModel.model) next.chatModels.pendingBots[key] = setupModel
        else delete next.chatModels.pendingBots[key]
      }
      next.modules[id].instanceBotIds = [
        ...new Set([...(cfg.modules[id]?.instanceBotIds || []), key]),
      ]
      const botId = oneBotAccountId(key, cfg.modules[id]?.legacyOneBotInstances)
      if (body.phase !== 'connect') {
        const bindings = (cfg.persona.bindings || []).filter(
          (b) => !(b.platform === platform && b.botId === botId && !b.type),
        )
        next.persona = {
          ...next.persona,
          bindings: [...bindings, { platform, botId, persona: String(body.persona) }],
        }
      }
    }
    const file = sessionSecret && hook?.sessionFile ? hook.sessionFile(instance || '', input) : ''
    const newFile = file && !existsSync(file)
    if (file) hook.writeSession?.(file, sessionSecret)
    try {
      if (!isDeepStrictEqual(cfg, next)) setConfig(next)
      else if (file || connections().some((row) => row.instance === key && row.status === 'error'))
        void mods.reload(key).catch(onReloadError)
    } catch (error) {
      if (newFile) rmSync(file, { force: true })
      throw error
    }
    if (file && revising) {
      const previous = hook.sessionFile(instance || '', instance ? record(row?.config) : old)
      if (previous && previous !== file) rmSync(previous, { force: true })
    }

    if (typeof body.scanTicket === 'string' && body.phase !== 'connect')
      scanRoutes.find((route) => route.adapterId === id)?.scans.cancel(body.scanTicket)
    const bot = connections().find(
      (b) => b.instance === key && (!b.platform || b.platform === platform),
    )
    return { ok: true, state: bot?.status || 'waiting', instance: key, platform }
  }
  return connections
}
