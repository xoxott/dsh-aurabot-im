import { logPages } from '../../packages/modules/logger/web/client.ts'
import { databasePages } from '../../packages/modules/database/web/client.ts'
import { appearancePages } from '../tabs/appearance/client.ts'
import { chatPages } from '../../packages/modules/chat/web/client.ts'
import { Access, GlobalAccess } from '../tabs/chat/access.ts'
import { autotelicPages } from '../../packages/modules/autotelic/web/client.ts'
import { workspacePages } from '../tabs/workspace/client.ts'
import { Bots } from '../tabs/bots/client.ts'
import { purposePages } from '../../packages/modules/purpose/web/client.ts'
import { outputStylePages } from '../../packages/modules/output-style/web/client.ts'
import { memeWikiPages } from '../../packages/modules/meme-wiki/web/client.ts'
import { moduleWishPages } from '../../packages/modules/module-wish/web/client.ts'
import { config as videoConfig } from '../../packages/modules/video/config.ts'
import { rootConfigPage } from '../tabs/system/RootConfigForm.tsx'
import { imagePages } from '../../packages/modules/imagegen/web/client.ts'
import { memoryPages } from '../../packages/modules/memory/web/client.ts'
import { modelPages } from '../../packages/modules/llm/web/client.ts'
import { Market, Modules } from '../tabs/system/modules.ts'
import { moodPages } from '../../packages/modules/mood/web/client.ts'
import { browserPages } from '../../packages/modules/browser/web/client.ts'
import { About, Manage, Overview } from '../tabs/overview/overview.ts'
import { personaPages } from '../../packages/modules/persona/web/client.ts'
import { stickerPages } from '../../packages/modules/stickers/web/client.ts'
import { songPages } from '../../packages/modules/song/web/client.ts'
import { Backup, LocalApi, Security } from '../tabs/system/system.ts'
import { ArchiveBox } from '../tabs/system/ArchiveBox.tsx'
import { voicePages } from '../../packages/modules/voice/web/client.ts'

/** 面板内置页面：tab id → 页面组件 */
export const nativePages = {
  global: GlobalAccess,
  archive: ArchiveBox,
  overview: Overview,
  manage: Manage,
  bots: Bots,
  ...workspacePages,
  ...personaPages,
  access: Access,
  ...chatPages,
  ...modelPages,
  ...voicePages,
  ...stickerPages,
  ...imagePages,
  video: rootConfigPage(videoConfig, '生视频', {
    redirects: {
      'video.provider': {
        local: {
          tab: 'local',
          label: '前往自定义服务启用 →',
          hint: '本地脚本开关在「自定义服务」里：生成并启用 video.mjs 后，本页状态才会变成「已启用」。',
          navigate: false,
        },
        custom: {
          tab: 'local',
          label: '前往自定义服务 →',
          hint: '自定义视频接口统一在「自定义服务」中通过脚本接入，无需手工填写请求模板。',
        },
      },
    },
  }),
  ...purposePages,
  ...outputStylePages,
  ...memeWikiPages,
  ...moduleWishPages,
  ...autotelicPages,
  ...moodPages,
  ...memoryPages,
  ...songPages,
  local: LocalApi,
  ...browserPages,
  security: Security,
  market: Market,
  modules: Modules,
  ...logPages,
  ...databasePages,
  ...appearancePages,
  about: About,
  backup: Backup,
}
