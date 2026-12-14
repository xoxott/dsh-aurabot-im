import type { Owner } from '../config/owners.ts'
import { privateTarget, targetKey, type Target } from '../pipeline/target.ts'

type Account = { platform: string; id: string; status: string; selfId: string }

function ownerTargetsForAccounts(
  owners: readonly Owner[],
  accounts: readonly Account[],
  allowOffline: boolean,
): Target[] {
  const targets = new Map<string, Target>()
  for (const account of accounts) {
    if (!account.id || !account.selfId) continue
    if (!allowOffline && account.status !== 'online') continue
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

export function onlineOwnerTargets(
  owners: readonly Owner[],
  accounts: readonly Account[],
): Target[] {
  return ownerTargetsForAccounts(owners, accounts, false)
}

/** 面板改主动私聊节奏用：离线号也要能选，否则连保存入口都进不去。 */
export function configurableOwnerTargets(
  owners: readonly Owner[],
  accounts: readonly Account[],
): Target[] {
  return ownerTargetsForAccounts(owners, accounts, true)
}
