import net from 'node:net'

export function portOpen(port: number, host = '127.0.0.1', timeoutMs = 800) {
  return new Promise<boolean>((resolve) => {
    const socket = new net.Socket()
    const finish = (value: boolean) => {
      socket.destroy()
      resolve(value)
    }
    socket.setTimeout(timeoutMs)
    socket.once('connect', () => finish(true))
    socket.once('timeout', () => finish(false))
    socket.once('error', () => finish(false))
    socket.connect(port, host)
  })
}

/** 地址里的主机和端口；没写端口时按协议补默认端口（wss/https 443，ws/http 80） */
export function urlTarget(url: string | undefined) {
  if (!url) return
  try {
    const u = new URL(url)
    const secure = u.protocol === 'wss:' || u.protocol === 'https:'
    const port = Number(u.port) || (secure ? 443 : 80)
    const host = u.hostname.replace(/^\[|\]$/g, '') || '127.0.0.1'
    return { host, port }
  } catch {}
}
