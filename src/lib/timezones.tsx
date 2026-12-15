// src/lib/timezones.tsx
// The timezones offered for an account (SuperAdmin → Geo) and for a branch
// (Tenant Admin → Branches). One list, so both pickers offer the same zones.

export const TIMEZONE_GROUPS: { label: string; zones: { value: string; label: string }[] }[] = [
  { label: 'Americas', zones: [
    { value: 'America/New_York', label: 'America/New_York (ET)' },
    { value: 'America/Chicago', label: 'America/Chicago (CT)' },
    { value: 'America/Denver', label: 'America/Denver (MT)' },
    { value: 'America/Phoenix', label: 'America/Phoenix (MT, no DST)' },
    { value: 'America/Los_Angeles', label: 'America/Los_Angeles (PT)' },
    { value: 'America/Toronto', label: 'America/Toronto' },
    { value: 'America/Vancouver', label: 'America/Vancouver' },
    { value: 'America/Mexico_City', label: 'America/Mexico_City' },
    { value: 'America/Sao_Paulo', label: 'America/Sao_Paulo' },
    { value: 'America/Bogota', label: 'America/Bogota' },
  ] },
  { label: 'Europe', zones: [
    { value: 'Europe/London', label: 'Europe/London' },
    { value: 'Europe/Stockholm', label: 'Europe/Stockholm (CET)' },
    { value: 'Europe/Oslo', label: 'Europe/Oslo' },
    { value: 'Europe/Copenhagen', label: 'Europe/Copenhagen' },
    { value: 'Europe/Paris', label: 'Europe/Paris' },
    { value: 'Europe/Berlin', label: 'Europe/Berlin' },
    { value: 'Europe/Amsterdam', label: 'Europe/Amsterdam' },
    { value: 'Europe/Rome', label: 'Europe/Rome' },
    { value: 'Europe/Madrid', label: 'Europe/Madrid' },
    { value: 'Europe/Helsinki', label: 'Europe/Helsinki' },
  ] },
  { label: 'Africa', zones: [
    { value: 'Africa/Accra', label: 'Africa/Accra' },
    { value: 'Africa/Lagos', label: 'Africa/Lagos' },
    { value: 'Africa/Nairobi', label: 'Africa/Nairobi' },
    { value: 'Africa/Cairo', label: 'Africa/Cairo' },
    { value: 'Africa/Johannesburg', label: 'Africa/Johannesburg' },
  ] },
  { label: 'Asia / Pacific', zones: [
    { value: 'Asia/Dubai', label: 'Asia/Dubai' },
    { value: 'Asia/Kolkata', label: 'Asia/Kolkata' },
    { value: 'Asia/Bangkok', label: 'Asia/Bangkok' },
    { value: 'Asia/Singapore', label: 'Asia/Singapore' },
    { value: 'Asia/Tokyo', label: 'Asia/Tokyo' },
    { value: 'Asia/Shanghai', label: 'Asia/Shanghai' },
    { value: 'Australia/Sydney', label: 'Australia/Sydney' },
    { value: 'Pacific/Auckland', label: 'Pacific/Auckland' },
  ] },
]

/** UTC, then the grouped zones, as <option>s for a <select>. */
export function TimezoneOptions() {
  return (
    <>
      <option value="UTC">UTC</option>
      {TIMEZONE_GROUPS.map(g => (
        <optgroup key={g.label} label={g.label}>
          {g.zones.map(z => <option key={z.value} value={z.value}>{z.label}</option>)}
        </optgroup>
      ))}
    </>
  )
}
