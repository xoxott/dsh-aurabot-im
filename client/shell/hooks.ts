import { useEffect, useRef, useState } from '../core/ui/react.ts'
import { get } from '../core/api/api.ts'
import { askDialog } from '../core/ui/dialog.ts'
import { writeAppearance } from '../tabs/system/theme-state.ts'
import { initialAppearance } from '../tabs/appearance/client.ts'

/** 外观（主题 / 明暗 / 强调色）与系统深色偏好，切换时用圆形扩散过渡 */
export function useAppearance() {
  const [appearance, setAppearance] = useState(initialAppearance)
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia?.('(prefers-color-scheme: dark)').matches || false,
  )
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const update = () => setSystemDark(media.matches)
    const sync = (e) => {
      if (['aurabot.theme', 'aurabot.mode', 'aurabot.accent'].includes(e.key))
        setAppearance(initialAppearance())
    }
    media.addEventListener('change', update)
    window.addEventListener('storage', sync)
    return () => {
      media.removeEventListener('change', update)
      window.removeEventListener('storage', sync)
    }
  }, [])
  const changeAppearance = (next, event?) => {
    const apply = () => {
      setAppearance(next)
      try {
        writeAppearance(localStorage, next)
      } catch {}
    }
    if (
      !document.startViewTransition ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      apply()
      return
    }
    const x = event?.clientX || innerWidth / 2,
      y = event?.clientY || innerHeight / 2
    const transition = document.startViewTransition(async () => {
      apply()
      await new Promise<void>((done) => setTimeout(done, 0))
    })
    transition.ready
      .then(() =>
        document.documentElement.animate(
          [
            { clipPath: 'circle(0 at ' + x + 'px ' + y + 'px)' },
            {
              clipPath:
                'circle(' + Math.hypot(innerWidth, innerHeight) + 'px at ' + x + 'px ' + y + 'px)',
            },
          ],
          { duration: 225, pseudoElement: '::view-transition-new(root)' },
        ),
      )
      .catch(() => {})
  }
  return { appearance, systemDark, changeAppearance }
}

/** 「重置数据」后等插件换成新实例再跳回概览；重置失败时提示原因 */
export function useResetWatcher() {
  useEffect(() => {
    let live = true
    let timer
    const checkReset = async () => {
      const original = sessionStorage.getItem('aurabot.reset-boot')
      if (original) {
        try {
          const result = await get('/data/reset')
          if (!live) return
          if (result.resetError) {
            sessionStorage.removeItem('aurabot.reset-boot')
            await askDialog({ title: '重置未完成', message: result.resetError, accept: '知道了' })
            if (live) location.reload()
            return
          }
          if (result.ok && result.bootId !== original && !result.pending) {
            sessionStorage.removeItem('aurabot.reset-boot')
            const url = new URL(location.href)
            url.searchParams.set('aurabotTab', 'overview')
            localStorage.setItem('aurabot.tab', 'overview')
            location.replace(url)
            return
          }
        } catch {}
      }
      if (live && original) timer = setTimeout(checkReset, 1000)
    }
    window.addEventListener('aurabot:reset', checkReset)
    checkReset()
    return () => {
      live = false
      clearTimeout(timer)
      window.removeEventListener('aurabot:reset', checkReset)
    }
  }, [])
}

/** 用户给插件起的别名，存在 localStorage */
export function usePluginAliases() {
  const [aliases, setAliases] = useState((): Record<string, string> => {
    try {
      const saved = JSON.parse(localStorage.getItem('aurabot.plugin-aliases') || '{}')
      return Object.fromEntries(
        Object.entries(saved).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
      )
    } catch {
      return {}
    }
  })
  const rename = (id: string, value: string | null) => {
    setAliases((current) => {
      const next = { ...current }
      if (value === null) delete next[id]
      else next[id] = value.slice(0, 64)
      try {
        localStorage.setItem('aurabot.plugin-aliases', JSON.stringify(next))
      } catch {}
      return next
    })
  }
  return [aliases, rename] as const
}

/** 顶部提示条：失败类文案自动标成错误样式，3.2 秒后消失 */
export function useToast() {
  const [toastMsg, setToastMsg] = useState(null)
  const toastTimer = useRef(null)
  const toast = (m, kind?) => {
    const text = String(m || '')
    const k = kind || (/失败|出错|没成功|不能|读不到|连不上/.test(text) ? 'err' : '')
    setToastMsg({ text, kind: k })
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToastMsg(null), 3200)
  }
  return { toastMsg, setToastMsg, toast }
}
