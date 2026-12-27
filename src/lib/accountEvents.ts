// src/lib/accountEvents.ts
// "The account or user lists changed": a user created, removed, (de)activated or
// moved between accounts, an account created or merged. Lists shown elsewhere on
// the page listen and reload (the SuperAdmin account/user switcher), so a change
// shows at once without a page refresh (Andreas, 2026-12-27: never make the user
// refresh after a change when it can be avoided).

export const ACCOUNTS_CHANGED_EVENT = 'accounts-changed'

export function notifyAccountsChanged() {
  window.dispatchEvent(new Event(ACCOUNTS_CHANGED_EVENT))
}
