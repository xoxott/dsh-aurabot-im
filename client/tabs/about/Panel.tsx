import React from '../../core/ui/react.ts'
import { BrandMark } from '../../core/ui/brand-mark.ts'
import { useState, useEffect } from '../../core/ui/react.ts'
import { get } from '../../core/api/api.ts'
import { Btn, Card } from '../../core/ui/ui.ts'
import styles from './panel.css'

const REPO = 'xoxott/dsh-aurabot-im'
const UPSTREAM = 'aureth-labs/dsh-aurabot-qq-v2'

function About({ st, openLayoutTour }) {
  const [storage, setStorage] = useState('—'),
    [copied, setCopied] = useState(false)
  useEffect(() => {
    let mounted = true
    get('/modules')
      .then((r) => {
        if (mounted && r.dir) setStorage(r.dir.replace(/[\\/]modules[\\/]?$/, ''))
      })
      .catch(() => {})
    return () => {
      mounted = false
    }
  }, [])
  useEffect(() => {
    if (copied) {
      const timer = setTimeout(() => setCopied(false), 1600)
      return () => clearTimeout(timer)
    }
  }, [copied])
  const repo = 'https://github.com/' + REPO

  const [remote, setRemote] = useState(null)
  const [wallFailed, setWallFailed] = useState(false)
  useEffect(() => {
    let alive = true
    get('/about/contributors').then((r) => {
      if (alive && r && r.ok && Array.isArray(r.list) && r.list.length) setRemote(r)
    })
    return () => {
      alive = false
    }
  }, [])
  const coders = remote ? remote.list.map((x) => x.login) : []

  const wallSrc =
    'https://contrib.rocks/image?repo=' + REPO + '&v=' + new Date().toISOString().slice(0, 10)
  const kv = (rows) => (
    <div className="ab-kv">
      {rows.flatMap(([k, v]) => [<span key={k}>{k}</span>, <span key={k + '-v'}>{v}</span>])}
    </div>
  )
  return (
    <div className="ab-grid">
      <style>{styles}</style>
      <section className="v2-about">
        <BrandMark size={160} interactive />
        <h2>AuraBot</h2>
        <button
          type="button"
          className="ab-btn sm"
          disabled={!st.version}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(st.version)
              setCopied(true)
            } catch {}
          }}
        >
          <code>{copied ? '已复制' : st.version ? 'v' + st.version : '—'}</code>
        </button>
      </section>
      <Card title="运行信息">
        {kv([
          [
            '运行时长',
            st.startedAt
              ? Math.max(0, Math.floor((Date.now() - st.startedAt) / 60000)) + ' 分钟'
              : '—',
          ],
          ['已装插件数', st.modules?.length ?? '—'],
          ['机器人数', st.connections?.length ?? '—'],
          ['存储位置', storage],
        ])}
      </Card>
      <Card title="控制台导览">
        <Btn onClick={openLayoutTour}>重新查看导览</Btn>
      </Card>
      <Card className="ab-about-lead" title="加入我们" desc="交流、报 bug、提代码都在这儿。">
        <div className="ab-flex" style={{ flexWrap: 'wrap', gap: 12 }}>
          <a
            key="issue"
            className="ab-btn sm"
            href={repo + '/issues'}
            target="_blank"
            rel="noreferrer"
          >
            报 bug / 提需求
          </a>
          <a key="pr" className="ab-btn sm" href={repo + '/pulls'} target="_blank" rel="noreferrer">
            提代码（PR）
          </a>
        </div>
        <p className="ab-muted ab-small" style={{ marginTop: 12 }}>
          提 issue / PR 前先翻一下有没有重复；报 bug 时尽量带上「日志」页的报错和版本号。
        </p>
      </Card>
      <Card className="ab-about-lead" title="贡献者">
        {!wallFailed ? (
          <a
            key="wall"
            className="ab-contrib"
            href={repo + '/graphs/contributors'}
            target="_blank"
            rel="noreferrer"
            title="在 GitHub 上查看贡献者列表"
          >
            <img
              src={wallSrc}
              alt="贡献者头像墙"
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => setWallFailed(true)}
            />
          </a>
        ) : coders.length ? (
          <div className="ab-devs">
            {coders.map((n) => (
              <a
                key={'contrib-' + n}
                className="ab-dev"
                href={'https://github.com/' + n}
                target="_blank"
                rel="noreferrer"
                title={n}
                aria-label={n}
              >
                <div className="av">
                  {n.slice(0, 1).toUpperCase()}
                  <img
                    src={'https://github.com/' + n + '.png?size=96'}
                    alt={n}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    onError={(e) => {
                      e.currentTarget.style.display = 'none'
                    }}
                  />
                </div>
              </a>
            ))}
          </div>
        ) : (
          <a href={repo + '/graphs/contributors'} target="_blank" rel="noreferrer">
            在 GitHub 上查看贡献者 ↗
          </a>
        )}
      </Card>
      <Card className="ab-about-lead" title="鸣谢与许可">
        <p>
          {'本项目派生自 '}
          <a href={'https://github.com/' + UPSTREAM} target="_blank" rel="noreferrer">
            {UPSTREAM}
          </a>
          {'，按 MIT 许可保留原作者署名，感谢上游的所有贡献者。'}
        </p>
        <a href={repo + '/blob/main/LICENSE'} target="_blank" rel="noreferrer">
          查看开源许可 ↗
        </a>
      </Card>
      <nav className="ab-flex v2-about-links" aria-label="项目链接">
        {[
          ['GitHub', repo],
          ['问题反馈', repo + '/issues'],
          ['开源许可', repo + '/blob/main/LICENSE'],
        ].map(([label, path]) => (
          <a key={label} href={path} target="_blank" rel="noreferrer">
            {label}
          </a>
        ))}
      </nav>
    </div>
  )
}

export { About }
