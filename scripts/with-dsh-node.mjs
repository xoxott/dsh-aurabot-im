import { spawnSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { formatRuntimeLabel, resolveHarnessRuntime } from './resolve-harness.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)

function versionAtLeast(actual, required) {
  const a = actual.split('.').map(Number)
  const r = required.split('.').map(Number)
  for (let i = 0; i < r.length; i++) {
    if ((a[i] || 0) !== r[i]) return (a[i] || 0) > r[i]
  }
  return true
}

function assertNodeVersion(runtime) {
  const engines = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).engines?.node
  const required = /(\d+\.\d+\.\d+)/.exec(engines || '')?.[1]
  if (!required) return
  const probe = spawnSync(runtime.nodeExec, ['-p', 'process.versions.node'], {
    encoding: 'utf8',
    env: { ...process.env, ...runtime.env },
  })
  const actual = probe.stdout?.trim()
  if (!actual || versionAtLeast(actual, required)) return
  console.error(
    `[runtime] Node ${actual} 太旧，需要 ${engines}（${runtime.nodeExec}）。` +
      '请切换 Node 版本（如 nvm use 22），或用 DSH_NODE 指定 Harness 内置 Node。',
  )
  process.exit(1)
}

// macOS 的 /var 是指向 /private/var 的符号链接，数据目录的符号链接守卫会拒绝它
function realTmpdir() {
  try {
    return realpathSync.native(tmpdir())
  } catch {
    return tmpdir()
  }
}

function runNode(runtime, args, extraEnv = {}) {
  const result = spawnSync(runtime.nodeExec, args, {
    cwd: ROOT,
    stdio: 'inherit',
    env: {
      ...process.env,
      ...runtime.env,
      ...extraEnv,
      AURABOT_DSH_NODE_ACTIVE: '1',
    },
  })
  if (result.error) {
    console.error('[runtime] 启动 Node 失败：', result.error.message)
    process.exit(1)
  }
  return result.status ?? 0
}

const runtime = await resolveHarnessRuntime({ requireHarness: false })
if (process.env.AURABOT_DSH_NODE_ACTIVE !== '1') {
  console.log(`[runtime] ${formatRuntimeLabel(runtime)}`)
}
assertNodeVersion(runtime)

if (argv[0] === '--check') {
  const tscBin = join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc')
  for (const args of [
    [tscBin, '-p', 'tsconfig.json', '--noEmit'],
    [tscBin, '-p', 'tsconfig.client.json', '--noEmit'],
    [join(ROOT, 'scripts', 'check-lifecycle.mjs')],
  ]) {
    const code = runNode(runtime, args)
    if (code !== 0) process.exit(code)
  }
  process.exit(0)
}

if (argv[0] === '--test') {
  const extra = argv.slice(1)
  const hasTargets = extra.some((arg) => !arg.startsWith('-'))
  const testArgs = [
    '--import',
    './scripts/ts-resolution.mjs',
    '--test',
    // 注意：node --test 只认位置参数之前的长选项，把 --test-shard 放到
    // glob 后面会被当成测试文件路径忽略，四个分片就会各跑一遍全量。
    ...(hasTargets ? extra : [...extra, 'test/**/*.test.js']),
  ]
  const tmp = realTmpdir()
  process.exit(runNode(runtime, testArgs, { TMPDIR: tmp, TMP: tmp, TEMP: tmp }))
}

if (!argv.length) {
  console.error(
    '[runtime] 用法：node scripts/with-dsh-node.mjs [--check | --test | <script.mjs> ...args]',
  )
  process.exit(1)
}

process.exit(runNode(runtime, argv))
