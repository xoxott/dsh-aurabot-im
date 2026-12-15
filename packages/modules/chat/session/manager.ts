import { isPrivateRoom, scopeOfRoom, userOf } from '../../../../src/core/bot/room.ts'
import { openHarnessSession } from './reset-guard.ts'
import {
  archiveHarnessSession,
  recordHarnessSession,
  rememberSessions,
  sameLogin,
} from './ownership.ts'
import { isOwnerRoom } from '../../../../src/core/config/owners.ts'
import { listMembership } from '../../../../src/chat/inbound/filter/global-access.ts'
import {
  workspaceDirOf,
  toolWorkspaceDirOf,
  WORKSPACE_TITLE,
  TOOL_WORKSPACE_TITLE,
  sessionKey,
} from '../context/context.ts'
import { mkdirSync } from 'node:fs'
import { grantOwner } from '../../../../src/core/runtime/workspace-move.ts'
import { personaDataDir, selfName, personaScope } from '../../../../src/persona/personas.ts'
import { dataDir } from '../../../../src/core/store/index.ts'
import { presetFor, levelFor } from '../../../../src/chat/policy/rules/access.ts'
import { SESSION_BACKOFF } from '../../../../src/chat/session-backoff.ts'
import { createSessionModels } from './models.ts'
import {
  botSessionLabel,
  dirtyOwnerSessionTitle,
  displayLabelFromContact,
  ownerAccountForTitle,
  ownerSessionTitle,
  preferSessionPeerLabel,
  privateSessionTitleScore,
  sessionPeerLabel,
} from './title.ts'

import type { createSessionStore } from '../store/sessions.ts'

export function createSessionManager({
  dsh,
  resolveBot,
  scope,
  getConfig,
  log,
  store,
  groupNames,
  systemFailures,
  sessionToChat,
  checkTurn,
  assertActive,
  isDisposed,
  availableModels,
  hooks,
  mount,
  contactLabel,
  isFriend,
}) {
  const { pnow, map, saveMap, sessionPersona }: ReturnType<typeof createSessionStore> = store
  const sessionFailures = new Map()
  const sessionCreating = new Map()
  const SESSION_BACKOFF_MS = [1, 5, 15, 30, 60].map((minutes) => minutes * 60_000)

  const isToolSession = (chat) =>
    Boolean(chat && (chat.kind === 'system' || String(chat.chatId || '').startsWith('system:')))

  async function ensureWorkspace(kind: 'chat' | 'tool' = 'chat') {
    const reg = dsh.workspaceRegistry || dsh.get('workspaceRegistry')
    if (!reg) throw new Error('宿主没有 workspaceRegistry')
    const isTool = kind === 'tool'
    const dir = isTool ? toolWorkspaceDirOf(getConfig()) : workspaceDirOf(getConfig())
    const title = isTool ? TOOL_WORKSPACE_TITLE : WORKSPACE_TITLE
    mkdirSync(dir, { recursive: true })
    grantOwner(dir, log)
    const norm = (p) =>
      String(p || '')
        .replace(/[\\/]+$/, '')
        .toLowerCase()
    let ws = reg.list().find((w) => norm(w.path) === norm(dir))
    if (!ws) {
      ws = await reg.create(dir, title)
      log.info('建好了工作区「' + title + '」：' + dir)
    }
    return ws
  }

  function controller() {
    const c = dsh.get('sessionController')
    if (!c) throw new Error('宿主没有 sessionController（需要 DSH 桌面版 / Web 组合）')
    return c
  }

  function accountFor(chat) {
    const room = scopeOfRoom(chat.chatId) || scope
    const bot = resolveBot(room.botId, room.platform)
    return { ...room, selfId: String(bot?.selfId || '') }
  }

  function titleFor(chat) {
    const account = accountFor(chat)
    const { platform } = account
    const owner = getConfig().ownerName || '主人'

    const who =
      personaDataDir(getConfig(), pnow()) === dataDir() ? '' : `${selfName(getConfig())} · `
    if (chat.kind === 'system') {
      const t = String(chat.title || '后台')
      // 系统会话的标题自带平台前缀（历史上写死 QQ），这里统一剥掉，
      // 换成当前平台名，避免出现「onebot · QQ · 后台」这种叠加
      const bare = t.replace(/^(?:QQ|onebot) · /, '')
      return `${platform} · ${who}${bare}`
    }
    if (chat.kind === 'group')
      return `${platform} 群 · ${who}${groupNames.get(chat.groupId) || chat.groupId}`
    if (isOwnerRoom(getConfig(), chat.chatId)) {
      const bot = resolveBot(account.botId, account.platform)
      const uid = String(chat.userId || userOf(chat.chatId) || '')
      return ownerSessionTitle({
        platform,
        ownerName: owner,
        personaPrefix: who,
        botLabel: botSessionLabel(bot ? { ...bot, selfId: account.selfId || bot.selfId } : null),
        ownerAccount: ownerAccountForTitle(chat, uid),
      })
    }
    return `${platform} 私聊 · ${who}${sessionPeerLabel(chat)}`
  }

  function presetForChat(chat, level) {
    const cfg = getConfig()
    const wanted = chat.noTools ? '' : String(chat.presetId || '').trim()
    return wanted && cfg.ext?.autotelic?.presetIdOverride ? wanted : presetFor(level, cfg, chat)
  }

  const systemChatId = (name, taskKey = '') => {
    const suffix = String(taskKey || '')
      .trim()
      .replace(/[^\w:-]/g, '')
      .slice(0, 32)
    const task = suffix ? `system:${name}:${suffix}` : `system:${name}`
    return task + '#' + encodeURIComponent(scope.platform) + '/' + encodeURIComponent(scope.botId)
  }

  function sessionFailure(chatId) {
    const failure = sessionFailures.get(chatId)

    const expectedDir = String(chatId || '').startsWith('system:')
      ? toolWorkspaceDirOf(getConfig())
      : workspaceDirOf(getConfig())
    if (failure && failure.workspacePath !== expectedDir) {
      sessionFailures.delete(chatId)
      return null
    }
    return failure
  }

  function backoffError(chatId, failure, cause?) {
    return Object.assign(
      new Error(
        `${chatId}：会话冷却中，${Math.ceil(Math.max(0, failure.until - Date.now()) / 60_000)} 分钟后再试${failure.message ? `；${failure.message}` : ''}`,
        cause ? { cause } : undefined,
      ),
      {
        code: SESSION_BACKOFF,
        chatId,
        retryAt: failure.until,
      },
    )
  }

  function systemSessionCooldown(name, { key = '' }: { key?: string } = {}) {
    const chatId = systemChatId(name, key)
    const failure = [sessionFailure(chatId), systemFailures.get(chatId)].find(
      (item) => item && Date.now() < item.until,
    )
    return failure ? { ...failure, chatId, retryAt: failure.until } : null
  }

  function chatCooldown(chatId) {
    const id = String(chatId || '')
    if (!id) return null
    const failure = [sessionFailure(id), systemFailures.get(id)].find(
      (item) => item && Date.now() < item.until,
    )
    return failure ? { ...failure, chatId: id, retryAt: failure.until } : null
  }

  async function cleanOrphan(error, ws, c) {
    const match = String(error?.message || '').match(
      /session ["']([^"']+)["'] was created but could not attach to workspace ["']([^"']+)["']/i,
    )
    const details = error?.data || error?.details
    const sid =
      match?.[1] || (error?.code === 'session/workspace-attach-failed' ? details?.sessionId : '')
    const workspaceId = match?.[2] || details?.workspaceId
    const reg = dsh.workspaceRegistry || dsh.get('workspaceRegistry')
    const attached =
      sid &&
      (reg?.list?.() || []).some((workspace) =>
        (workspace.sessionIds || []).some((id) => sessionKey(id) === sessionKey(sid)),
      )
    if (
      !sid ||
      workspaceId !== ws.id ||
      attached ||
      Object.values(map().chats).some((entry) => sessionKey(entry.sessionId) === sessionKey(sid)) ||
      sessionToChat.has(sessionKey(sid))
    ) {
      log.debug?.('新会话挂载失败：无法确认孤儿会话身份，未清理')
      return
    }

    recordHarnessSession(sid)
    const cleanup =
      typeof c.delete === 'function' ? c.delete : typeof c.close === 'function' ? c.close : null
    if (!cleanup) {
      log.debug?.(`孤儿会话 ${sid} 无法清理：宿主 sessionController 没有删除或关闭接口`)
      return
    }
    try {
      const result = await cleanup.call(c, { sessionId: sid })
      if (result === false || result?.ok === false)
        throw new Error(result?.message || '宿主拒绝清理')
      log.debug?.(`已清理未挂上工作区的孤儿会话 ${sid}`)
    } catch (cleanupError) {
      log.debug?.(`孤儿会话 ${sid} 清理失败：${cleanupError.message}`)
    }
  }

  async function createSession(chat, level, turnToken) {
    const failure = sessionFailure(chat.chatId)
    if (failure && Date.now() < failure.until) throw backoffError(chat.chatId, failure)

    const key = pnow() + '|' + chat.chatId + ':' + (getConfig().debug ? 'debug' : 'live')
    if (sessionCreating.has(key)) return sessionCreating.get(key)
    const task = Promise.resolve().then(() => createSessionNow(chat, level, turnToken))
    sessionCreating.set(key, task)
    try {
      return await task
    } finally {
      if (sessionCreating.get(key) === task) sessionCreating.delete(key)
    }
  }

  async function createSessionNow(chat, level, turnToken) {
    const account = accountFor(chat)
    const wsKind: 'chat' | 'tool' = isToolSession(chat) ? 'tool' : 'chat'
    const ws = await ensureWorkspace(wsKind)
    const workspacePath =
      wsKind === 'tool' ? toolWorkspaceDirOf(getConfig()) : workspaceDirOf(getConfig())
    checkTurn(chat.chatId, turnToken)
    assertActive()
    const preset = presetForChat(chat, level)
    const debug = getConfig().debug

    const title = titleFor(chat) + (debug ? '（调试）' : '')
    const c = controller()
    let r
    try {
      r = await c.create({ workspaceId: ws.id, agentPreset: preset })
    } catch (error) {
      if (
        isDisposed() ||
        !(
          error?.code === 'session/workspace-attach-failed' ||
          /could not attach to workspace/i.test(String(error?.message || ''))
        )
      )
        throw error
      const previous = sessionFailure(chat.chatId)
      const count = (previous?.count || 0) + 1
      const tier = Math.min(count - 1, chat.kind === 'system' ? SESSION_BACKOFF_MS.length - 1 : 1)
      const delay = SESSION_BACKOFF_MS[tier]
      const message = `DSH 无法把新会话挂到工作区 ${workspacePath}，可在 DSH 里检查该工作区或删掉重建`
      const failure = {
        count,
        tier,
        until: Date.now() + delay,
        workspacePath,
        message,
        error: String(error?.message || error),
      }
      sessionFailures.set(chat.chatId, failure)
      if (!previous || tier > previous.tier)
        log.warn(
          `${chat.chatId}：${message}；${delay / 60_000} 分钟后再试${chat.kind === 'system' ? '' : '；消息已保留，下次消息到来时重试'}`,
        )
      try {
        await cleanOrphan(error, ws, c)
      } catch (cleanupError) {
        log.debug?.(`检查孤儿会话失败，未清理：${cleanupError.message}`)
      }
      assertActive()
      throw backoffError(chat.chatId, failure, error)
    }
    const sid = String(r.sessionId)
    recordHarnessSession(sid)
    assertActive()
    const created = map()
    created.bindings ??= {}
    created.bindings[sessionKey(sid)] = { ...account, sessionId: sid, chatId: chat.chatId }
    saveMap(created)
    try {
      await controller().rename({ sessionId: sid, title })
    } catch (error) {
      log.debug('改会话标题失败：', error.message)
    }

    checkTurn(chat.chatId, turnToken)
    assertActive()
    const m = map()
    if (!sameLogin(accountFor(chat), account)) throw new Error('机器人账号已切换，请重新发送')
    rememberSessions(m, chat.chatId, m.chats[chat.chatId])
    const previous = m.chats[chat.chatId]
    const prev = previous?.account && !sameLogin(previous.account, account) ? {} : previous || {}
    const mode = debug ? 'debug' : 'live'
    const sessions =
      prev.preset === preset && prev.level === level ? { ...(prev.sessions || {}) } : {}
    if (prev.sessionId && prev.preset === preset && prev.level === level) {
      const prevMode = prev.mode || 'live'
      if (!sessions[prevMode]) sessions[prevMode] = prev.sessionId
    }
    sessions[mode] = sid
    m.chats[chat.chatId] = {
      ...prev,
      account,
      sessionId: sid,
      mode,
      sessions,
      preset,
      level,
      createdAt: Date.now(),
      title,
    }
    saveMap(m)
    log.info(
      `为 ${chat.chatId} 新建了 DSH 会话 ${sid.slice(-8)}（${preset}${debug ? '，调试' : ''}）`,
    )
    return sid
  }

  async function resolveAgent(sid) {
    const live = dsh.agents.get(sid) || dsh.agents.get('session-' + sid)
    if (live) return live
    const r = await controller().resolveAgent(sid)
    if (r && r.agent) return r.agent
    const e = r && r.error
    throw Object.assign(new Error(e?.message || '恢复会话失败'), { code: e?.code })
  }

  const agentFor = (chat, turnToken?, assertMemoryCurrent?) =>
    personaScope.run(pnow(), () =>
      openHarnessSession(dsh, () => agentForPersona(chat, turnToken, assertMemoryCurrent)),
    )

  async function agentForPersona(chat, turnToken?, assertMemoryCurrent?) {
    checkTurn(chat.chatId, turnToken)
    const failure = sessionFailure(chat.chatId)
    if (failure && Date.now() < failure.until) throw backoffError(chat.chatId, failure)
    const cfg = getConfig()

    const level =
      chat.kind === 'system'
        ? chat.level || (chat.noTools ? 'chat' : 'social')
        : levelFor(cfg, chat)

    const preset = presetForChat(chat, level)
    const entry = map().chats[chat.chatId]

    const mode = cfg.debug ? 'debug' : 'live'
    const account = accountFor(chat)
    const sameLevel = Boolean(
      entry &&
        (!entry.account || sameLogin(entry.account, account)) &&
        entry.preset === preset &&
        entry.level === level,
    )
    const prevMode = (entry && entry.mode) || 'live'
    const remembered = sameLevel
      ? (entry.sessions && entry.sessions[mode]) || (prevMode === mode ? entry.sessionId : '')
      : ''
    let sid = remembered || ''
    let agent = null
    let created = false
    if (sid) {
      try {
        agent = await resolveAgent(sid)
      } catch (error) {
        assertActive()
        log.warn(`会话 ${sid.slice(-8)} 恢复不了（${error.message}），换一个新的`)
        sid = ''
      }
      assertActive()
      const reg = dsh.workspaceRegistry || dsh.get('workspaceRegistry')
      if (sid && reg && (reg.archivedSessionIds || []).includes(sid)) {
        let restored = false
        try {
          if (reg.unarchiveSession) {
            await reg.unarchiveSession(sid)
            restored = true
          }
        } catch (error) {
          log.debug(`会话 ${sid.slice(-8)} 解归档失败：${error.message}`)
        }
        if (restored) {
          log.info(`会话 ${sid.slice(-8)} 被归档了，已解归档，继续用这间`)
        } else {
          log.info(`会话 ${sid.slice(-8)} 被归档了，换一个新的`)
          sid = ''
          agent = null
        }
      }
    }
    if (!sid) {
      sid = await createSession(chat, level, turnToken)
      assertActive()
      agent = await resolveAgent(sid)
      created = true
    }
    assertMemoryCurrent?.()

    if (sid) {
      if (!sameLogin(accountFor(chat), account)) throw new Error('机器人账号已切换，请重新发送')
      const mm = map()
      const rec = mm.chats[chat.chatId] || {}
      const nextTitle = titleFor(chat)
      const prevTitle = String(rec.title || '')
      const debugSuffix = cfg.debug ? '（调试）' : ''
      // 名称/可搜微信号后来才补齐，或清掉「名 · wxid_」脏后缀时，刷新侧栏标题
      const uid = String(chat.userId || '')
      const prevBare = prevTitle.replace(/（调试）$/, '')
      const ownerRoom = isOwnerRoom(cfg, chat.chatId)
      const shouldRefreshTitle =
        Boolean(nextTitle) &&
        (!prevTitle ||
          (chat.kind === 'private' &&
            prevBare !== nextTitle &&
            (ownerRoom
              ? dirtyOwnerSessionTitle(prevTitle) ||
                privateSessionTitleScore(nextTitle, uid) >= privateSessionTitleScore(prevTitle, uid)
              : privateSessionTitleScore(nextTitle, uid) > privateSessionTitleScore(prevTitle, uid))))
      const title = shouldRefreshTitle
        ? nextTitle + debugSuffix
        : prevTitle || nextTitle + debugSuffix
      if (shouldRefreshTitle && prevTitle && title !== prevTitle) {
        try {
          await controller().rename({ sessionId: sid, title })
        } catch (error) {
          log.debug('刷新会话标题失败：', error.message)
        }
      }
      mm.chats[chat.chatId] = {
        ...rec,
        account,
        sessionId: sid,
        mode,
        sessions: { ...(rec.sessions || {}), [mode]: sid },
        preset,
        level,
        title,
      }
      rememberSessions(mm, chat.chatId, mm.chats[chat.chatId])
      saveMap(mm)
    }
    assertActive()

    const target = await resolveTarget(chat)
    assertActive()
    assertMemoryCurrent?.()
    const want = keyOf(target)
    const m = map()
    if (want && m.chats[chat.chatId]) {
      applyModel(agent, target)
      if (m.chats[chat.chatId].model !== want) {
        m.chats[chat.chatId].model = want
        saveMap(m)
        log.info(`${chat.chatId} 的模型切到 ${want}`)
      }
    }
    store.sessionAccounts.set(sessionKey(sid), account.selfId)
    sessionToChat.set(sessionKey(sid), chat.chatId)
    sessionPersona.set(sessionKey(sid), pnow())
    mount(agent, chat, level)
    sessionFailures.delete(chat.chatId)
    // created=false：沿用 DSH 落盘 transcript，禁止再灌微信历史（否则白烧 token 且和微信对不上账）
    return { agent, sessionId: sid, level, created }
  }

  const { targetModel, resolveTarget, keyOf, applyModel } = createSessionModels({
    dsh,
    resolveBot,
    getConfig,
    availableModels,
    hooks,
    controller,
    log,
  })
  const health = () =>
    [...sessionFailures.keys()]
      .map((chatId) => ({ chatId, ...sessionFailure(chatId) }))
      .filter((row) => row.message)
  const isCreating = (chatId) =>
    ['live', 'debug'].some((mode) => sessionCreating.has(pnow() + '|' + chatId + ':' + mode))

  /**
   * 扫 sessions.json 里已落盘的脏私聊标题：剥 wxid_、尽量用通讯录可搜微信号补齐；
   * 主人私聊补上机器人账号，避免侧栏两段都叫「主人私聊」。
   * live / debug 两条会话分别带或不带「（调试）」，避免侧栏看起来像重复数据。
   */
  async function scrubStoredPrivateTitles() {
    if (isDisposed?.()) return { updated: 0 }
    const cfg = getConfig()
    const mm = map()
    const chats = mm.chats || {}
    let updated = 0
    for (const [chatId, rec] of Object.entries(chats) as [string, any][]) {
      if (!isPrivateRoom(chatId)) continue
      const uid = userOf(chatId)
      const prevTitle = String(rec?.title || '')
      if (!prevTitle) continue
      const ownerRoom = isOwnerRoom(cfg, chatId)
      const prevScore = privateSessionTitleScore(prevTitle, uid)

      let lookedUp = ''
      let botLookedUp = ''
      if (typeof contactLabel === 'function') {
        try {
          lookedUp = String((await contactLabel(uid)) || '').trim()
        } catch (error) {
          log.debug('清理标题时补查微信号失败：', error instanceof Error ? error.message : error)
        }
      }
      if (isDisposed?.()) return { updated }

      const scope = scopeOfRoom(chatId)
      const platform = scope?.platform || String(prevTitle).split(/\s+/)[0] || 'onebot'
      const who = personaDataDir(cfg, pnow()) === dataDir() ? '' : `${selfName(cfg)} · `
      let nextBare = ''
      if (ownerRoom) {
        const bot = scope ? resolveBot(scope.botId, scope.platform) : null
        const selfId = String(bot?.selfId || '')
        if (selfId && typeof contactLabel === 'function') {
          try {
            botLookedUp = String((await contactLabel(selfId)) || '').trim()
          } catch (error) {
            log.debug(
              '清理标题时补查机器人资料失败：',
              error instanceof Error ? error.message : error,
            )
          }
        }
        if (isDisposed?.()) return { updated }
        if (!dirtyOwnerSessionTitle(prevTitle) && !lookedUp && !botLookedUp) continue
        const botLabel =
          botSessionLabel(bot ? { ...bot, selfId } : null) ||
          displayLabelFromContact(botLookedUp, selfId)
        nextBare = ownerSessionTitle({
          platform,
          ownerName: cfg.ownerName || '主人',
          personaPrefix: who,
          botLabel,
          ownerAccount: ownerAccountForTitle({ nickname: lookedUp, userId: uid }, uid),
        })
        if (nextBare === prevTitle.replace(/（调试）$/, '')) continue
      } else {
        const peer =
          prevScore >= 3
            ? preferSessionPeerLabel(prevTitle, uid, '')
            : preferSessionPeerLabel(prevTitle, uid, lookedUp)
        nextBare = `${platform} 私聊 · ${who}${peer}`
        if (prevScore < 3 && privateSessionTitleScore(nextBare, uid) < prevScore) continue
      }

      const liveSid = String(rec.sessions?.live || '').trim()
      const debugSid = String(rec.sessions?.debug || '').trim()
      const activeSid = String(rec.sessionId || '').trim()
      const sids = [...new Set([activeSid, liveSid, debugSid].filter(Boolean))]
      if (!sids.length) continue

      for (const sid of sids) {
        const isDebug =
          (debugSid && sid === debugSid) ||
          (!debugSid && sid === activeSid && (rec.mode || 'live') === 'debug')
        const nextTitle = nextBare + (isDebug ? '（调试）' : '')
        try {
          await controller().rename({ sessionId: sid, title: nextTitle })
        } catch (error) {
          log.debug('清理会话标题失败：', error instanceof Error ? error.message : error)
        }
      }
      const mapTitle =
        nextBare +
        ((rec.mode || 'live') === 'debug' || (activeSid && activeSid === debugSid)
          ? '（调试）'
          : '')
      if (mapTitle === prevTitle) continue
      chats[chatId] = { ...rec, title: mapTitle }
      updated++
    }
    if (updated) {
      mm.chats = chats
      saveMap(mm)
      log.info(`已清理 ${updated} 条脏私聊会话标题`)
    }
    return { updated }
  }

  /**
   * 清掉「非好友且不在私聊白名单」的历史私聊会话（公众号/陌生人等），
   * 避免侧栏堆着不会再回的会话。主人私聊与白名单用户保留。
   */
  async function pruneNonFriendPrivateSessions() {
    if (isDisposed?.() || typeof isFriend !== 'function') return { removed: 0 }
    const cfg = getConfig()
    const mm = map()
    const chats = mm.chats || {}
    const reg = dsh.workspaceRegistry || dsh.get('workspaceRegistry')
    let removed = 0
    for (const [chatId, rec] of Object.entries(chats) as [string, any][]) {
      if (!isPrivateRoom(chatId) || isOwnerRoom(cfg, chatId)) continue
      const uid = userOf(chatId)
      if (!uid) continue
      if (isFriend(uid)) continue
      const scope = scopeOfRoom(chatId)
      const listed =
        scope &&
        listMembership(
          cfg.inboundAccess,
          { platform: scope.platform, id: scope.botId },
          { type: 'private', channelId: uid, userId: uid },
        ) === 'whitelisted'
      if (listed) continue

      const sids = [
        ...new Set(
          [rec.sessionId, rec.sessions?.live, rec.sessions?.debug]
            .map((id) => String(id || '').trim())
            .filter(Boolean),
        ),
      ]
      for (const sid of sids) {
        try {
          if (reg?.archiveSession) await archiveHarnessSession(reg, sid, true)
        } catch (error) {
          log.debug(
            `归档非好友会话失败 ${sid}：`,
            error instanceof Error ? error.message : error,
          )
        }
        if (mm.bindings) {
          delete mm.bindings[sessionKey(sid)]
          delete mm.bindings[sid]
        }
      }
      delete chats[chatId]
      removed++
    }
    if (removed) {
      mm.chats = chats
      saveMap(mm)
      log.info(`已清理 ${removed} 条非好友私聊会话`)
    }
    return { removed }
  }

  const dispose = () => {
    sessionFailures.clear()
    sessionCreating.clear()
  }
  return {
    agentFor,
    ensureWorkspace,
    chatCooldown,
    systemSessionCooldown,
    systemChatId,
    backoffError,
    applyModel,
    targetModel,
    scrubStoredPrivateTitles,
    pruneNonFriendPrivateSessions,
    health,
    isCreating,
    dispose,
  }
}
