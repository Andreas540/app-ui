// netlify/functions/super-admin.mjs
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'

export async function handler(event) {
  if (event.httpMethod === 'OPTIONS') return cors(204, {})
  if (event.httpMethod === 'GET') return handleGet(event)
  if (event.httpMethod === 'POST') return handlePost(event)
  return cors(405, { error: 'Method not allowed' })
}

async function handleGet(event) {
  try {
    const { neon } = await import('@neondatabase/serverless')
    const { DATABASE_URL } = process.env
    if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' })

    const sql = neon(DATABASE_URL)

    // Get userId from JWT token
    const userId = getUserIdFromToken(event)
    if (!userId) return cors(403, { error: 'Authentication required' })

    // Check super-admin authorization
    const isSuperAdmin = await checkSuperAdmin(sql, userId)
    if (!isSuperAdmin) return cors(403, { error: 'Super admin access required' })

    const action = new URL(event.rawUrl || `http://x${event.path}`).searchParams.get('action')

    if (action === 'listTenants') {
      // A merged account stays listed, named with the account it went into (db/117).
      const tenants = await sql`
        SELECT t.id, t.name, t.business_type, t.features, t.created_at, t.stripe_customer_id,
               t.default_language, t.default_currency, t.default_timezone,
               t.merged_into, m.name AS merged_into_name
        FROM tenants t
        LEFT JOIN tenants m ON m.id = t.merged_into
        ORDER BY t.name ASC
      `
      return cors(200, { tenants })
    }

    if (action === 'listBusinessTypes') {
      const types = await sql`
        SELECT id, label, config_defaults, is_active
        FROM business_types
        ORDER BY label ASC
      `
      return cors(200, { businessTypes: types })
    }

    if (action === 'listTenantUsers') {
      const tenantId = new URL(event.rawUrl || `http://x${event.path}`).searchParams.get('tenantId')
      if (!tenantId) return cors(400, { error: 'tenantId required' })
      // Include users via tenant_memberships (multi-tenant) OR via home tenant_id (primary tenant)
      const users = await sql`
        SELECT DISTINCT ON (u.id)
          u.id,
          u.name,
          u.email,
          COALESCE(tm.role, u.role) AS role
        FROM users u
        LEFT JOIN tenant_memberships tm
          ON tm.user_id = u.id AND tm.tenant_id = ${tenantId}::uuid
        WHERE (tm.tenant_id IS NOT NULL OR u.tenant_id = ${tenantId}::uuid)
          AND u.active = true
        ORDER BY u.id, u.name ASC
      `
      return cors(200, { users })
    }

    if (action === 'listUsers') {
  const users = await sql`
    SELECT 
      u.id,
      u.email,
      u.name,
      u.active,
      array_agg(
        json_build_object(
          'tenant_id', tm.tenant_id,
          'tenant_name', t.name,
          'role', tm.role
        )
      ) FILTER (WHERE tm.tenant_id IS NOT NULL) as tenants
    FROM users u
    LEFT JOIN tenant_memberships tm ON tm.user_id = u.id
    LEFT JOIN tenants t ON t.id = tm.tenant_id
    GROUP BY u.id, u.email, u.name, u.active
    ORDER BY u.email ASC
  `
  return cors(200, { users })
}

    if (action === 'getUserDetails') {
      const userId = new URL(event.rawUrl || `http://x${event.path}`).searchParams.get('userId')
      if (!userId) return cors(400, { error: 'userId required' })

      // Get user info
      const user = await sql`
        SELECT id, email, name, active
        FROM users
        WHERE id = ${userId}
      `
      if (user.length === 0) return cors(404, { error: 'User not found' })

      // Get user's tenant memberships
      const memberships = await sql`
        SELECT 
          tm.tenant_id,
          t.name as tenant_name,
          tm.role
        FROM tenant_memberships tm
        JOIN tenants t ON t.id = tm.tenant_id
        WHERE tm.user_id = ${userId}
        ORDER BY t.name ASC
      `

      return cors(200, { 
        user: user[0],
        memberships: memberships 
      })
    }

    if (action === 'getTenantFeatures') {
      const tenantId = new URL(event.rawUrl || `http://x${event.path}`).searchParams.get('tenantId')
      if (!tenantId) return cors(400, { error: 'tenantId required' })

      const tenant = await sql`
        SELECT id, name, features
        FROM tenants
        WHERE id = ${tenantId}
      `
      if (tenant.length === 0) return cors(404, { error: 'Tenant not found' })

      return cors(200, { 
        tenant: tenant[0],
        features: tenant[0].features || []
      })
    }

    if (action === 'getUiConfig') {
      const tenantId = new URL(event.rawUrl || `http://x${event.path}`).searchParams.get('tenantId')
      if (!tenantId) return cors(400, { error: 'tenantId required' })
      const rows = await sql`SELECT ui_config FROM tenants WHERE id = ${tenantId}`
      if (rows.length === 0) return cors(404, { error: 'Tenant not found' })
      return cors(200, { uiConfig: rows[0].ui_config || {} })
    }

    if (action === 'getSubscriptionQuotas') {
      const tenantId = new URL(event.rawUrl || `http://x${event.path}`).searchParams.get('tenantId')
      if (!tenantId) return cors(400, { error: 'tenantId required' })

      // Get quotas
      const quotas = await sql`
        SELECT module_id, max_users
        FROM tenant_module_quotas
        WHERE tenant_id = ${tenantId}
      `

      // Get used counts per module
      // NULL modules = full access = counts for all modules
      // Otherwise count users where modules array contains that module_id
      const memberships = await sql`
        SELECT modules
        FROM tenant_memberships
        WHERE tenant_id = ${tenantId}
        AND (SELECT active FROM users WHERE id = user_id LIMIT 1) = true
      `

      const usedCounts = {}
      for (const row of memberships) {
        if (row.modules === null) {
          // Full access - counts for all paid modules
          for (const mod of ['sales', 'supply-chain', 'labor', 'reports', 'booking']) {
            usedCounts[mod] = (usedCounts[mod] || 0) + 1
          }
        } else if (Array.isArray(row.modules)) {
          for (const modId of row.modules) {
            usedCounts[modId] = (usedCounts[modId] || 0) + 1
          }
        }
      }

      return cors(200, { quotas, usedCounts })
    }

    return cors(400, { error: 'Invalid action' })
  } catch (e) {
    console.error('handleGet error:', e)
    return cors(500, { error: String(e?.message || e) })
  }
}

async function handlePost(event) {
  try {
    const { neon } = await import('@neondatabase/serverless')
    const { DATABASE_URL } = process.env
    if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' })

    const sql = neon(DATABASE_URL)

    // Get userId from JWT token
    const userId = getUserIdFromToken(event)
    if (!userId) return cors(403, { error: 'Authentication required' })

    // Check super-admin authorization
    const isSuperAdmin = await checkSuperAdmin(sql, userId)
    if (!isSuperAdmin) return cors(403, { error: 'Super admin access required' })

    const rawBody = event.isBase64Encoded
      ? Buffer.from(event.body || '', 'base64').toString('utf-8')
      : event.body
    const body = JSON.parse(rawBody || '{}')
    const { action } = body

    if (action === 'createTenant') {
      const { name, businessType } = body
      if (!name || typeof name !== 'string' || !name.trim()) {
        return cors(400, { error: 'Tenant name is required' })
      }

      // Validate business_type against DB registry
      const validTypes = await sql`SELECT id FROM business_types WHERE is_active = true`
      const validIds = validTypes.map(r => r.id)
      const type = businessType && validIds.includes(businessType) ? businessType : 'general'

      // Generate slug from name
      const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

      const defaultFeatures = [
        'search', // its own module, with every account (2026-12-27)
        'dashboard', 'customers', 'orders', 'payments', 'partners',
        'products', 'price-checker', 'invoices', 'costs',
        'tenant-admin', 'settings', 'contact',
      ]

      const result = await sql`
        INSERT INTO tenants (name, slug, business_type, features)
        VALUES (${name.trim()}, ${slug}, ${type}, ${JSON.stringify(defaultFeatures)}::jsonb)
        RETURNING id, name, slug, business_type
      `

      return cors(201, { tenant: result[0] })
    }

    if (action === 'createUser') {
      const { email, password, name, tenantMemberships } = body

      // Validate inputs
      if (!email || typeof email !== 'string' || !email.trim()) {
        return cors(400, { error: 'Email is required' })
      }
      if (!password || typeof password !== 'string' || password.length < 8) {
        return cors(400, { error: 'Password must be at least 8 characters' })
      }
      if (!Array.isArray(tenantMemberships) || tenantMemberships.length === 0) {
        return cors(400, { error: 'At least one tenant membership is required' })
      }

      const normalizedEmail = email.trim().toLowerCase()

      // Check if email already exists in users table
      const existingUser = await sql`
        SELECT id FROM users WHERE email = ${normalizedEmail}
      `
      if (existingUser.length > 0) {
        return cors(400, { error: 'Email already exists' })
      }

      // Check if email already exists in app_users table
      const existingAppUser = await sql`
        SELECT id FROM app_users WHERE email = ${normalizedEmail}
      `
      if (existingAppUser.length > 0) {
        return cors(400, { error: 'Email already exists in app_users' })
      }

      // Hash password
      const hashedPassword = await bcrypt.hash(password, 10)

      // Use first tenant as default tenant_id (required for non-super_admin roles)
      const defaultTenantId = tenantMemberships[0].tenant_id

      // Determine role for users table
      const hasTenantAdminRole = tenantMemberships.some(m => m.role === 'tenant_admin')
      const userRole = hasTenantAdminRole ? 'tenant_admin' : 'tenant_user'
      
      const accessLevel = hasTenantAdminRole ? 'admin' : 'inventory'

      // Create user in users table
      const userResult = await sql`
        INSERT INTO users (
          email, 
          password_hash, 
          name, 
          role, 
          access_level,
          active, 
          tenant_id
        )
        VALUES (
          ${normalizedEmail}, 
          ${hashedPassword}, 
          ${name?.trim() || null}, 
          ${userRole},
          ${accessLevel},
          true, 
          ${defaultTenantId}
        )
        RETURNING id, email, name
      `
      const newUserId = userResult[0].id

      // Create user in app_users table
      await sql`
        INSERT INTO app_users (id, email, is_disabled)
        VALUES (${newUserId}, ${normalizedEmail}, false)
      `

      // Create tenant memberships
      for (const membership of tenantMemberships) {
        const { tenant_id, role } = membership
        if (!tenant_id || !role) continue

        await sql`
          INSERT INTO tenant_memberships (user_id, tenant_id, role)
          VALUES (${newUserId}, ${tenant_id}, ${role})
          ON CONFLICT (user_id, tenant_id) DO NOTHING
        `
      }

      return cors(201, { user: userResult[0] })
    }

    if (action === 'addUserToTenant') {
      const { userId, tenantId, role } = body

      if (!userId || !tenantId || !role) {
        return cors(400, { error: 'userId, tenantId, and role are required' })
      }

      if (!['tenant_admin', 'tenant_user'].includes(role)) {
        return cors(400, { error: 'Role must be tenant_admin or tenant_user' })
      }

      await sql`
        INSERT INTO tenant_memberships (user_id, tenant_id, role)
        VALUES (${userId}, ${tenantId}, ${role})
        ON CONFLICT (user_id, tenant_id) 
        DO UPDATE SET role = EXCLUDED.role
      `

      return cors(200, { success: true })
    }

    if (action === 'removeUserFromTenant') {
      const { userId, tenantId } = body

      if (!userId || !tenantId) {
        return cors(400, { error: 'userId and tenantId are required' })
      }

      await sql`
        DELETE FROM tenant_memberships
        WHERE user_id = ${userId} AND tenant_id = ${tenantId}
      `

      return cors(200, { success: true })
    }

    if (action === 'updateTenantFeatures') {
      const { tenantId, features } = body

      if (!tenantId) {
        return cors(400, { error: 'tenantId is required' })
      }

      if (!Array.isArray(features)) {
        return cors(400, { error: 'features must be an array' })
      }

      // Update tenant features
      await sql`
        UPDATE tenants
        SET features = ${JSON.stringify(features)}::jsonb
        WHERE id = ${tenantId}
      `

      return cors(200, { success: true })
    }

    // Add this BEFORE the final "return cors(400, { error: 'Invalid action' })" line

if (action === 'toggleUserStatus') {
  const { userId, isActive } = body

  if (!userId) {
    return cors(400, { error: 'userId is required' })
  }

  const isActiveBoolean = Boolean(isActive)

  // Update all three columns for complete coverage
  await sql`
    UPDATE users
    SET active = ${isActiveBoolean},
        disabled = ${!isActiveBoolean}
    WHERE id = ${userId}
  `

  await sql`
    UPDATE app_users
    SET is_disabled = ${!isActiveBoolean}
    WHERE id = ${userId}
  `

  return cors(200, { success: true, isActive: isActiveBoolean })
}
if (action === 'updateStripeCustomerId') {
      const { tenantId, stripeCustomerId } = body

      if (!tenantId) {
        return cors(400, { error: 'tenantId is required' })
      }

      await sql`
        UPDATE tenants
        SET stripe_customer_id = ${stripeCustomerId || null}
        WHERE id = ${tenantId}
      `

      return cors(200, { success: true })
    }

    if (action === 'updateUiConfig') {
      const { tenantId, uiConfig } = body
      if (!tenantId) return cors(400, { error: 'tenantId is required' })
      if (typeof uiConfig !== 'object' || uiConfig === null) return cors(400, { error: 'uiConfig must be an object' })
      await sql`UPDATE tenants SET ui_config = ${JSON.stringify(uiConfig)}::jsonb WHERE id = ${tenantId}`
      return cors(200, { success: true })
    }

    if (action === 'updateTenantName') {
      const { tenantId, name } = body
      if (!tenantId) return cors(400, { error: 'tenantId is required' })
      if (!name?.trim()) return cors(400, { error: 'name is required' })
      await sql`UPDATE tenants SET name = ${name.trim()} WHERE id = ${tenantId}`
      return cors(200, { success: true })
    }

    if (action === 'updateTenantGeo') {
      const { tenantId, language, currency, timezone } = body
      if (!tenantId) return cors(400, { error: 'tenantId is required' })

      const languageToLocale = { en: 'en-US', sv: 'sv-SE', es: 'es-ES' }
      const locale = languageToLocale[language] || 'en-US'

      await sql`
        UPDATE tenants
        SET default_language = ${language},
            default_locale   = ${locale},
            default_currency = ${currency},
            default_timezone = ${timezone}
        WHERE id = ${tenantId}
      `
      return cors(200, { success: true })
    }

    if (action === 'updateSubscriptionQuotas') {
      const { tenantId, quotas } = body
      if (!tenantId || !Array.isArray(quotas)) {
        return cors(400, { error: 'tenantId and quotas required' })
      }

      for (const { moduleId, maxUsers } of quotas) {
        if (!moduleId) continue
        if (maxUsers === undefined || maxUsers === null) continue
        await sql`
  INSERT INTO tenant_module_quotas (tenant_id, module_id, max_users)
  VALUES (${tenantId}, ${moduleId}, ${maxUsers})
  ON CONFLICT (tenant_id, module_id)
  DO UPDATE SET max_users = EXCLUDED.max_users
`
      }

      return cors(200, { success: true })
    }

    if (action === 'deleteUser') {
      const { userId: targetUserId } = body
      if (!targetUserId) return cors(400, { error: 'userId is required' })

      // Prevent super admin from deleting themselves
      if (targetUserId === userId) return cors(400, { error: 'Cannot delete your own account' })

      await sql`DELETE FROM tenant_memberships WHERE user_id = ${targetUserId}`
      await sql`DELETE FROM app_users WHERE id = ${targetUserId}`
      await sql`DELETE FROM users WHERE id = ${targetUserId}`

      return cors(200, { success: true })
    }

    if (action === 'createBusinessType') {
      const { id, label } = body
      if (!id || !label) return cors(400, { error: 'id and label are required' })
      const safeId = id.trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_')
      await sql`
        INSERT INTO business_types (id, label)
        VALUES (${safeId}, ${label.trim()})
      `
      return cors(201, { businessType: { id: safeId, label: label.trim(), config_defaults: {}, is_active: true } })
    }

    if (action === 'updateBusinessType') {
      const { id, label, configDefaults } = body
      if (!id) return cors(400, { error: 'id is required' })
      await sql`
        UPDATE business_types
        SET label           = COALESCE(${label ?? null}, label),
            config_defaults = COALESCE(${configDefaults != null ? JSON.stringify(configDefaults) : null}::jsonb, config_defaults),
            updated_at      = now()
        WHERE id = ${id}
      `
      return cors(200, { success: true })
    }

    if (action === 'deactivateBusinessType') {
      const { id } = body
      if (!id) return cors(400, { error: 'id is required' })
      if (id === 'general') return cors(400, { error: 'Cannot deactivate the general type' })
      await sql`UPDATE business_types SET is_active = false, updated_at = now() WHERE id = ${id}`
      return cors(200, { success: true })
    }

    if (action === 'activateBusinessType') {
      const { id } = body
      if (!id) return cors(400, { error: 'id is required' })
      await sql`UPDATE business_types SET is_active = true, updated_at = now() WHERE id = ${id}`
      return cors(200, { success: true })
    }

    if (action === 'updateTenantBusinessType') {
      const { tenantId, businessType } = body
      if (!tenantId) return cors(400, { error: 'tenantId is required' })
      const validTypes = await sql`SELECT id FROM business_types WHERE is_active = true`
      const validIds = validTypes.map(r => r.id)
      if (!validIds.includes(businessType)) return cors(400, { error: 'Invalid business type' })
      await sql`UPDATE tenants SET business_type = ${businessType} WHERE id = ${tenantId}`
      return cors(200, { success: true })
    }

    return cors(400, { error: 'Invalid action' })
  } catch (e) {
    console.error('handlePost error:', e)
  
    return cors(500, { error: String(e?.message || e) })
  }
}

// Extract userId from JWT token
function getUserIdFromToken(event) {
  try {
    const authHeader = event.headers?.authorization || event.headers?.Authorization
    if (!authHeader) return null
    
    const token = authHeader.replace(/^Bearer\s+/i, '')
    if (!token) return null
    
    const { JWT_SECRET } = process.env
    if (!JWT_SECRET) return null
    
    const decoded = jwt.verify(token, JWT_SECRET)
    return decoded.userId
  } catch (e) {
    console.error('Token decode error:', e)
    return null
  }
}

// Check if user is super-admin by email
async function checkSuperAdmin(sql, userId) {
  try {
    const SUPER_ADMIN_EMAILS = (process.env.SUPER_ADMIN_EMAILS || '').split(',').map(e => e.trim().toLowerCase())
    
    if (SUPER_ADMIN_EMAILS.length === 0) {
      console.warn('No SUPER_ADMIN_EMAILS configured')
      return false
    }

    const user = await sql`
      SELECT email FROM users WHERE id = ${userId}
    `
    
    if (user.length === 0) return false
    
    return SUPER_ADMIN_EMAILS.includes(user[0].email.toLowerCase())
  } catch (e) {
    console.error('checkSuperAdmin error:', e)
    return false
  }
}

function cors(status, body) {
  return {
    statusCode: status,
    headers: {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'content-type,authorization,x-tenant-id',
    },
    body: JSON.stringify(body),
  }
}