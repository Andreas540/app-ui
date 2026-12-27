// src/pages/SuperAdminMergeTab.tsx
// SuperAdmin → Merge accounts: merge one account into another as a branch of it
// (branch model, db/117, netlify/functions/account-merge.mjs). The only way a merge
// runs: pick the two accounts, read the comparison, decide what it asks, tick the
// acknowledgements, type the merged-in account's name, and confirm. The database
// proves the receiving account's existing records unchanged and undoes the whole
// merge otherwise. English only, like the other SuperAdmin tools.

import { useEffect, useMemo, useState } from 'react'
import { getAuthHeaders } from '../lib/api'
import { API_BASE } from '../lib/apiBase'
import { notifyAccountsChanged } from '../lib/accountEvents'

interface Account { id: string; name: string; business_type: string; merged_into: string | null; merged_into_name: string | null; branches: number }
interface Branch { id: string; name: string; prefix: string | null; name_taken?: boolean }

async function call(method: 'GET' | 'POST', query: string, body?: object) {
  const res = await fetch(`${API_BASE}/.netlify/functions/account-merge${query}`, {
    method,
    headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || String(res.status))
  return data
}

const SAME = (a: any, b: any) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

// Plain names for the settings that matter most; anything else shows its path.
const SETTING_NAMES: Record<string, string> = {
  inventoryMode: 'Inventory mode',
  inventoryEarlyRemoval: 'Early removal from inventory',
  'labels.customer': 'Word for customer', 'labels.customers': 'Word for customers',
  'labels.order': 'Word for order', 'labels.orders': 'Word for orders',
  'labels.directLabel': 'Name for direct customers',
  'ui.revenueByPaymentDate': 'Revenue counted by payment date',
  'ui.excludeOrdersFromRevenue': 'Orders left out of revenue',
  'ui.excludePartnerShareOrderRows': 'Partner share rows left out',
  'ui.dashboardCards': 'Dashboard cards',
  'ui.timePagesLayout': 'Time pages layout',
  'payments.showOrderSelection': 'Payment can be tied to an order',
  'payments.visibleCustomerPaymentTypes': 'Customer payment types',
  'payments.visiblePartnerPaymentTypes': 'Partner payment types',
  'payments.visibleSupplierPaymentTypes': 'Supplier payment types',
  'payments.showPartnerTransfer': 'Partner transfers',
}
function settingLabel(path: string) { return SETTING_NAMES[path] ?? path.split('.').join(' › ') }
function settingValue(v: unknown): string {
  if (v === null || v === undefined) return 'not set (default)'
  if (typeof v === 'boolean') return v ? 'on' : 'off'
  if (Array.isArray(v)) return v.length ? v.map(x => typeof x === 'object' ? JSON.stringify(x) : String(x)).join(', ') : 'none'
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

export default function SuperAdminMergeTab() {
  const [accounts, setAccounts] = useState<Account[]>([])
  const [history, setHistory] = useState<any[]>([])
  const [fromId, setFromId] = useState('')
  const [intoId, setIntoId] = useState('')
  const [preview, setPreview] = useState<any>(null)
  const [previewErr, setPreviewErr] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const [fromNames, setFromNames] = useState<Record<string, string>>({})
  const [fromPrefixes, setFromPrefixes] = useState<Record<string, string>>({})
  const [intoPrefixes, setIntoPrefixes] = useState<Record<string, string>>({})
  const [codeSuffix, setCodeSuffix] = useState('')
  const [products, setProducts] = useState<'move' | 'leave'>('move')
  const [ackPowerBi, setAckPowerBi] = useState(false)
  const [ackSnapshot, setAckSnapshot] = useState(false)
  const [ackSettings, setAckSettings] = useState(false)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)

  async function load() {
    try {
      const [a, h] = await Promise.all([call('GET', '?action=accounts'), call('GET', '?action=history').catch(() => ({ merges: [] }))])
      setAccounts(a.accounts || [])
      setHistory(h.merges || [])
    } catch (e: any) { setPreviewErr(e.message) }
  }
  useEffect(() => { load() }, [])

  const open = accounts.filter(a => !a.merged_into)

  useEffect(() => {
    setPreview(null); setPreviewErr(null); setResult(null)
    setFromNames({}); setFromPrefixes({}); setIntoPrefixes({}); setCodeSuffix(''); setProducts('move')
    setAckPowerBi(false); setAckSnapshot(false); setAckSettings(false); setTyped('')
    if (!fromId || !intoId || fromId === intoId) return
    setLoading(true)
    call('GET', `?action=preview&from=${fromId}&into=${intoId}`)
      .then(d => {
        const p = d.preview
        setPreview(p)
        setFromNames(Object.fromEntries(p.from_branches.map((b: Branch) => [b.id, b.name])))
        setFromPrefixes(Object.fromEntries(p.from_branches.map((b: Branch) => [b.id, b.prefix ?? ''])))
        setIntoPrefixes(Object.fromEntries(p.into_branches.map((b: Branch) => [b.id, b.prefix ?? ''])))
      })
      .catch(e => setPreviewErr(e.message))
      .finally(() => setLoading(false))
  }, [fromId, intoId])

  const p = preview
  const settingsDiff: { path: string; from: unknown; into: unknown }[] = p?.settings_diff ?? []
  const blocking = p ? Object.entries(p.clashes.blocking).filter(([, n]) => Number(n) > 0) : []
  const settingsDiffer = p ? [
    !SAME(p.from.business_type, p.into.business_type) && `Business type: ${p.from.business_type} → ${p.into.business_type}`,
    !SAME(p.from.currency, p.into.currency) && `Currency: ${p.from.currency} → ${p.into.currency}`,
    !SAME(p.from.language, p.into.language) && `Language: ${p.from.language} → ${p.into.language}`,
    !SAME(p.from.locale, p.into.locale) && `Locale: ${p.from.locale} → ${p.into.locale}`,
    !SAME(p.from.pin_lock, p.into.pin_lock) && `PIN lock: ${p.from.pin_lock} → ${p.into.pin_lock}`,
    !SAME(p.from.idle_logout, p.into.idle_logout) && `Idle logout: ${p.from.idle_logout} → ${p.into.idle_logout}`,
    p.features_only_from.length > 0 && `Modules only the merged-in account has (its users lose these pages unless switched on in the receiving account first): ${p.features_only_from.join(', ')}`,
  ].filter(Boolean) as string[] : []

  const branchNamesOk = p ? p.from_branches.every((b: Branch) => {
    const n = (fromNames[b.id] ?? '').trim()
    return n !== '' && !p.into_branches.some((x: Branch) => x.name === n)
  }) : false
  const prefixes = p ? [
    ...p.into_branches.map((b: Branch) => (intoPrefixes[b.id] ?? '').trim().toUpperCase()),
    ...p.from_branches.map((b: Branch) => (fromPrefixes[b.id] ?? '').trim().toUpperCase()),
  ].filter(Boolean) : []
  const prefixesOk = prefixes.every(x => /^[A-Z0-9]{1,3}$/.test(x)) && new Set(prefixes).size === prefixes.length
  // What the merge adds to clashing employee codes and PO numbers: as typed, else the
  // merged-in branch's prefix, else B2 (same order as account_merge).
  const firstFrom = p?.from_branches?.[0]
  const suffixDefault = ((firstFrom && (fromPrefixes[firstFrom.id] ?? '').trim()) || (firstFrom?.prefix ?? '').trim() || 'B2').toUpperCase()
  const suffix = codeSuffix.trim() || suffixDefault
  const suffixOk = /^[A-Z0-9]{1,5}$/.test(suffix)
  const hasCodeClash = !!p && (p.clashes.employee_codes.length > 0 || p.clashes.po_numbers.length > 0)
  const fromName = p?.from?.name ?? ''
  const canMerge = !!p && blocking.length === 0 && branchNamesOk && prefixesOk && suffixOk && ackPowerBi && ackSnapshot
    && (settingsDiffer.length === 0 || ackSettings) && typed === fromName && !busy
    && !(products === 'leave' && Number(p.products.referenced) > 0)

  async function merge() {
    setBusy(true); setResult(null)
    try {
      const d = await call('POST', '', {
        action: 'merge', from: fromId, into: intoId, confirm_name: typed,
        options: { from_names: fromNames, from_prefixes: fromPrefixes, into_prefixes: intoPrefixes, code_suffix: codeSuffix.trim(), products },
      })
      const branchesText = (d.report.branches || []).map((b: any) => `${b.name}: ${b.prefix ? `prefix ${b.prefix}` : 'no prefix'}`).join(', ')
      setResult({ ok: true, text: `Merged. ${d.report.rows_checked} records checked unchanged; checks before ${d.report.checks_before}, after ${d.report.checks_after}. Merged-in branches: ${branchesText}.` })
      setFromId(''); setIntoId('')
      await load()
      notifyAccountsChanged()
    } catch (e: any) {
      setResult({ ok: false, text: e.message === 'CONFIRM_NAME_MISMATCH' ? 'The typed name does not match.' : `Nothing was merged: ${e.message}` })
    } finally {
      setBusy(false)
    }
  }

  const counts = useMemo(() => p ? Object.entries(p.counts as Record<string, number>).sort((a, b) => a[0].localeCompare(b[0])) : [], [p])

  return (
    <div className="card merge-tab">
      <h3 style={{ marginTop: 0 }}>Merge accounts</h3>
      <p className="helper">
        Merges one account into another as a branch of it, intact. Nothing happens until you confirm at the bottom.
        The receiving account's existing records are proven unchanged, or nothing is kept.
      </p>

      <div className="merge-tab__pick">
        <label>
          <span>Merge this account</span>
          <select value={fromId} onChange={e => setFromId(e.target.value)}>
            <option value="">Choose account</option>
            {open.filter(a => a.id !== intoId).map(a => <option key={a.id} value={a.id}>{a.name} ({a.business_type})</option>)}
          </select>
        </label>
        <label>
          <span>into this account</span>
          <select value={intoId} onChange={e => setIntoId(e.target.value)}>
            <option value="">Choose account</option>
            {open.filter(a => a.id !== fromId).map(a => <option key={a.id} value={a.id}>{a.name} ({a.business_type})</option>)}
          </select>
        </label>
      </div>

      {loading && <p className="helper">Comparing…</p>}
      {previewErr && <p className="merge-tab__bad">{previewErr}</p>}

      {p && (
        <>
          <h4>1. Comparison</h4>
          {settingsDiffer.length === 0 && settingsDiff.length === 0 && (
            <p className="merge-tab__ok">Business type, currency, language, locale, modules and account settings match.</p>
          )}
          {settingsDiffer.length > 0 && <ul className="merge-tab__list merge-tab__warn">{settingsDiffer.map(x => <li key={x}>{x}</li>)}</ul>}
          {/* Account settings side by side: the receiving account's apply after the merge. */}
          {settingsDiff.length > 0 && (<>
            <p className="helper" style={{ margin: 0 }}>Account settings that differ. After the merge {p.into.name}'s apply to every branch; {fromName}'s are no longer used.</p>
            <div className="merge-tab__diff">
              <div className="merge-tab__diff-head"><span>Setting</span><span>{fromName}</span><span>{p.into.name} (applies)</span></div>
              {settingsDiff.map(d => (
                <div key={d.path} className="merge-tab__diff-row">
                  <span>{settingLabel(d.path)}</span><span>{settingValue(d.from)}</span><span>{settingValue(d.into)}</span>
                </div>
              ))}
            </div>
          </>)}
          {blocking.length > 0 && (
            <p className="merge-tab__bad">
              Blocked: the same outside system is linked to both accounts ({blocking.map(([k, n]) => `${k}: ${n}`).join(', ')}). Disconnect it from one first.
            </p>
          )}
          {Number(p.checks_now) > 0 && <p className="merge-tab__warn">The nightly checks already report {p.checks_now} problem(s). The merge will not make them worse, but look at them first.</p>}

          <h4>2. What moves ({fromName} → {p.into.name})</h4>
          <div className="merge-tab__counts">
            {counts.map(([k, n]) => <div key={k}><span>{k}</span><b>{n}</b></div>)}
          </div>
          {Object.keys(p.staying).length > 0 && (
            <p className="helper">Stays with the old account (account-level): {Object.entries(p.staying).map(([k, n]) => `${k} (${n})`).join(', ')}.</p>
          )}
          {/* Only when the merged-in account has an integration of its own. */}
          {p.integrations?.from?.length > 0 && (
            <p className="merge-tab__warn">
              {fromName} has {p.integrations.from.join(', ')} set up. Integrations are one per account and {p.into.name}'s are kept:{' '}
              {p.integrations.from.map((n: string) => p.integrations.into.includes(n)
                ? `${n}: the merged branch uses ${p.into.name}'s setup`
                : `${n}: ${p.into.name} has none, so the merged branch has no ${n} until it is set up in ${p.into.name}`).join('; ')}.
              {' '}{fromName}'s own setup stays with the old account and is no longer used.
            </p>
          )}

          <h4>3. Clashes, fixed on the merged-in side only</h4>
          <ul className="merge-tab__list">
            <li>Employee codes {p.into.name} already uses: {p.clashes.employee_codes.length ? `${fromName}'s ${p.clashes.employee_codes.map((c: string) => `${c} becomes ${c}-${suffix}`).join(', ')}` : 'none'}</li>
            <li>Job titles joined by name: {p.clashes.job_titles_joined.length ? p.clashes.job_titles_joined.join(', ') : 'none'}</li>
            <li>Partners renamed "(…{fromName})": {p.clashes.partners.length ? p.clashes.partners.join(', ') : 'none'}</li>
            <li>Suppliers renamed "(…{fromName})": {p.clashes.suppliers.length ? p.clashes.suppliers.join(', ') : 'none'}</li>
            <li>PO numbers {p.into.name} already uses: {p.clashes.po_numbers.length ? `${fromName}'s ${p.clashes.po_numbers.map((c: string) => `${c} becomes ${c}-${suffix}`).join(', ')}` : 'none'}</li>
            <li>Product categories joined: {p.clashes.categories_joined}</li>
          </ul>
          {hasCodeClash && (
            <div className="merge-tab__branch merge-tab__branch--suffix">
              <span>Ending for {fromName}'s clashing codes</span>
              <input className="branch-prefix__input" placeholder={suffixDefault} maxLength={5} value={codeSuffix}
                onChange={e => setCodeSuffix(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} />
            </div>
          )}
          {hasCodeClash && (() => {
            const kinds = [p.clashes.employee_codes.length > 0 && 'employee codes', p.clashes.po_numbers.length > 0 && 'PO numbers'].filter(Boolean).join(' and ')
            const ex = p.clashes.employee_codes[0] ?? p.clashes.po_numbers[0]
            const fromPrefix = suffixDefault !== 'B2' || (firstFrom?.prefix ?? '').trim().toUpperCase() === 'B2'
            return (
              <p className="helper">
                {p.into.name} already uses some of {fromName}'s {kinds} (listed above), and an account can't have the same code twice.
                {' '}{fromName}'s copies get the ending typed in this box: with <b>{suffix}</b>, {fromName}'s <b>{ex}</b> becomes <b>{ex}-{suffix}</b>.
                {' '}{p.into.name}'s codes don't change, and employees still sign in with their links.
                {p.clashes.employee_codes.length > 0 && <>{' '}{fromName}'s branch keeps this ending for its new employees too (Admin → Branches → Employee code ending).</>}
                {!codeSuffix.trim() && <>{' '}The box is empty, so <b>{suffixDefault}</b> is used ({fromPrefix ? `${fromName}'s order-number prefix in section 4` : 'the standard ending'}).</>}
              </p>
            )
          })()}
          {!suffixOk && <p className="merge-tab__bad">The suffix must be 1–5 letters or digits.</p>}

          <h4>4. Branches and order-number prefixes</h4>
          <p className="helper">Every branch gets its own order-number prefix. The receiving branches' stored numbers never change; leave a prefix empty to keep that branch's numbers shown as today.</p>
          {p.from_branches.map((b: Branch) => (
            <div key={b.id} className="merge-tab__branch">
              <span>Merged-in branch</span>
              <input value={fromNames[b.id] ?? ''} onChange={e => setFromNames(m => ({ ...m, [b.id]: e.target.value }))} />
              <input className="branch-prefix__input" placeholder="prefix" maxLength={3} value={fromPrefixes[b.id] ?? ''}
                onChange={e => setFromPrefixes(m => ({ ...m, [b.id]: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') }))} />
              {p.into_branches.some((x: Branch) => x.name === (fromNames[b.id] ?? '').trim()) && <span className="merge-tab__bad">name taken</span>}
              {!(fromPrefixes[b.id] ?? '').trim() && <span className="merge-tab__bad">no prefix: its orders show plain numbers</span>}
            </div>
          ))}
          {/* What each merged-in branch keeps as its own (where it differs from the receiving account). */}
          {p.from_branches.map((b: Branch) => {
            const kept: string[] = p.carried?.[b.id] ?? []
            const name = (fromNames[b.id] ?? '').trim() || b.name
            return (
              <p key={`kept-${b.id}`} className="helper" style={{ margin: 0 }}>
                {kept.length
                  ? `${name} keeps its own ${kept.join('; ')}. Everything else follows ${p.into.name}.`
                  : `${name} follows ${p.into.name}'s theme, time zone, breaks and sorts (they are the same).`}
              </p>
            )
          })}
          {p.into_branches.map((b: Branch) => (
            <div key={b.id} className="merge-tab__branch">
              <span>Receiving branch</span>
              <input value={b.name} disabled />
              <input className="branch-prefix__input" placeholder="none" maxLength={3} value={intoPrefixes[b.id] ?? ''}
                onChange={e => setIntoPrefixes(m => ({ ...m, [b.id]: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') }))} />
            </div>
          ))}
          {!prefixesOk && <p className="merge-tab__bad">Prefixes must be 1–3 letters or digits, each different.</p>}

          <h4>5. Products</h4>
          <p className="helper">{p.products.count} product(s); {p.products.referenced} used by its orders, stock or prices.</p>
          <div className="seg-bar">
            <button type="button" className={products === 'move' ? 'seg active' : 'seg'} onClick={() => setProducts('move')}>Bring them along</button>
            <button type="button" className={products === 'leave' ? 'seg active' : 'seg'} disabled={Number(p.products.referenced) > 0}
              onClick={() => setProducts('leave')}>Leave them behind</button>
          </div>

          <h4>6. People</h4>
          <ul className="merge-tab__list">
            {p.users.map((u: any) => (
              <li key={u.id}>
                <b>{u.name}</b> ({u.role === 'tenant_admin' ? 'Account Admin' : 'user'}):{' '}
                {/* An account admin stays an account admin (2026-12-22). */}
                {u.in_into
                  ? u.into_role === 'tenant_admin'
                    ? `already Account Admin of ${p.into.name} (sees every branch); keeps that.`
                    : u.role === 'tenant_admin'
                      ? `already a user of ${p.into.name}; becomes Account Admin of ${p.into.name} (sees every branch).`
                      : `already a user of ${p.into.name}; keeps that, and gets the merged branch with their current features.`
                  : u.role === 'tenant_admin'
                    ? `becomes Account Admin of ${p.into.name} (sees every branch).`
                    : `becomes a user of ${p.into.name} with access to the merged branch only, with their current features.`}
              </li>
            ))}
            {(p.receiving_pinned || []).map((name: string) => (
              <li key={`pin-${name}`}>
                <b>{name}</b> (user, {p.into.name} only): stays limited to {p.into.name}'s {p.into_branches.length === 1 ? 'branch' : 'branches'}; does not see {fromName}.
              </li>
            ))}
            {p.users.length === 0 && !(p.receiving_pinned || []).length && <li>No users.</li>}
          </ul>
          <p className="helper">Employee links made before the merge keep working.</p>

          <h4>7. Confirm</h4>
          <label className="merge-tab__ack">
            <input type="checkbox" checked={ackPowerBi} onChange={e => setAckPowerBi(e.target.checked)} />
            <span>Reports that read {p.into.name} as one account (for example Power BI) will include {fromName}'s data after the merge, unless they filter by branch.</span>
          </label>
          {settingsDiffer.length > 0 && (
            <label className="merge-tab__ack">
              <input type="checkbox" checked={ackSettings} onChange={e => setAckSettings(e.target.checked)} />
              <span>I have read the differences under Comparison; {p.into.name}'s account settings will apply.</span>
            </label>
          )}
          <label className="merge-tab__ack">
            <input type="checkbox" checked={ackSnapshot} onChange={e => setAckSnapshot(e.target.checked)} />
            <span>A database snapshot was taken just before this (Neon), so the whole database can be restored to this minute.</span>
          </label>
          <label className="merge-tab__type">
            <span>Type <b>{fromName}</b> to confirm</span>
            <input value={typed} onChange={e => setTyped(e.target.value)} autoComplete="off" />
          </label>
          <button className="primary merge-tab__go" disabled={!canMerge} onClick={merge}>
            {busy ? 'Merging…' : `Merge ${fromName} into ${p.into.name}`}
          </button>
        </>
      )}

      {result && <p className={result.ok ? 'merge-tab__ok' : 'merge-tab__bad'}>{result.text}</p>}

      {history.length > 0 && (
        <>
          <h4>Merges done</h4>
          <ul className="merge-tab__list">
            {history.map(h => <li key={h.id}>{String(h.merged_at).slice(0, 16).replace('T', ' ')}: {h.from_name} → {h.into_name}, by {h.merged_by_name}</li>)}
          </ul>
        </>
      )}
    </div>
  )
}
