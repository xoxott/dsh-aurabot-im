import { stickerSource } from '../../packages/adapters/onebot/src/stickers.ts'

export function mockStickerSource(client) {
  return stickerSource({
    verified: true,
    login: { uin: '20000002' },
    bot: { selfId: '20000002', status: 'online' },
    client,
  }).capture
}
