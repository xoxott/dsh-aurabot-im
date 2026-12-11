import http from 'node:http'
import { createHash } from 'node:crypto'
import WebSocket from 'ws'

function wsAccept(key) {
  return createHash('sha1')
    .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64')
}

function encodeFrame(str) {
  const payload = Buffer.from(str, 'utf8')
  const len = payload.length
  let head
  if (len < 126) head = Buffer.from([0x81, len])
  else if (len < 65536) {
    head = Buffer.alloc(4)
    head[0] = 0x81
    head[1] = 126
    head.writeUInt16BE(len, 2)
  } else {
    head = Buffer.alloc(10)
    head[0] = 0x81
    head[1] = 127
    head.writeBigUInt64BE(BigInt(len), 2)
  }
  return Buffer.concat([head, payload])
}

function decodeFrames(buf) {
  const out = []
  let i = 0
  while (i + 2 <= buf.length) {
    const op = buf[i] & 0x0f
    let len = buf[i + 1] & 0x7f
    const masked = buf[i + 1] & 0x80
    let p = i + 2
    if (len === 126) {
      len = buf.readUInt16BE(p)
      p += 2
    } else if (len === 127) {
      len = Number(buf.readBigUInt64BE(p))
      p += 8
    }
    let mask
    if (masked) {
      mask = buf.subarray(p, p + 4)
      p += 4
    }
    if (p + len > buf.length) break
    const data = Buffer.from(buf.subarray(p, p + len))
    if (mask) for (let k = 0; k < data.length; k++) data[k] ^= mask[k % 4]
    out.push({ op, data })
    i = p + len
  }
  return { frames: out, rest: buf.subarray(i) }
}

export async function startMockOneBot({
  selfId = '20000002',
  token = 'mock-token-abcdef',
  loginDelayMs = 0,
} = {}) {
  const waitLogin = async (action) => {
    if (action === 'get_login_info' && loginDelayMs)
      await new Promise((r) => setTimeout(r, loginDelayMs))
  }
  const calls = []
  const sockets = new Set()
  const reverseSockets = new Set()
  const upgrades = []
  let msgSeq = 1000
  const faces = new Map()
  const qzone = new Map()
  const state = {
    failRecord: false,
    failEmojiText: false,
    failUploadPath: false,
    failQzoneImage: false,
    failLogin: 0,
    roles: {},
    favorites: [],
    selfProfile: { nickname: '大肥鱼', long_nick: '爱吃白米饭' },
    // 网关自报能力：戳一戳要在这里声明，适配器才会把它放进回复元素
    supportedActions: ['send_poke'],
  }

  function handle(action, params) {
    switch (action) {
      case 'get_supported_actions':
        return state.supportedActions
      case 'get_login_info':
        if (state.failLogin > 0) {
          state.failLogin--
          throw new Error('login not ready')
        }
        return { user_id: Number(selfId), nickname: state.selfProfile.nickname }
      case 'set_qq_profile':
        state.selfProfile.nickname = params.nickname
        return null
      case 'set_self_longnick':
        state.selfProfile.long_nick = params.longNick
        return null
      case 'upload_private_file':
      case 'upload_group_file':
        if (!params.file) throw new Error('file 不能空')

        if (state.failUploadPath && !String(params.file).startsWith('base64://'))
          throw new Error('file not found: ' + params.file)
        return { file_id: 'file-' + ++msgSeq, file_name: params.name || '' }
      case 'send_private_msg':
      case 'send_group_msg':
        if (
          state.failUploadPath &&
          params.message?.some(
            (segment) =>
              segment.type === 'file' && !String(segment.data.file).startsWith('base64://'),
          )
        )
          throw new Error('file not found')
        if (state.failRecord && params.message?.[0]?.type === 'record')
          throw new Error('record not supported')

        if (
          state.failEmojiText &&
          [].concat(params.message || []).some((s) => s.type === 'text' && s.data.text === '😁')
        )
          throw new Error('emoji message rejected')
        return { message_id: state.sendMessageId ?? ++msgSeq }
      case 'get_group_member_info':
        return {
          group_id: params.group_id,
          user_id: params.user_id,
          role: state.roles[String(params.group_id)] || 'owner',
        }
      case 'get_group_info':
        return { group_id: params.group_id, group_name: '测试群' }
      case 'get_msg': {
        if (state.failGetMsg) throw new Error('get_msg failed')

        const quoted = state.messages && state.messages[params.message_id]
        if (quoted) return quoted
        return { message_id: params.message_id, sender: { user_id: 1 } }
      }
      case 'get_friend_msg_history':
      case 'get_group_msg_history': {
        if (state.failHistory) throw new Error('history failed')
        const rows = state.history || []
        return {
          messages:
            action === 'get_group_msg_history'
              ? rows.filter(
                  (row) => !row.group_id || String(row.group_id) === String(params.group_id),
                )
              : rows.filter((row) => !row.group_id),
        }
      }
      case 'add_custom_face': {
        const id = 'emoji-' + (faces.size + 1)
        faces.set(id, '')
        return { emoji_id: id }
      }
      case 'fetch_custom_face':
        return state.favorites.slice(0, params.count || 48)
      case 'modify_custom_face':
        faces.set(params.emoji_id, params.desc)
        return null
      case 'delete_custom_face':
        faces.delete(params.emoji_id)
        return null
      case 'send_qzone_msg': {
        if (state.failQzoneImage && params.images && params.images.length)
          throw new Error('第 1 张图片上传失败: 上传图片失败:响应缺少必要字段')
        const tid = 'tid-' + (qzone.size + 1)
        qzone.set(tid, params)
        return { tid }
      }
      case 'delete_qzone_msg':
        qzone.delete(params.tid)
        return null
      case 'get_qzone_msg_list':
        return { total: (state.qzoneList || []).length, msglist: state.qzoneList || [] }
      case 'get_qzone_msg_detail':
        return (
          (state.qzoneDetail || {})[params.tid] || {
            tid: params.tid,
            content: '',
            comment_num: 0,
            comments: [],
          }
        )
      case 'get_qzone_feeds':
        return { feeds: state.feeds || [], has_more: false }
      case 'comment_qzone':
      case 'like_qzone':
        return null
      case 'get_forward_msg': {
        const nodes = (state.forwards || {})[params.id] || []
        return state.forwardShape === 'message' ? { message: nodes } : { messages: nodes }
      }
      case 'get_status':
        return state.status ?? { online: true, good: true }
      case 'send_poke':
        if (state.pokeError) throw Error(state.pokeError)
        return null
      case 'group_poke':
      case 'friend_poke':
        return null
      case 'get_stranger_info':
        return String(params.user_id) === String(selfId)
          ? { user_id: Number(selfId), ...state.selfProfile }
          : { user_id: params.user_id, nickname: '路人' + params.user_id }
      case 'fetch_ptt_text':
        return { text: '今天想吃白米饭' }
      case 'set_group_ban':
      case 'set_group_kick':
      case 'set_group_special_title':
      case '_send_group_notice':
        return null
      default:
        return null
    }
  }

  const server = http.createServer(async (req, res) => {
    let body = ''
    for await (const c of req) body += c
    if (req.headers.authorization !== `Bearer ${token}`) {
      res.statusCode = 401
      return res.end(JSON.stringify({ status: 'failed', retcode: 1403 }))
    }
    const action = req.url.replace(/^\/+/, '').split('?')[0]
    const params = JSON.parse(body || '{}')
    res.setHeader('content-type', 'application/json')
    const forced = (state.httpStatus || {})[action]
    if (forced) {
      calls.push({ action, params, t: Date.now() })
      res.statusCode = forced
      return res.end(JSON.stringify({ status: 'failed', retcode: 1400 + (forced % 100) }))
    }
    try {
      calls.push({ action, params, t: Date.now() })
      await waitLogin(action)
      const data = handle(action, params)
      res.end(JSON.stringify(reply(action, data)))
    } catch (error) {
      res.end(JSON.stringify({ status: 'failed', retcode: 100, message: error.message }))
    }
  })

  // status=async / retcode=1：网关已受理、异步执行
  const reply = (action, data) =>
    (state.asyncActions || []).includes(action)
      ? { status: 'async', retcode: 1, data: null }
      : { status: 'ok', retcode: 0, data }

  async function answer(m) {
    calls.push({ action: m.action, params: m.params || {}, t: Date.now() })
    await waitLogin(m.action)
    try {
      return { ...reply(m.action, handle(m.action, m.params || {})), echo: m.echo }
    } catch (error) {
      return { status: 'failed', retcode: 100, message: error.message, echo: m.echo }
    }
  }

  server.on('upgrade', (req, socket) => {
    const url = new URL(req.url, 'http://x')
    upgrades.push({
      authorization: req.headers.authorization,
      query: url.searchParams.get('access_token'),
      selfId: req.headers['x-self-id'],
    })
    if (state.hangUpgrade) {
      sockets.add(socket)
      socket.on('close', () => sockets.delete(socket))
      socket.on('error', () => sockets.delete(socket))
      return
    }
    if (url.searchParams.get('access_token') !== token) {
      socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n')
      return
    }
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${wsAccept(req.headers['sec-websocket-key'])}\r\n\r\n`,
    )
    sockets.add(socket)
    let pending = Buffer.alloc(0)
    socket.on('data', async (d) => {
      pending = Buffer.concat([pending, d])
      const { frames, rest } = decodeFrames(pending)
      pending = rest
      for (const f of frames) {
        if (f.op === 8) {
          socket.end()
          return
        }
        if (f.op !== 1) continue
        const m = JSON.parse(f.data.toString('utf8'))
        socket.write(encodeFrame(JSON.stringify(await answer(m))))
      }
    })
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => sockets.delete(socket))
  })

  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const port = server.address().port

  return {
    port,
    token,
    httpUrl: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}`,
    calls,
    state,
    faces,
    qzone,
    upgrades,
    connected: () => sockets.size + reverseSockets.size,
    push(event) {
      const e = {
        time: Math.floor(Date.now() / 1000),
        self_id: Number(selfId),
        post_type: 'message',
        ...event,
      }
      for (const s of sockets) s.write(encodeFrame(JSON.stringify(e)))
      for (const s of reverseSockets) s.send(JSON.stringify(e))
    },
    /**
     * 扮演网关去连 DSH 的反向 WebSocket。连上 resolve 这条连接，被拒绝 reject（带 HTTP 状态码）。
     */
    reverse(url, { auth = 'header', role = 'Universal', self = selfId, accessToken = token } = {}) {
      const headers = { 'X-Client-Role': role, 'X-Self-ID': String(self) }
      let target = url
      if (accessToken && auth === 'header') headers.Authorization = `Bearer ${accessToken}`
      if (accessToken && auth === 'query')
        target +=
          (url.includes('?') ? '&' : '?') + 'access_token=' + encodeURIComponent(accessToken)
      const ws = new WebSocket(target, { headers })
      return new Promise((resolve, reject) => {
        ws.on('unexpected-response', (_, res) => {
          ws.terminate()
          reject(Object.assign(new Error('rejected ' + res.statusCode), { status: res.statusCode }))
        })
        ws.on('error', reject)
        ws.on('open', () => {
          reverseSockets.add(ws)
          resolve(ws)
        })
        ws.on('close', () => reverseSockets.delete(ws))
        ws.on('message', async (raw) => {
          const m = JSON.parse(raw.toString('utf8'))
          if (m.action && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(await answer(m)))
        })
      })
    },
    sent: (action) => calls.filter((c) => !action || c.action === action),
    async close() {
      for (const s of sockets) s.destroy()
      for (const s of reverseSockets) s.terminate()
      await new Promise((r) => server.close(r))
    },
  }
}
