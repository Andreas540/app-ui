import type { FeatureId, ModuleId } from './features'
import { AVAILABLE_FEATURES } from './features'
import { NAV_ITEMS, NAV_SECTIONS } from './navItems'

export interface ModuleDef {
  id: ModuleId
  name: string
  pricePerUser: number
  description: string
  alwaysIncluded: boolean
  features: FeatureId[]
}

const ALL_FEATURES = Object.values(AVAILABLE_FEATURES)
const NAV_ORDER = new Map(NAV_ITEMS.map((n, i) => [n.id, i]))

function featuresForModule(moduleId: ModuleId): FeatureId[] {
  return ALL_FEATURES
    .filter(f => f.module === moduleId)
    .sort((a, b) => (NAV_ORDER.get(a.id) ?? 999) - (NAV_ORDER.get(b.id) ?? 999))
    .map(f => f.id) as FeatureId[]
}

const MODULE_LIST: ModuleDef[] = [
  {
    id: 'general',
    name: 'Search',
    pricePerUser: 0,
    description: 'Search across customers, orders, products, supply orders and costs',
    alwaysIncluded: true,
    features: featuresForModule('general'),
  },
  {
    id: 'sales',
    name: 'Sales & Cash Flow',
    pricePerUser: 9.99,
    description: 'Orders, payments, invoices, customers and products',
    alwaysIncluded: false,
    features: featuresForModule('sales'),
  },
  {
    id: 'cash-management',
    name: 'Cash Management',
    pricePerUser: 9.99,
    description: 'Per-user cash in/out tracking with weekly balance overview',
    alwaysIncluded: false,
    features: featuresForModule('cash-management'),
  },
  {
    id: 'reports',
    name: 'Reports',
    pricePerUser: 9.99,
    description: 'Financial reports and analytics',
    alwaysIncluded: false,
    features: featuresForModule('reports'),
  },
  {
    id: 'supply-chain',
    name: 'Supply Chain',
    pricePerUser: 9.99,
    description: 'Suppliers, warehouse, production and inventory',
    alwaysIncluded: false,
    features: featuresForModule('supply-chain'),
  },
  {
    id: 'labor',
    name: 'Employee Management',
    pricePerUser: 9.99,
    description: 'Employees, time entry and time approval',
    alwaysIncluded: false,
    features: featuresForModule('labor'),
  },
  {
    id: 'booking',
    name: 'Bookings',
    pricePerUser: 9.99,
    description: 'Booking management, client records, payment tracking and SMS reminders',
    alwaysIncluded: false,
    features: featuresForModule('booking'),
  },
  {
    id: 'pos',
    name: 'POS',
    pricePerUser: 9.99,
    description: 'Point of sale — quick sales terminal for walk-in customers',
    alwaysIncluded: false,
    features: featuresForModule('pos'),
  },
  {
    id: 'admin',
    name: 'Administration',
    pricePerUser: 0,
    description: 'Account admin, settings and contact',
    alwaysIncluded: true,
    features: featuresForModule('admin'),
  },
]

// Modules in the menu's order (NAV_SECTIONS: POS first, Admin last), so every
// permission list (Tenant Admin users, SuperAdmin accounts and subscriptions) reads
// like the menu. A module sits where its pages' menu section is; a module of only
// 'top' pages (Search) comes first, as Search heads the menu.
const SECTION_ORDER = new Map<string, number>(NAV_SECTIONS.map((s, i) => [s.id, i]))
function moduleRank(m: ModuleDef): number {
  const sections = m.features
    .map(f => NAV_ITEMS.find(n => n.id === f)?.section)
    .filter((s): s is NonNullable<typeof s> => !!s)
  if (sections.length && sections.every(s => s === 'top')) return -1
  return Math.min(...sections.filter(s => s !== 'top').map(s => SECTION_ORDER.get(s) ?? 999), 999)
}
export const MODULES: ModuleDef[] = [...MODULE_LIST].sort((a, b) => moduleRank(a) - moduleRank(b))

export function getModule(id: ModuleId): ModuleDef | undefined {
  return MODULES.find(m => m.id === id)
}

export function getPaidModules(): ModuleDef[] {
  return MODULES.filter(m => !m.alwaysIncluded)
}