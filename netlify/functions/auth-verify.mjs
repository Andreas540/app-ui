// netlify/functions/auth-verify.mjs
import { effectiveFeaturesFor, withBranchFeatures } from './utils/user-features.mjs'
import { checkMaintenance } from './utils/maintenance.mjs'
import { signToken, verifyToken } from './utils/jwt.mjs'
import { logActivity } from './utils/activity-logger.mjs'
import { loadViewableBranches } from './utils/branch-settings.mjs'

export async function handler(event) {
  // 🔴 FIRST LINE - before any other code
  const maintenanceCheck = checkMaintenance()
  if (maintenanceCheck) return maintenanceCheck

  if (event.httpMethod === 'OPTIONS') return cors(200, {})
  if (event.httpMethod === 'POST') return handleVerify(event)
  return cors(405, { error: 'Method not allowed' })
}

async function handleVerify(event) {
  try {
    const { neon } = await import('@neondatabase/serverless')
    const { DATABASE_URL, SUPER_ADMIN_EMAILS } = process.env

    if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' })

    const body = JSON.parse(event.body || '{}')
    const { token } = body

    if (!token) {
      return cors(400, { error: 'Token required' })
    }

    // Verify JWT token
    let decoded
    try {
      decoded = verifyToken(token)
    } catch (err) {
      if (err.name === 'TokenExpiredError') {
        return cors(401, { error: 'Token expired' })
      }
      return cors(401, { error: 'Invalid token' })
    }

    const sql = neon(DATABASE_URL)

    // Check if user is SuperAdmin
    const adminEmails = SUPER_ADMIN_EMAILS ? SUPER_ADMIN_EMAILS.split(',').map(e => e.trim().toLowerCase()) : []
    const userEmail = (decoded.email || '').toLowerCase().trim()
    const isSuperAdmin = adminEmails.includes(userEmail)

    console.log('🔵 auth-verify: user:', userEmail, 'isSuperAdmin:', isSuperAdmin)

    // Check for active tenant/user from headers (for tenant/user switching)
    const activeTenantId =
      event.headers['x-active-tenant'] ||
      event.headers['X-Active-Tenant'] ||
      null

    const activeUserId =
      event.headers['x-active-user'] ||
      event.headers['X-Active-User'] ||
      null

    // SUPERADMIN HANDLING
    if (isSuperAdmin) {
      console.log('🟢 SuperAdmin verification, activeTenantId:', activeTenantId, 'activeUserId:', activeUserId)

      // SuperAdmin with specific tenant AND specific user (user impersonation)
      if (activeTenantId && activeUserId) {
        const rows = await sql`
          SELECT
            u.id, u.email, u.name, u.access_level, u.active,
            u.preferred_language, u.preferred_locale, u.preferred_currency, u.preferred_timezone,
            tm.role, tm.features as user_features,
            t.id::text as tenant_id, t.name as tenant_name, t.app_name as tenant_app_name, t.business_type,
            t.features as tenant_features,
            t.default_language as tenant_default_language,
            t.default_locale as tenant_default_locale,
            t.available_languages as tenant_available_languages,
            t.default_currency as tenant_default_currency,
            t.default_timezone as tenant_default_timezone,
            t.ui_config,
            COALESCE(t.pin_lock_enabled, false)  AS pin_lock_enabled,
            COALESCE(t.pin_length, 6)            AS pin_length,
            COALESCE(t.idle_lock_minutes, 15)    AS idle_lock_minutes,
            COALESCE(t.idle_logout_minutes, 90) AS idle_logout_minutes,
            bt.config_defaults as business_type_config
          FROM tenant_memberships tm
          JOIN users u ON u.id = tm.user_id
          JOIN tenants t ON t.id = tm.tenant_id
          LEFT JOIN business_types bt ON bt.id = t.business_type
          WHERE tm.user_id = ${activeUserId}::uuid
            AND tm.tenant_id = ${activeTenantId}::uuid
          LIMIT 1
        `

        if (rows.length === 0) {
          return cors(403, { error: 'User not found in tenant' })
        }

        const r = rows[0]
        const tenantFeatures = r.tenant_features || []
        const userFeatures = r.user_features !== null ? r.user_features : null
        const effectiveFeatures = effectiveFeaturesFor(tenantFeatures, userFeatures, r.role)

        console.log('🟢 SuperAdmin impersonating user:', r.name, 'in tenant:', r.tenant_name)

        // Get SuperAdmin's own identity (name/email stay as SuperAdmin)
        const admins = await sql`
          SELECT id, email, name, (pin_hash IS NOT NULL) AS user_has_pin
          FROM users WHERE id = ${decoded.userId} LIMIT 1
        `
        const admin = admins[0]
        // The impersonated user's branches, so the SuperAdmin sees what they see.
        // Features per branch (db/111): each branch's, and overall the union over them.
        const { branches, features: branchAwareFeatures } = withBranchFeatures({
          branches: await loadViewableBranches(sql, { tenantId: r.tenant_id, userId: r.id }),
          tenantFeatures, role: r.role, accountFeatures: effectiveFeatures,
        })

        await logActivity({ sql, event, action: 'verify_token', success: true, userId: admin.id, tenantId: r.tenant_id })

        return cors(200, {
          valid: true,
          token: signToken({ userId: admin.id, email: admin.email, role: 'super_admin' }),
          user: {
            id: admin.id,
            email: admin.email,
            name: admin.name,
            role: 'super_admin',
            accessLevel: r.access_level,
            tenantId: r.tenant_id,
            tenantName: r.tenant_name,
            // The header shows the app name, as members see it via user-tenants.
            tenantDisplayName: r.tenant_app_name || r.tenant_name,
            businessType: r.business_type,
            businessTypeConfig: r.business_type_config || {},
            features: branchAwareFeatures,
            preferred_language: r.preferred_language,
            preferred_locale: r.preferred_locale,
            preferred_currency: r.preferred_currency,
            preferred_timezone: r.preferred_timezone,
            tenant_default_language: r.tenant_default_language,
            tenant_default_locale: r.tenant_default_locale,
            tenant_available_languages: r.tenant_available_languages,
            tenant_default_currency: r.tenant_default_currency,
            tenant_default_timezone: r.tenant_default_timezone,
            uiConfig: r.ui_config || {},
            branches,
            impersonatingUser: { id: r.id, name: r.name, email: r.email, role: r.role },
          },
          // The impersonated tenant's real policy, not a placeholder — Tenant Admin reads
          // this back to populate the PIN Lock form. userHasPin is the SuperAdmin's own
          // PIN, since they are the one who would enter it.
          pinLock: {
            enabled: !!r.pin_lock_enabled,
            pinLength: Number(r.pin_length) || 6,
            idleLockMinutes: Number(r.idle_lock_minutes) || 15,
            idleLogoutMinutes: Number(r.idle_logout_minutes) || 90,
            userHasPin: !!admin.user_has_pin,
            enforced: false,
          },
        })
      }

      // SuperAdmin with specific tenant (tenant view, admin-level access)
      if (activeTenantId) {
        const tenantRows = await sql`
          SELECT
            t.id::text as tenant_id,
            t.name as tenant_name,
            t.app_name as tenant_app_name,
            t.business_type,
            t.features as tenant_features,
            t.default_language as tenant_default_language,
            t.default_locale as tenant_default_locale,
            t.available_languages as tenant_available_languages,
            t.default_currency as tenant_default_currency,
            t.default_timezone as tenant_default_timezone,
            t.ui_config,
            COALESCE(t.pin_lock_enabled, false)  AS pin_lock_enabled,
            COALESCE(t.pin_length, 6)            AS pin_length,
            COALESCE(t.idle_lock_minutes, 15)    AS idle_lock_minutes,
            COALESCE(t.idle_logout_minutes, 90) AS idle_logout_minutes,
            bt.config_defaults as business_type_config
          FROM tenants t
          LEFT JOIN business_types bt ON bt.id = t.business_type
          WHERE t.id = ${activeTenantId}::uuid
          LIMIT 1
        `

        if (tenantRows.length === 0) {
          console.log('🔴 Tenant not found:', activeTenantId)
          return cors(403, { error: 'Tenant not found' })
        }

        // Get user basic info
        const users = await sql`
          SELECT id, email, name, (pin_hash IS NOT NULL) AS user_has_pin
          FROM users
          WHERE id = ${decoded.userId}
          LIMIT 1
        `

        if (users.length === 0) {
          return cors(401, { error: 'User not found' })
        }

        const user = users[0]
        const tenant = tenantRows[0]

        console.log('🟢 SuperAdmin impersonating:', tenant.tenant_name)
        const branches = await loadViewableBranches(sql, { tenantId: tenant.tenant_id, all: true })

        await logActivity({
          sql,
          event,
          action: 'verify_token',
          success: true,
          userId: user.id,
          tenantId: tenant.tenant_id
        })

        return cors(200, {
          valid: true,
          token: signToken({ userId: user.id, email: user.email, role: 'super_admin' }),
          user: {
            id: user.id,
            email: user.email,
            name: user.name,
            role: 'super_admin',
            accessLevel: 'admin',
            tenantId: tenant.tenant_id,
            tenantName: tenant.tenant_name,
            tenantDisplayName: tenant.tenant_app_name || tenant.tenant_name,
            businessType: tenant.business_type,
            businessTypeConfig: tenant.business_type_config || {},
            features: tenant.tenant_features || [],
            tenant_default_language: tenant.tenant_default_language,
            tenant_default_locale: tenant.tenant_default_locale,
            tenant_available_languages: tenant.tenant_available_languages,
            tenant_default_currency: tenant.tenant_default_currency,
            tenant_default_timezone: tenant.tenant_default_timezone,
            uiConfig: tenant.ui_config || {},
            branches,
          },
          // The viewed tenant's real policy, not a placeholder. Returning false here is
          // what made the PIN Lock setting in Tenant Admin appear to save and then revert:
          // the save landed, this read overwrote it. Enforcement for SuperAdmins is gated
          // separately in App.tsx, so reporting the truth does not lock support sessions.
          pinLock: {
            enabled: !!tenant.pin_lock_enabled,
            pinLength: Number(tenant.pin_length) || 6,
            idleLockMinutes: Number(tenant.idle_lock_minutes) || 15,
            idleLogoutMinutes: Number(tenant.idle_logout_minutes) || 90,
            userHasPin: !!user.user_has_pin,
            enforced: false,
          },
        })
      }

      // SuperAdmin without tenant (global mode)
      const users = await sql`
        SELECT id, email, name
        FROM users
        WHERE id = ${decoded.userId}
        LIMIT 1
      `

      if (users.length === 0) {
        return cors(401, { error: 'User not found' })
      }

      const user = users[0]

      console.log('🟢 SuperAdmin global mode')

      await logActivity({ 
        sql, 
        event, 
        action: 'verify_token',
        success: true,
        userId: user.id,
        tenantId: null
      })

      return cors(200, {
        valid: true,
        token: signToken({ userId: user.id, email: user.email, role: 'super_admin' }),
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: 'super_admin',
          accessLevel: 'admin',
          tenantId: null,
          tenantName: null,
          businessType: null,
          features: []
        },
        // Global mode has no active tenant (tenantId: null), so there is no PIN Lock
        // policy to report. Disabled is correct here, unlike the two tenant-scoped
        // branches above.
        pinLock: { enabled: false, pinLength: 6, idleLockMinutes: 15, idleLogoutMinutes: 90, userHasPin: false, enforced: false },
      })
    }

    // REGULAR USER HANDLING (not SuperAdmin)
    
    // If active tenant specified, get user data for that tenant
    if (activeTenantId) {
      // Verify user has access to this tenant
      const membership = await sql`
        SELECT
          tm.tenant_id,
          tm.role,
          tm.features as user_features,
          t.name as tenant_name,
          t.business_type,
          t.features as tenant_features,
          t.default_language as tenant_default_language,
          t.default_locale as tenant_default_locale,
          t.available_languages as tenant_available_languages,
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
        WHERE tm.user_id = ${decoded.userId}::uuid
          AND tm.tenant_id = ${activeTenantId}::uuid
        LIMIT 1
      `

      if (membership.length === 0) {
        return cors(403, { error: 'No access to specified tenant' })
      }

      // Get basic user info
      const users = await sql`
        SELECT
          u.id,
          u.email,
          u.name,
          u.access_level,
          u.active,
          u.preferred_language,
          u.preferred_locale,
          u.preferred_currency,
          u.preferred_timezone,
          (u.pin_hash IS NOT NULL) AS user_has_pin
        FROM users u
        WHERE u.id = ${decoded.userId}
        LIMIT 1
      `

      if (users.length === 0) {
        return cors(401, { error: 'User not found' })
      }

      const user = users[0]

      if (!user.active) {
        return cors(403, { error: 'Account is disabled' })
      }

      // Calculate effective features
      const tenantFeatures = membership[0].tenant_features || []
      const userFeatures = membership[0].user_features || null
      const effectiveFeatures = effectiveFeaturesFor(tenantFeatures, userFeatures, membership[0].role)

      // Features per branch (db/111): each branch's, and overall the union over them.
      const { branches, features: branchAwareFeatures } = withBranchFeatures({
        branches: await loadViewableBranches(sql, { tenantId: membership[0].tenant_id, userId: user.id }),
        tenantFeatures, role: membership[0].role, accountFeatures: effectiveFeatures,
      })

      await logActivity({ 
        sql, 
        event, 
        action: 'verify_token',
        success: true,
        userId: user.id,
        tenantId: membership[0].tenant_id
      })

      return cors(200, {
        valid: true,
        token: signToken({ userId: user.id, email: user.email }),
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: membership[0].role,
          accessLevel: user.access_level,
          tenantId: membership[0].tenant_id,
          tenantName: membership[0].tenant_name,
          businessType: membership[0].business_type,
          businessTypeConfig: membership[0].business_type_config || {},
          features: branchAwareFeatures,
          preferred_language: user.preferred_language,
          preferred_locale: user.preferred_locale,
          preferred_currency: user.preferred_currency,
          preferred_timezone: user.preferred_timezone,
          tenant_default_language: membership[0].tenant_default_language,
          tenant_default_locale: membership[0].tenant_default_locale,
          tenant_available_languages: membership[0].tenant_available_languages,
          tenant_default_currency: membership[0].tenant_default_currency,
          tenant_default_timezone: membership[0].tenant_default_timezone,
          uiConfig: membership[0].ui_config || {},
          branches,
        },
        pinLock: {
          enabled: !!membership[0].pin_lock_enabled,
          pinLength: Number(membership[0].pin_length) || 6,
          idleLockMinutes: Number(membership[0].idle_lock_minutes) || 15,
          idleLogoutMinutes: Number(membership[0].idle_logout_minutes) || 90,
          userHasPin: !!user.user_has_pin,
          enforced: true,
        },
      })
    }

    // No active tenant - get user's default tenant
    const users = await sql`
      SELECT
        u.id,
        u.email,
        u.name,
        u.role,
        u.access_level,
        u.tenant_id,
        u.active,
        u.preferred_language,
        u.preferred_locale,
        u.preferred_currency,
        u.preferred_timezone,
        (u.pin_hash IS NOT NULL) AS user_has_pin,
        t.name as tenant_name,
        t.business_type,
        t.features as tenant_features,
        t.default_language as tenant_default_language,
        t.default_locale as tenant_default_locale,
        t.available_languages as tenant_available_languages,
        t.default_currency as tenant_default_currency,
        t.default_timezone as tenant_default_timezone,
        t.ui_config,
        COALESCE(t.pin_lock_enabled, false)  AS pin_lock_enabled,
        COALESCE(t.pin_length, 6)            AS pin_length,
        COALESCE(t.idle_lock_minutes, 15)    AS idle_lock_minutes,
        COALESCE(t.idle_logout_minutes, 90) AS idle_logout_minutes,
        bt.config_defaults as business_type_config
      FROM users u
      LEFT JOIN tenants t ON u.tenant_id = t.id
      LEFT JOIN business_types bt ON bt.id = t.business_type
      WHERE u.id = ${decoded.userId}
      LIMIT 1
    `

    if (users.length === 0) {
      return cors(401, { error: 'User not found' })
    }

    const user = users[0]

    if (!user.active) {
      return cors(403, { error: 'Account is disabled' })
    }

    // Get user's membership features
    const membership = await sql`
      SELECT features as user_features
      FROM tenant_memberships
      WHERE user_id = ${user.id}::uuid
        AND tenant_id = ${user.tenant_id}::uuid
      LIMIT 1
    `

    const tenantFeatures = user.tenant_features || []
    const userFeatures = membership.length > 0 ? membership[0].user_features : null
    const effectiveFeatures = effectiveFeaturesFor(tenantFeatures, userFeatures, user.role)

    // Features per branch (db/111): each branch's, and overall the union over them.
    const { branches, features: branchAwareFeatures } = withBranchFeatures({
      branches: await loadViewableBranches(sql, { tenantId: user.tenant_id, userId: user.id }),
      tenantFeatures, role: user.role, accountFeatures: effectiveFeatures,
    })

    await logActivity({ 
      sql, 
      event, 
      action: 'verify_token',
      success: true,
      userId: user.id,
      tenantId: user.tenant_id
    })

    return cors(200, {
      valid: true,
      token: signToken({ userId: user.id, email: user.email }),
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        accessLevel: user.access_level,
        tenantId: user.tenant_id,
        tenantName: user.tenant_name,
        businessType: user.business_type,
        businessTypeConfig: user.business_type_config || {},
        features: branchAwareFeatures,
        preferred_language: user.preferred_language,
        preferred_locale: user.preferred_locale,
        preferred_currency: user.preferred_currency,
        preferred_timezone: user.preferred_timezone,
        tenant_default_language: user.tenant_default_language,
        tenant_default_locale: user.tenant_default_locale,
        tenant_available_languages: user.tenant_available_languages,
        tenant_default_currency: user.tenant_default_currency,
        tenant_default_timezone: user.tenant_default_timezone,
        uiConfig: user.ui_config || {},
        branches,
      },
      pinLock: {
        enabled: !!user.pin_lock_enabled,
        pinLength: Number(user.pin_length) || 6,
        idleLockMinutes: Number(user.idle_lock_minutes) || 15,
        idleLogoutMinutes: Number(user.idle_logout_minutes) || 90,
        userHasPin: !!user.user_has_pin,
        enforced: true,
      },
    })

  } catch (e) {
    console.error('🔴 Verify error:', e)

    try {
      const { neon } = await import('@neondatabase/serverless')
      const sql = neon(process.env.DATABASE_URL)
      await logActivity({ 
        sql, 
        event, 
        action: 'verify_token',
        success: false,
        error: String(e?.message || e)
      })
    } catch (logErr) {
      console.error('Logging failed:', logErr)
    }
    
    return cors(500, { error: 'Verification failed', details: String(e?.message || e) })
  }
}

function cors(status, body) {
  return {
    statusCode: status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Active-Tenant, X-Active-User',
    },
    body: JSON.stringify(body),
  }
}