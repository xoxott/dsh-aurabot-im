import React, { useState } from '../../core/ui/react.ts'
import { Seg } from '../../core/ui/ui.ts'
import { InboundAccessPage } from './InboundAccess.tsx'
import { IdentityDirectoryPage } from './IdentityDirectory.tsx'
import { PrivatePermissions } from './PeoplePermissions.tsx'
import { GroupPermissions, GroupOverrides } from './GroupPermissions.tsx'
import { usePermissionSave } from './permission-save.ts'
import styles from './panel.css'

function Access(props) {
  const [tab, setTab] = useState(() => {
    const value = window.location && new URL(window.location.href).searchParams.get('aurabotAccess')
    return ['blacklist', 'directory', 'people', 'groups'].includes(value) ? value : 'whitelist'
  })
  const selectTab = (next) => {
    const url = new URL(location.href)
    url.searchParams.set('aurabotAccess', next)
    history.replaceState(history.state, '', url)
    setTab(next)
  }
  return (
    <div className="ab-access-shell">
      <style>{styles}</style>
      <div className="ab-restrictions-nav" role="navigation" aria-label="会话限制分区">
        <Seg
          value={tab}
          onChange={selectTab}
          options={[
            { value: 'whitelist', label: '平台白名单' },
            { value: 'blacklist', label: '平台黑名单' },
            { value: 'directory', label: '平台权限' },
            { value: 'people', label: '私聊用户' },
            { value: 'groups', label: '群聊' },
          ]}
        />
      </div>
      <div className="ab-access-page">
        {tab === 'directory' ? (
          <IdentityDirectoryPage connections={props.st?.connections || []} />
        ) : tab === 'whitelist' || tab === 'blacklist' ? (
          <InboundAccessPage {...props} key={tab} blacklist={tab === 'blacklist'} />
        ) : tab === 'people' ? (
          <PrivatePermissions {...props} />
        ) : (
          <GroupPermissions {...props} />
        )}
      </div>
    </div>
  )
}

export { Access, PrivatePermissions, GroupPermissions, GroupOverrides, usePermissionSave }
