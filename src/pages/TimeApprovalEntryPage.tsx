// src/pages/TimeApprovalEntryPage.tsx
// Time Approval with Time Entry beneath it, as two expandable cards on one page.
// Served at /time-approval when Tenant Admin > Employees > Other is set to one page
// (see isTimePagesCombined). Both pages are reused unchanged in their section mode.
import { useState } from 'react'
import TimeApproval from './TimeApproval'
import TimeEntry from './TimeEntry'

export default function TimeApprovalEntryPage() {
  // Bumped by a save or delete in Time Entry, so the approval list above shows it
  // without pressing refresh.
  const [reloadSignal, setReloadSignal] = useState(0)

  return (
    <>
      <TimeApproval section reloadSignal={reloadSignal} />
      <div style={{ marginTop: 12 }}>
        <TimeEntry section onChanged={() => setReloadSignal(n => n + 1)} />
      </div>
    </>
  )
}
