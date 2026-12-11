import type { Owner } from '../config/owners.ts'
import { privateTarget, targetKey, type Target } from '../pipeline/target.ts'

type Account = { platform: string; id: string; status: string; selfId: string }

export function onlineOwnerTargets(
  owners: readonly Owner[],
  accounts: readonly Account[],
): Target[] {
  const targets = new Map<string, Target>()
  for (const account of accounts) {
    if (account.status !== 'online' || !account.id || !account.selfId) continue
    for (const owner of owners) {
      // 必须带 botId：无 botId 的陈旧主人不能再扇出到同平台每个在线号
      if (owner.platform !== account.platform || !owner.botId || owner.botId !== account.id)
        continue
      const target = privateTarget(account.platform, account.id, owner.userId)
      targets.set(targetKey(target), target)
    }
  }
  return [...targets.values()]
}
