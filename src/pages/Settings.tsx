import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { getAuthHeaders } from '../lib/api'
import { useAuth } from '../contexts/AuthContext'
import { type FeatureId } from '../lib/features'
import { ALL_SHORTCUTS, DEFAULT_SHORTCUTS, FEATURE_NAV_KEY, loadShortcuts, saveShortcuts, shortcutAvailable, useShortcutLetters } from '../lib/shortcuts'
import { useTheme, skinSupportedModes } from '../lib/theme'
import { NAV_ITEMS, NAV_SECTIONS } from '../lib/navItems'
import { isTimePagesCombined } from '../lib/tenantConfig'
import { API_BASE } from '../lib/apiBase'

export default function Settings() {
  const { t } = useTranslation()
  const { t: tNav } = useTranslation('navigation')
  const { hasFeature, user, pinLock, verifyAuth } = useAuth()

  const [tenantName, setTenantName]       = useState('')
  const [tenantLoading, setTenantLoading] = useState(true)
  const [allTenants, setAllTenants]       = useState<{ id: string; name: string; display_name: string | null }[]>([])
  const [userName, setUserName]           = useState('')
  const [selectedShortcuts, setSelectedShortcuts] = useState<FeatureId[]>(DEFAULT_SHORTCUTS)
  const [loadedShortcuts, setLoadedShortcuts]     = useState<FeatureId[]>(DEFAULT_SHORTCUTS)
  const [hiddenNavItems, setHiddenNavItems]       = useState<string[]>([])
  const [loadedHiddenNav, setLoadedHiddenNav]     = useState<string[]>([])
  const [menuExpanded, setMenuExpanded]           = useState(false)
  const [hasChanges, setHasChanges]       = useState(false)
  const [saving, setSaving]               = useState(false)

  const { mode, setMode, skin, setSkin, skinSelectable, selectableModes, selectableSkins } = useTheme()

  // Modes offered are the policy's modes narrowed to what the active skin supports
  // (Miami is dark-only), so one skin's restriction never hides modes for the others.
  const visibleModes = selectableModes.filter(m => skinSupportedModes(skin).includes(m))
  const canToggleMode = visibleModes.length > 1

  const [defaultTenantId, setDefaultTenantId]     = useState<string | null>(null)
  const [loadedDefaultTenantId, setLoadedDefaultTenantId] = useState<string | null>(null)

  const [currentPassword, setCurrentPassword]   = useState('')
  const [newPassword, setNewPassword]           = useState('')
  const [confirmPassword, setConfirmPassword]   = useState('')
  const [changingPassword, setChangingPassword] = useState(false)

  const [pinPassword, setPinPassword]   = useState('')
  const [newPin, setNewPin]             = useState('')
  const [confirmPin, setConfirmPin]     = useState('')
  const [settingPin, setSettingPin]     = useState(false)
  const [pinMessage, setPinMessage]     = useState<{ ok: boolean; text: string } | null>(null)

  // When a super_admin is impersonating a tenant user, use that user's role so
  // the shortcut list reflects what the tenant actually sees, not the super_admin's view.
  const effectiveRole = user?.impersonatingUser?.role ?? user?.role

  // Shortcuts filtered to what the current user has access to (same rule as the top bar)
  const availableShortcuts = ALL_SHORTCUTS.filter(s => shortcutAvailable(s.id, hasFeature, effectiveRole))
  const shortcutLetters = useShortcutLetters()
  const unselectedShortcuts = availableShortcuts.filter(s => !selectedShortcuts.includes(s.id))

  // ── Tenant ────────────────────────────────────────────────────────────────

  async function fetchTenant() {
    try {
      setTenantLoading(true)
      const base = API_BASE
      const [tenantRes, tenantsRes] = await Promise.all([
        fetch(`${base}/api/tenant`, { cache: 'no-store', headers: getAuthHeaders() }),
        fetch(`${base}/api/user-tenants`, { cache: 'no-store', headers: getAuthHeaders() }),
      ])
      if (!tenantRes.ok) throw new Error(`status ${tenantRes.status}`)
      const data = await tenantRes.json()
      setTenantName(data.tenant.name)
      if (tenantsRes.ok) {
        const td = await tenantsRes.json()
        setAllTenants(td.tenants || [])
        setDefaultTenantId(td.default_tenant_id ?? null)
        setLoadedDefaultTenantId(td.default_tenant_id ?? null)
      }
    } catch (err) {
      console.error('Failed to load tenant info:', err)
      setTenantName('Unknown')
    } finally {
      setTenantLoading(false)
    }
  }

  function handleTenantSwitch(tenantId: string) {
    localStorage.setItem('activeTenantId', tenantId)
    window.location.reload()
  }

  useEffect(() => { fetchTenant() }, [])
  useEffect(() => {
    window.addEventListener('storage', fetchTenant)
    return () => window.removeEventListener('storage', fetchTenant)
  }, [])

  // ── Change tracking ───────────────────────────────────────────────────────

  useEffect(() => {
    const shortcutsChanged = JSON.stringify(selectedShortcuts) !== JSON.stringify(loadedShortcuts)
    const navChanged = JSON.stringify([...hiddenNavItems].sort()) !== JSON.stringify([...loadedHiddenNav].sort())
    const defaultTenantChanged = defaultTenantId !== loadedDefaultTenantId
    setHasChanges(userName.trim() !== '' || shortcutsChanged || navChanged || defaultTenantChanged)
  }, [userName, selectedShortcuts, loadedShortcuts, hiddenNavItems, loadedHiddenNav, defaultTenantId, loadedDefaultTenantId])

  // ── Shortcuts ─────────────────────────────────────────────────────────────

  const addShortcut = (id: FeatureId) => {
    if (selectedShortcuts.length >= 4) return
    setSelectedShortcuts(prev => {
      const updated = [...prev, id]
      return ALL_SHORTCUTS.map(s => s.id).filter(i => updated.includes(i)) as FeatureId[]
    })
  }

  const removeShortcut = (id: FeatureId) => {
    setSelectedShortcuts(prev => prev.filter(i => i !== id))
  }

  const toggleNavItem = (id: string) => {
    setHiddenNavItems(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    )
  }

  // ── Save ──────────────────────────────────────────────────────────────────

  const handleSave = async () => {
    if (!hasChanges) return
    setSaving(true)
    try {
      const base = API_BASE
      // Name and hidden menu items stay in this browser; the old shortcut list in the
      // same key is kept as it was (offered once to accounts not yet on the server).
      let prev: any = {}
      try { prev = JSON.parse(localStorage.getItem('userSettings') || '{}') } catch {}
      localStorage.setItem('userSettings', JSON.stringify({ ...prev, userName: userName.trim(), hiddenNavItems }))
      const saves: Promise<any>[] = []
      if (JSON.stringify(selectedShortcuts) !== JSON.stringify(loadedShortcuts)) saves.push(saveShortcuts(selectedShortcuts))
      if (defaultTenantId !== loadedDefaultTenantId) {
        saves.push(
          fetch(`${base}/api/user-tenants`, {
            method: 'PUT',
            headers: { 'content-type': 'application/json', ...getAuthHeaders() },
            body: JSON.stringify({ default_tenant_id: defaultTenantId }),
          })
        )
      }
      await Promise.all(saves)
      // Takes effect at once, no reload: the top bar and menu listen for these.
      setLoadedShortcuts(selectedShortcuts)
      setLoadedHiddenNav(hiddenNavItems)
      setLoadedDefaultTenantId(defaultTenantId)
      window.dispatchEvent(new Event('user-settings-change'))
    } catch (err) {
      console.error('Failed to save settings:', err)
      alert(t('settingsPage.savingFailed'))
    } finally {
      setSaving(false)
    }
  }

  // ── Password ──────────────────────────────────────────────────────────────

  const handleChangePassword = async () => {
    if (!currentPassword || !newPassword || !confirmPassword) {
      alert(t('settingsPage.fillAllFields')); return
    }
    if (newPassword.length < 8) {
      alert(t('settingsPage.passwordMinLength')); return
    }
    if (newPassword !== confirmPassword) {
      alert(t('settingsPage.passwordMismatch')); return
    }
    setChangingPassword(true)
    try {
      const base = API_BASE
      const res  = await fetch(`${base}/api/change-password`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ currentPassword, newPassword })
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to change password')
      alert(t('settingsPage.passwordChanged'))
      setCurrentPassword(''); setNewPassword(''); setConfirmPassword('')
    } catch (err: any) {
      alert(err.message || 'Failed to change password')
    } finally {
      setChangingPassword(false)
    }
  }

  // ── PIN Lock ───────────────────────────────────────────────────────────────

  const handleSetPin = async () => {
    const requiredLength = pinLock?.pinLength ?? 6
    if (!pinPassword) { setPinMessage({ ok: false, text: t('settingsPage.pin.passwordRequired') }); return }
    if (!/^\d+$/.test(newPin) || newPin.length !== requiredLength) {
      setPinMessage({ ok: false, text: t('settingsPage.pin.pinFormat', { length: requiredLength }) }); return
    }
    if (newPin !== confirmPin) { setPinMessage({ ok: false, text: t('settingsPage.pin.pinMismatch') }); return }
    setSettingPin(true)
    setPinMessage(null)
    try {
      const base = API_BASE
      const res = await fetch(`${base}/api/user-pin`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ password: pinPassword, new_pin: newPin }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed')
      setPinMessage({ ok: true, text: t('settingsPage.pin.saved') })
      setPinPassword(''); setNewPin(''); setConfirmPin('')
      await verifyAuth() // refresh userHasPin in context
    } catch (err: any) {
      setPinMessage({ ok: false, text: err.message || t('settingsPage.pin.failed') })
    } finally {
      setSettingPin(false)
    }
  }

  // ── Load saved settings on mount ──────────────────────────────────────────

  // Shortcuts: the person's own in this account, from the server (db/119). Ones for
  // pages they no longer have are left out, so the list matches the top bar.
  useEffect(() => {
    let live = true
    loadShortcuts().then(list => {
      if (!live) return
      const own = list.filter(id => availableShortcuts.some(s => s.id === id)) as FeatureId[]
      setSelectedShortcuts(own)
      setLoadedShortcuts(own)
    })
    return () => { live = false }
  }, [user?.tenantId, user?.impersonatingUser?.id, user?.id])

  useEffect(() => {
    try {
      const saved = localStorage.getItem('userSettings')
      if (saved) {
        const s = JSON.parse(saved)
        setUserName(s.userName || '')
        const hidden = s.hiddenNavItems || []
        setHiddenNavItems(hidden)
        setLoadedHiddenNav(hidden)
      }
    } catch (err) {
      console.error('Failed to load saved settings:', err)
    }
  }, [])

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="card page-narrow">

      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <h3 style={{ margin: 0 }}>{t('settingsPage.title')}</h3>
        <button
          className={hasChanges ? 'primary' : ''}
          onClick={handleSave}
          disabled={!hasChanges || saving}
          style={{ opacity: hasChanges ? 1 : 0.5, cursor: hasChanges ? 'pointer' : 'not-allowed' }}
        >
          {saving ? t('saving') : t('saveChanges')}
        </button>
      </div>

      {/* Company + User */}
      <div className="row row-2col-mobile" style={{ marginTop: 12 }}>
        <div>
          <label>{t('settingsPage.company')}</label>
          {!tenantLoading && allTenants.length > 1 ? (
            <>
              <select
                value={localStorage.getItem('activeTenantId') || ''}
                onChange={e => handleTenantSwitch(e.target.value)}
              >
                {allTenants.map(tenant => (
                  <option key={tenant.id} value={tenant.id}>{tenant.display_name || tenant.name}</option>
                ))}
              </select>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, cursor: 'pointer', fontSize: 14 }}>
                <input
                  type="checkbox"
                  checked={defaultTenantId === (localStorage.getItem('activeTenantId') || allTenants[0]?.id)}
                  onChange={e => {
                    const activeId = localStorage.getItem('activeTenantId') || allTenants[0]?.id
                    setDefaultTenantId(e.target.checked ? activeId : null)
                  }}
                />
                {t('settingsPage.setDefaultAtLogin')}
              </label>
            </>
          ) : (
            <input
              value={tenantLoading ? t('loadingDots') : tenantName}
              disabled
              style={{ backgroundColor: 'transparent', border: '1px solid var(--primary)', color: '#999', cursor: 'not-allowed' }}
            />
          )}
        </div>
        <div>
          <label>{t('settingsPage.user')}</label>
          <input
            value={userName}
            onChange={(e) => setUserName(e.target.value)}
            placeholder={t('settingsPage.enterName')}
            name="display-name"
            autoComplete="off"
            data-lpignore="true"
            data-form-type="other"
          />
        </div>
      </div>

      {/* Separator */}
      <div style={{ marginTop: 20, borderBottom: '1px solid var(--separator)' }} />

      {/* Appearance */}
      <div style={{ marginTop: 24 }}>
        <h4 style={{ margin: 0, marginBottom: 16 }}>Appearance</h4>
        {visibleModes.length > 0 && (
          <div style={{ display: 'flex', gap: 8 }}>
            {visibleModes.includes('dark') && (
              <button
                onClick={() => canToggleMode && setMode('dark')}
                className={mode === 'dark' ? 'primary' : ''}
                style={{ flex: 1, cursor: canToggleMode ? 'pointer' : 'default' }}
              >
                Dark
              </button>
            )}
            {visibleModes.includes('light') && (
              <button
                onClick={() => canToggleMode && setMode('light')}
                className={mode === 'light' ? 'primary' : ''}
                style={{ flex: 1, cursor: canToggleMode ? 'pointer' : 'default' }}
              >
                Light
              </button>
            )}
          </div>
        )}
        {skinSelectable && (
          <div style={{ display: 'flex', gap: 8, marginTop: visibleModes.length > 0 ? 8 : 0 }}>
            {selectableSkins.includes('default') && (
              <button
                onClick={() => setSkin('default')}
                className={skin === 'default' ? 'primary' : ''}
                style={{ flex: 1 }}
              >
                Default
              </button>
            )}
            {selectableSkins.includes('vintage') && (
              <button
                onClick={() => setSkin('vintage')}
                className={skin === 'vintage' ? 'primary' : ''}
                style={{ flex: 1 }}
              >
                Vintage
              </button>
            )}
            {selectableSkins.includes('pool') && (
              <button
                onClick={() => setSkin('pool')}
                className={skin === 'pool' ? 'primary' : ''}
                style={{ flex: 1 }}
              >
                Aqua
              </button>
            )}
            {selectableSkins.includes('miami') && (
              <button
                onClick={() => setSkin('miami')}
                className={skin === 'miami' ? 'primary' : ''}
                style={{ flex: 1 }}
              >
                Miami
              </button>
            )}
            {selectableSkins.includes('jersey') && (
              <button
                onClick={() => setSkin('jersey')}
                className={skin === 'jersey' ? 'primary' : ''}
                style={{ flex: 1 }}
              >
                Jersey
              </button>
            )}
            {selectableSkins.includes('fika') && (
              <button
                onClick={() => setSkin('fika')}
                className={skin === 'fika' ? 'primary' : ''}
                style={{ flex: 1 }}
              >
                Fika&amp;Wine
              </button>
            )}
            {selectableSkins.includes('framayson') && (
              <button
                onClick={() => setSkin('framayson')}
                className={skin === 'framayson' ? 'primary' : ''}
                style={{ flex: 1 }}
              >
                Framayson
              </button>
            )}
          </div>
        )}
      </div>

      {/* Quick access buttons */}
      <div style={{ marginTop: 32, paddingTop: 24, borderTop: '1px solid var(--separator)' }}>
        <h4 style={{ margin: '0 0 10px' }}>{t('settingsPage.manageQuickAccess')}</h4>

        {/* Dropdown + buttons on one row */}
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <select
            value=""
            onChange={(e) => { if (e.target.value) addShortcut(e.target.value as FeatureId) }}
            disabled={selectedShortcuts.length >= 4 || unselectedShortcuts.length === 0}
            style={{
              flex: 1,
              minWidth: 0,
              opacity: selectedShortcuts.length >= 4 || unselectedShortcuts.length === 0 ? 0.5 : 1,
              cursor:  selectedShortcuts.length >= 4 || unselectedShortcuts.length === 0 ? 'not-allowed' : 'pointer',
            }}
          >
            <option value="" disabled>
              {selectedShortcuts.length >= 4
                ? t('settingsPage.maxReached')
                : unselectedShortcuts.length === 0
                  ? t('settingsPage.allAdded')
                  : t('settingsPage.addShortcut')}
            </option>
            {NAV_SECTIONS.map(section => {
              const items = NAV_ITEMS
                .filter(nav => nav.section === section.id)
                .map(nav => availableShortcuts.find(s => s.id === nav.id))
                .filter((s): s is typeof availableShortcuts[0] => !!s && !selectedShortcuts.includes(s.id))
              if (items.length === 0) return null
              return (
                <optgroup key={section.id} label={tNav(section.labelKey)}>
                  {items.map(s => (
                    <option key={s.id} value={s.id}>{tNav(FEATURE_NAV_KEY[s.id] ?? s.id)}</option>
                  ))}
                </optgroup>
              )
            })}
          </select>

          {selectedShortcuts.map(id => {
            const s = ALL_SHORTCUTS.find(x => x.id === id)
            if (!s) return null
            const letter = shortcutLetters.get(id)?.letter ?? s.letter
            return (
              <button
                key={id}
                type="button"
                className={`shortcut-chip${letter.length > 1 ? ' shortcut-chip--two' : ''}`}
                onClick={() => removeShortcut(id)}
                title={t('settingsPage.removeTitle', { label: tNav(FEATURE_NAV_KEY[s.id] ?? s.id) })}
              >
                {letter}
              </button>
            )
          })}
        </div>

        <div className="helper" style={{ marginTop: 8 }}>
          {t('settingsPage.quickAccessCount', { count: selectedShortcuts.length })} · {t('settingsPage.quickAccessHelp')}
        </div>
      </div>

      {/* Menu Visibility */}
      <div style={{ marginTop: 32, paddingTop: 24, borderTop: '1px solid var(--separator)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h4 style={{ margin: 0 }}>{t('settingsPage.menuVisibility')}</h4>
          <button
            onClick={() => setMenuExpanded(v => !v)}
            style={{ background: 'none', border: 'none', color: 'var(--accent)', fontSize: 13, cursor: 'pointer', padding: 0 }}
          >
            {t('settingsPage.menuVisibilityToggle')}
          </button>
        </div>
        {menuExpanded && <>
        <p className="helper" style={{ margin: '8px 0 16px' }}>{t('settingsPage.menuVisibilityHelper')}</p>
        {NAV_SECTIONS.map(section => {
          const items = NAV_ITEMS.filter(item =>
            item.section === section.id &&
            (item.id === 'contact' || hasFeature(item.id as any)) &&
            // Not in the menu at all while it sits under Time Approval, so no switch for it.
            !(item.id === 'time-entry' && isTimePagesCombined(localStorage.getItem('activeTenantId') ?? user?.tenantId, hasFeature))
          )
          if (items.length === 0) return null
          return (
            <div key={section.id} style={{ marginBottom: 16 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 8 }}>
                {tNav(section.labelKey)}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px 16px' }}>
                {items.map(item => (
                  <label key={item.id} style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 14, userSelect: 'none' }}>
                    <input
                      type="checkbox"
                      checked={!hiddenNavItems.includes(item.id)}
                      onChange={() => toggleNavItem(item.id)}
                      style={{ width: 15, height: 15, cursor: 'pointer', flexShrink: 0 }}
                    />
                    {tNav(item.labelKey)}
                  </label>
                ))}
              </div>
            </div>
          )
        })}
        </>}
      </div>

      {/* Password Change */}
      <div style={{ marginTop: 32, paddingTop: 24, borderTop: '1px solid var(--separator)' }}>
        <input
          type="text" name="username" autoComplete="username"
          value={localStorage.getItem('userEmail') || ''}
          readOnly tabIndex={-1} aria-hidden="true"
          style={{ position: 'absolute', left: '-9999px', width: '1px', height: '1px' }}
        />

        <h4 style={{ margin: 0, marginBottom: 16 }}>{t('settingsPage.changePassword')}</h4>

        <div style={{ marginTop: 12 }}>
          <label>{t('settingsPage.currentPassword')}</label>
          <input type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder={t('settingsPage.currentPasswordPlaceholder')} autoComplete="current-password" />
        </div>
        <div style={{ marginTop: 12 }}>
          <label>{t('settingsPage.newPassword')}</label>
          <input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)}
            placeholder={t('settingsPage.newPasswordPlaceholder')} autoComplete="new-password" />
        </div>
        <div style={{ marginTop: 12 }}>
          <label>{t('settingsPage.confirmNewPassword')}</label>
          <input type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder={t('settingsPage.confirmNewPasswordPlaceholder')} autoComplete="new-password" />
        </div>

        <button
          className="primary"
          onClick={handleChangePassword}
          disabled={changingPassword}
          style={{ marginTop: 16, width: '100%' }}
        >
          {changingPassword ? t('settingsPage.changingPassword') : t('settingsPage.changePasswordButton')}
        </button>
      </div>

      {/* ── PIN Lock ── */}
      <div style={{ marginTop: 32, paddingTop: 24, borderTop: '1px solid var(--separator)' }}>
        <h4 style={{ margin: '0 0 4px' }}>{t('settingsPage.pin.title')}</h4>

        {!pinLock?.enabled ? (
          <p className="helper" style={{ margin: '8px 0 0' }}>{t('settingsPage.pin.notEnabled')}</p>
        ) : (
          <>
            <p className="helper" style={{ margin: '8px 0 16px' }}>
              {pinLock.userHasPin ? t('settingsPage.pin.changeDesc') : t('settingsPage.pin.setDesc')}
            </p>

            <div style={{ marginTop: 12 }}>
              <label>{t('settingsPage.pin.accountPassword')}</label>
              <input
                type="password"
                value={pinPassword}
                onChange={e => { setPinPassword(e.target.value); setPinMessage(null) }}
                placeholder={t('settingsPage.currentPasswordPlaceholder')}
                autoComplete="current-password"
              />
            </div>
            <div style={{ marginTop: 12 }}>
              <label>{t('settingsPage.pin.newPin', { length: pinLock.pinLength })}</label>
              <input
                type="password"
                inputMode="numeric"
                value={newPin}
                onChange={e => { setNewPin(e.target.value.replace(/\D/g, '').slice(0, pinLock.pinLength)); setPinMessage(null) }}
                placeholder={'•'.repeat(pinLock.pinLength)}
                autoComplete="one-time-code"
              />
            </div>
            <div style={{ marginTop: 12 }}>
              <label>{t('settingsPage.pin.confirmPin')}</label>
              <input
                type="password"
                inputMode="numeric"
                value={confirmPin}
                onChange={e => { setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, pinLock.pinLength)); setPinMessage(null) }}
                placeholder={'•'.repeat(pinLock.pinLength)}
                autoComplete="one-time-code"
              />
            </div>

            {pinMessage && (
              <p style={{ margin: '10px 0 0', fontSize: 13, color: pinMessage.ok ? 'var(--success, green)' : 'var(--danger, #e53e3e)' }}>
                {pinMessage.text}
              </p>
            )}

            <button
              className="primary"
              onClick={handleSetPin}
              disabled={settingPin}
              style={{ marginTop: 16, width: '100%' }}
            >
              {settingPin ? t('saving') : pinLock.userHasPin ? t('settingsPage.pin.changeButton') : t('settingsPage.pin.setButton')}
            </button>
          </>
        )}
      </div>

    </div>
  )
}
