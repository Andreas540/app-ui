// netlify/functions/auth-login.mjs
import { effectiveFeaturesFor, withBranchFeatures } from './utils/user-features.mjs'
import { checkMaintenance } from './utils/maintenance.mjs'
import bcrypt from 'bcryptjs'
import { signToken } from './utils/jwt.mjs'
import { logActivity } from './utils/activity-logger.mjs'
import { loadViewableBranches } from './utils/branch-settings.mjs'

const BLOCKED_EMAILS = new Set(['blvpcnd@gmail.com'])

export async function handler(event) {
  // 🔴 FIRST LINE - before any other code
  const maintenanceCheck = checkMaintenance()
  if (maintenanceCheck) return maintenanceCheck
  
  if (event.httpMethod === 'OPTIONS') return cors(200, {})
  if (event.httpMethod === 'POST') return handleLogin(event)
  return cors(405, { error: 'Method not allowed' })
}

async function handleLogin(event) {
  try {
    console.log('=== AUTH LOGIN START ===')
    const { neon } = await import('@neondatabase/serverless')
    const { DATABASE_URL, SUPER_ADMIN_EMAILS } = process.env

    console.log('DATABASE_URL exists:', !!DATABASE_URL)

    if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' })

    // Initialize SQL connection early for logging
    const sql = neon(DATABASE_URL)

    const body = JSON.parse(event.body || '{}')
    const { email, password } = body

    console.log('Login attempt for email:', email)

    if (!email || !password) {
      console.log('Missing email or password')
      return cors(400, { error: 'Email and password required' })
    }

    const emailSearch = email.toLowerCase().trim()

    // HARD BLOCK by email (immediate, no DB dependency)
    if (BLOCKED_EMAILS.has(emailSearch)) {
      console.log('Blocked email attempted login:', emailSearch)
      
      // Log blocked email attempt
      await logActivity({
        sql,
        event,
        action: 'login_blocked_blacklist',
        success: false,
        error: `Blacklisted email: ${emailSearch}`,
        userId: null,
        tenantId: null
      })
      
      return cors(403, { error: 'Login Failed' })
    }

    // Find user by email
    console.log('Searching for email:', emailSearch)

    const users = await sql`
      SELECT
        u.id,
        u.email,
        u.name,
        u.password_hash,
        u.active,
        u.preferred_language,
        u.preferred_locale,
        u.preferred_currency,
        u.preferred_timezone,
        u.default_tenant_id::text as default_tenant_id,
        (u.pin_hash IS NOT NULL) AS user_has_pin
      FROM users u
      WHERE u.email = ${emailSearch}
      LIMIT 1
    `

    console.log('Users found:', users.length)

    if (users.length === 0) {
      console.log('No user found for email:', emailSearch)
      
      // Log failed login attempt - user doesn't exist
      await logActivity({
        sql,
        event,
        action: 'login_failed_user_not_found',
        success: false,
        error: `User not found: ${emailSearch}`,
        userId: null,
        tenantId: null
      })
      
      return cors(401, { error: 'Invalid email or password' })
    }

    const user = users[0]
    console.log('User found:', user.email, 'Active:', user.active)

    // Check if user is active (legacy users table)
    if (!user.active) {
      console.log('User account is disabled (users.active = false)')
      
      await logActivity({
        sql,
        event,
        action: 'login_blocked_disabled',
        success: false,
        error: 'Account disabled (users.active = false)',
        userId: user.id,
        tenantId: null
      })
      
      return cors(403, { error: 'Login Failed' })
    }

    // ALSO block if disabled in app_users
    const disabledRows = await sql`
      SELECT is_disabled
      FROM public.app_users
      WHERE id = ${user.id}::uuid
      LIMIT 1
    `
    if (disabledRows.length > 0 && disabledRows[0]?.is_disabled) {
      console.log('User account is disabled (app_users.is_disabled = true)')
      
      await logActivity({
        sql,
        event,
        action: 'login_blocked_disabled',
        success: false,
        error: 'Account disabled (app_users.is_disabled = true)',
        userId: user.id,
        tenantId: null
      })
      
      return cors(403, { error: 'Login Failed' })
    }

    // Verify password
    console.log('Verifying password...')
    const passwordMatch = await bcrypt.compare(password, user.password_hash)
    console.log('Password match:', passwordMatch)

    if (!passwordMatch) {
      console.log('Password verification failed')
      
      // Log failed login attempt - wrong password
      await logActivity({
        sql,
        event,
        action: 'login_failed',
        success: false,
        error: 'Invalid password',
        userId: user.id,
        tenantId: null
      })
      
      return cors(401, { error: 'Invalid email or password' })
    }

    console.log('Password verified successfully')

    // Logged once it is known which account the person lands in (below): a
    // SuperAdmin or someone with no account is logged under none.
    const logLogin = (tenantId) => logActivity({
      sql,
      event,
      action: 'login_success',
      success: true,
      userId: user.id,
      tenantId
    })

    // Update last login
    await sql`
      UPDATE users 
      SET last_login = NOW() 
      WHERE id = ${user.id}
    `

    // Check if SuperAdmin
    const adminEmails = SUPER_ADMIN_EMAILS ? SUPER_ADMIN_EMAILS.split(',').map(e => e.trim().toLowerCase()) : []
    const isSuperAdmin = adminEmails.includes(emailSearch)

    if (isSuperAdmin) {
      console.log('User is SuperAdmin - no tenant required')
      await logLogin(null)
      
      // Generate JWT token (identity only)
      const token = signToken({ userId: user.id, email: user.email, role: 'super_admin' })

      return cors(200, {
        token,
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: 'super_admin',
          tenantId: null,
          tenantName: null,
          businessType: null,
          features: []
        }
      })
    }

    // Get user's memberships from tenant_memberships (NEW multi-tenant system)
    const memberships = await sql`
      SELECT
        tm.tenant_id::text as tenant_id,
        tm.role,
        tm.features as user_features,
        t.name as tenant_name,
        t.business_type,
        t.features as tenant_features,
        t.default_language as tenant_default_language,
        t.default_currency as tenant_default_currency,
        t.default_timezone as tenant_default_timezone,
        t.ui_config,
        COALESCE(t.pin_lock_enabled, false)  AS pin_lock_enabled,
        COALESCE(t.pin_length, 6)            AS pin_length,
        COALESCE(t.idle_lock_minutes, 15)    AS idle_lock_minutes,
        COALESCE(t.idle_logout_minutes, 90) AS idle_logout_minutes,
        bt.config_defaults as business_type_config
      FROM tenant_memberships tm
      JOIN tenants t ON t.id = tm.tenant_id
      LEFT JOIN business_types bt ON bt.id = t.business_type
      WHERE tm.user_id = ${user.id}::uuid
      ORDER BY tm.created_at ASC
    `

    console.log('Memberships found:', memberships.length)

    if (memberships.length === 0) {
      console.log('User has no tenant memberships')
      await logLogin(null)
      return cors(403, { error: 'No tenant access. Contact administrator.' })
    }

    // Use saved default tenant if set and still accessible, otherwise first alphabetically
    const primaryMembership =
      (user.default_tenant_id && memberships.find(m => m.tenant_id === user.default_tenant_id))
      || memberships[0]
    await logLogin(primaryMembership.tenant_id)
    const tenantFeatures = primaryMembership.tenant_features || []
    const userFeatures = primaryMembership.user_features
    const effectiveFeatures = effectiveFeaturesFor(tenantFeatures, userFeatures, primaryMembership.role)

    console.log('Primary tenant:', primaryMembership.tenant_name)

    // Features per branch (db/111): each branch's, and overall the union over them.
    const { branches, features: branchAwareFeatures } = withBranchFeatures({
      branches: await loadViewableBranches(sql, { tenantId: primaryMembership.tenant_id, userId: user.id }),
      tenantFeatures, role: primaryMembership.role, accountFeatures: effectiveFeatures,
    })

    // Generate JWT token (identity only - tenant comes from DB memberships)
    const token = signToken({ userId: user.id, email: user.email })

    // Return user info and token
    return cors(200, {
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: primaryMembership.role,
        tenantId: primaryMembership.tenant_id,
        tenantName: primaryMembership.tenant_name,
        businessType: primaryMembership.business_type,
        businessTypeConfig: primaryMembership.business_type_config || {},
        features: branchAwareFeatures,
        preferred_language: user.preferred_language,
        preferred_locale: user.preferred_locale,
        preferred_currency: user.preferred_currency,
        preferred_timezone: user.preferred_timezone,
        tenant_default_language: primaryMembership.tenant_default_language,
        tenant_default_currency: primaryMembership.tenant_default_currency,
        tenant_default_timezone: primaryMembership.tenant_default_timezone,
        uiConfig: primaryMembership.ui_config || {},
        branches,
      },
      pinLock: {
        enabled: !!primaryMembership.pin_lock_enabled,
        pinLength: Number(primaryMembership.pin_length) || 6,
        idleLockMinutes: Number(primaryMembership.idle_lock_minutes) || 15,
        // Session idle logout. Carried in this object because it is the config
        // channel that already reaches the client; it is not a PIN setting.
        idleLogoutMinutes: Number(primaryMembership.idle_logout_minutes) || 90,
        userHasPin: !!user.user_has_pin,
      },
      // Also return all memberships for multi-tenant switching
      memberships: memberships.map(m => ({
        tenantId: m.tenant_id,
        tenantName: m.tenant_name,
        role: m.role
      }))
    })
  } catch (e) {
    console.error('Login error:', e)
    return cors(500, { error: 'Login failed', details: String(e?.message || e) })
  }
}

function cors(status, body) {
  return {
    statusCode: status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization'
    },
    body: JSON.stringify(body)
  }
}