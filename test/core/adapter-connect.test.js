import { test } from 'node:test'
import assert from 'node:assert/strict'
import { adapterConnect } from '../../src/core/module/adapter-connect.ts'
import { connect as onebotConnect } from '../../packages/adapters/onebot/src/plugin.ts'

test('adapterConnect 清洗聊天网络声明：丢掉无效项，只保留标量预设', () => {
  const out = adapterConnect({
    account: 'selfId',
    networks: {
      field: 'gateway',
      options: [
        { value: 'wechat', label: '微信', preset: { mode: 'forward', port: 8080, bad: { x: 1 } } },
        { value: '', label: '空值' },
        { value: 'qq' },
        'junk',
      ],
    },
  })
  assert.deepEqual(out, {
    account: 'selfId',
    networks: {
      field: 'gateway',
      options: [{ value: 'wechat', label: '微信', preset: { mode: 'forward', port: 8080 } }],
    },
  })
  assert.equal(
    adapterConnect({ account: '../x', networks: { field: 'g', options: [] } }),
    undefined,
  )
})

test('OneBot 声明 QQ 和微信两个入口，微信预设 wxbot 的正向地址', () => {
  const out = adapterConnect(onebotConnect)
  assert.equal(out.networks.field, 'gateway')
  assert.deepEqual(
    out.networks.options.map((o) => o.label),
    ['QQ', '微信'],
  )
  assert.equal(out.networks.options[1].preset.wsUrl, 'ws://127.0.0.1:8080/onebot/ws')
  assert.equal(out.account, 'selfId')
})
