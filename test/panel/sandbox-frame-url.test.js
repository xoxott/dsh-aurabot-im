import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveSandboxFrameSrc } from '../../client/core/ui/page-url.ts'

test('本机控制台：沙盒 iframe 走 sandbox.localhost 保留端口', () => {
  const src = resolveSandboxFrameSrc(
    'http://127.0.0.1:8091/',
    'http://127.0.0.1:3080/aurabot/',
    { scheme: 'default', mode: 'light' },
  )
  assert.equal(src.hostname, 'sandbox.localhost')
  assert.equal(src.port, '8091')
  assert.match(src.hash, /scheme=default/)
})

test('远程控制台：沙盒 iframe 走公网同源 /sandbox，不连用户本机', () => {
  const src = resolveSandboxFrameSrc(
    'http://127.0.0.1:8091/',
    'http://47.112.141.220/',
    { scheme: 'default', mode: 'dark', accent: 'blue' },
  )
  assert.equal(src.origin, 'http://47.112.141.220')
  assert.equal(src.pathname, '/sandbox')
  assert.equal(src.port, '')
  assert.match(src.hash, /mode=dark/)
})
