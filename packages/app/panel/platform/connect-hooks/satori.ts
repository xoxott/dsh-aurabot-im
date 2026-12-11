import { discoverSatoriLogins, satoriEndpoints } from '../../../../adapters/satori/src/client.ts'
import { fail, type ConnectHooks } from './types.ts'

export function satoriHooks(): ConnectHooks {
  return {
    adapterId: 'adapter-satori',
    routes: {
      async '/panel/satori/logins'({ endpoint, token, instance }, saved) {
        if (typeof endpoint !== 'string' || !endpoint.trim())
          return fail('请先填写 Satori 服务地址')
        let credential = typeof token === 'string' ? token : ''
        try {
          if (!credential && instance && token !== null) {
            const prior = saved(instance, [{ key: 'token', type: 'password' }])
            if (!prior) return fail('实例无效')
            if (
              typeof prior.token === 'string' &&
              typeof prior.endpoint === 'string' &&
              satoriEndpoints(prior.endpoint).ws === satoriEndpoints(endpoint).ws
            )
              credential = prior.token
          }
          return { ok: true, logins: await discoverSatoriLogins(endpoint, credential) }
        } catch {
          return fail('无法读取登录账号，请检查服务地址、访问令牌和服务端连接。')
        }
      },
    },
  }
}
