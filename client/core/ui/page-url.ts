import { sandboxAdapterId } from '../../../src/core/bot/sandbox.ts'

export function isLocalSandboxPage(page: { moduleId?: string; path: string }) {
  return page.moduleId === sandboxAdapterId && page.path === '/sandbox'
}

export function pluginPageUrl(value: string) {
  const url = new URL(value, location.href)
  if (url.hostname === '0.0.0.0' || url.hostname === '[::]') url.hostname = location.hostname
  return url.href
}

/**
 * 沙盒 iframe 地址：
 * - 本机打开控制台 → sandbox.localhost（隔离 cookie，连本机监听端口）
 * - 远程控制台 → 当前站点的 /sandbox（走 Caddy 反代到固定端口，避免连用户自己的 localhost）
 */
export function resolveSandboxFrameSrc(
  pageUrl: string,
  consoleHref: string,
  themeParams: Record<string, string> = {},
) {
  const consoleOrigin = new URL(consoleHref)
  const src = new URL(pageUrl, consoleHref)
  if (src.hostname === '0.0.0.0' || src.hostname === '[::]') src.hostname = consoleOrigin.hostname
  if (src.hostname === '127.0.0.1' || src.hostname === 'localhost') {
    const onLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(consoleOrigin.hostname)
    if (onLoopback) src.hostname = 'sandbox.localhost'
    else {
      // 必须显式清掉原 127.0.0.1:固定端口，否则 host 赋值会留下 :8091
      src.protocol = consoleOrigin.protocol
      src.hostname = consoleOrigin.hostname
      src.port = consoleOrigin.port
      src.pathname = '/sandbox'
      src.search = ''
    }
  }
  src.hash = new URLSearchParams(themeParams).toString()
  return src
}
