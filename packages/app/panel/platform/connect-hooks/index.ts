import { qqScanSessions } from '../../../../adapters/qq/qq-official/src/qr.ts'
import { biliQrFailureMessage, startBiliQr } from '../../../../adapters/bilibili/src/qr.ts'
import { bilibiliHooks } from './bilibili.ts'
import { qqOfficialHooks } from './qq-official.ts'
import { satoriHooks } from './satori.ts'
import type { ConnectHooks, ScanSessions } from './types.ts'

export type { ConnectHooks, ScanSessions } from './types.ts'

export function connectHooks({
  qqScans = qqScanSessions(),
  biliScans = qqScanSessions(startBiliQr, biliQrFailureMessage),
}: { qqScans?: ScanSessions; biliScans?: ScanSessions } = {}): ConnectHooks[] {
  return [qqOfficialHooks(qqScans), bilibiliHooks(biliScans), satoriHooks()]
}
