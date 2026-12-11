// 本地预览面板：不依赖 DSH 宿主，用测试里的 fake-dsh 跑后端，再连一个模拟 OneBot 网关。
// 用法：pnpm preview [端口]，然后浏览器打开 http://127.0.0.1:<端口>/
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const port = Number(process.argv[2] || process.env.PORT || 5180)

const dataDir = join(realpathSync.native(mkdtempSync(join(tmpdir(), 'aurabot-preview-'))), 'v2')
mkdirSync(join(dataDir, 'ws'), { recursive: true })
process.env.AURABOT_DATA_DIR = dataDir
process.env.AURABOT_WORKSPACE = join(dataDir, 'ws')

const { startMockOneBot } = await import('../test/helpers/mock-onebot.js')
const { createFakeDsh } = await import('../test/helpers/fake-dsh.js')
const mock = await startMockOneBot({ selfId: '20000002' })

writeFileSync(
  join(dataDir, 'config.json'),
  JSON.stringify({
    enabled: true,
    setupDone: true,
    owners: [{ platform: 'onebot', botId: 'adapter-onebot', userId: '10000001' }],
    modules: { 'adapter-onebot': { enabled: true, instanceBotIds: ['adapter-onebot'] } },
    ext: {
      'adapter-onebot': {
        selfId: '20000002',
        wsUrl: mock.wsUrl,
        wsToken: mock.token,
      },
    },
  }),
)

const fake = createFakeDsh({ brain: async () => '<message>预览模式</message>' })
const host = await import('../packages/app/index.ts')
host.apply(fake.ctx)

const entry = `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { AurabotPage } from './client/shell/panel.ts'
createRoot(document.getElementById('root')).render(React.createElement(AurabotPage))
`

async function bundle() {
  const result = await build({
    stdin: { contents: entry, resolveDir: ROOT, loader: 'ts' },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    loader: { '.css': 'text', '.worker.js': 'text' },
    define: { 'process.env.NODE_ENV': '"development"' },
    logLevel: 'silent',
  })
  return result.outputFiles[0].text
}

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Aurabot 预览</title>
<style>html,body,#root{height:100%;margin:0}</style>
</head>
<body><div id="root"></div><script src="/app.js"></script></body>
</html>`

function findRoute(path) {
  return (
    fake.routes.get(path) ||
    [...fake.routes.values()]
      .filter((r) => r.kind === 'prefix' && (path === r.path || path.startsWith(r.path + '/')))
      .sort((a, b) => b.path.length - a.path.length)[0]
  )
}

createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname
  try {
    if (path === '/' || path === '/index.html') {
      res.setHeader('content-type', 'text/html; charset=utf-8')
      return res.end(html)
    }
    if (path === '/app.js') {
      res.setHeader('content-type', 'text/javascript; charset=utf-8')
      res.setHeader('cache-control', 'no-store')
      return res.end(await bundle())
    }
    // 模拟网关掉线，用来看离线 / 诊断界面
    if (path === '/__preview/gateway-down') {
      await mock.close()
      return res.end('gateway closed')
    }
    const route = findRoute(path)
    if (!route) {
      res.statusCode = 404
      return res.end('not found')
    }
    await route.handler(req, res)
  } catch (error) {
    res.statusCode = 500
    res.end(String(error?.stack || error))
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`[preview] http://127.0.0.1:${port}/  数据目录 ${dataDir}`)
})

const shutdown = async () => {
  await fake.dispose()
  await mock.close()
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
