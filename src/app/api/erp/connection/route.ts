import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { loadErpConnection, syncErp, type ErpConnectionRow } from '@/lib/erp/store'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { encrypt } from '@/lib/whatsapp/encryption'

export const maxDuration = 300

const bad = (error: string) => NextResponse.json({ error }, { status: 400 })
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
/** A whole number from `least` on: undefined when left empty, null when it isn't one. */
const whole = (v: unknown, least: number) => {
  if (v === undefined || v === null || v === '') return undefined
  const n = typeof v === 'number' ? v : Number(text(v) || NaN)
  return Number.isInteger(n) && n >= least ? n : null
}

/** What each ERP needs besides address and password, cleaned. A text says what is wrong. */
function settingsFor(provider: ErpConnectionRow['provider'], given: Record<string, unknown>) {
  if (provider === 'sap_b1') {
    const settings = {
      companyDb: text(given.companyDb),
      user: text(given.user),
      warehouse: text(given.warehouse),
      priceList: whole(given.priceList, 1),
      deliveryDays: whole(given.deliveryDays, 0),
    }
    if (!settings.companyDb || !settings.user) return 'Faltan la base de datos de la empresa o el usuario de SAP'
    if (settings.priceList === null || settings.deliveryDays === null) return 'La lista de precios y los días de entrega van en números enteros'
    return settings
  }
  const settings = {
    empresa: text(given.empresa),
    rut: text(given.rut).replace(/[.\s-]/g, ''),
    tido: text(given.tido).toUpperCase(),
    modalidad: text(given.modalidad),
    bodega: text(given.bodega),
  }
  return settings.empresa && settings.rut && settings.tido && settings.modalidad ? settings : 'Faltan empresa, RUT, tipo de documento o modalidad'
}

/** The connection as the screen sees it. The token never leaves the server. */
function publicView(c: ErpConnectionRow | null) {
  if (!c) return { configured: false }
  const { provider, base_url, settings, enabled, write_orders, price_list, synced_at, sync_error } = c
  return { configured: true, provider, base_url, settings, enabled, write_orders, price_list, synced_at, sync_error }
}

export async function GET() {
  try {
    const { accountId } = await requireRole('admin')
    return NextResponse.json(publicView(await loadErpConnection(supabaseAdmin(), accountId)))
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * POST /api/erp/connection  (admin+)
 *
 * Only the fields present change; `provider` is 'random' until said.
 * Saving reads the ERP once, so a wrong address or token is known right
 * away. `enabled` and `write_orders` start off.
 */
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`erp-connection:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || typeof body !== 'object') return bad('Solicitud inválida')
    const admin = supabaseAdmin()
    const saved = await loadErpConnection(admin, accountId)
    const provider = 'provider' in body ? body.provider : (saved?.provider ?? 'random')
    if (provider !== 'random' && provider !== 'sap_b1') return bad('Ese ERP no está disponible')
    // Another ERP is another connection: the password, the switches and the
    // catalogue of the one before are not for it.
    const current = saved?.provider === provider ? saved : null

    const base_url = text(body.base_url) || current?.base_url || ''
    if (!/^https:\/\/[^/\s?#@]+(\/[^\s?#]*)?$/.test(base_url)) return bad('La dirección del ERP debe empezar con https://')
    // A stored token goes only to the address it was given for.
    const moved = !!current && base_url !== current.base_url
    const token = text(body.token) ? encrypt(text(body.token)) : moved ? '' : (current?.token ?? '')
    if (!token) return bad('Falta la clave del ERP')
    const given = (body.settings ?? current?.settings ?? {}) as Record<string, unknown>
    const settings = settingsFor(provider, given)
    if (typeof settings === 'string') return bad(settings)

    const { error } = await admin.from('erp_connections').upsert(
      {
        account_id: accountId,
        provider,
        base_url,
        token,
        settings,
        enabled: 'enabled' in body ? body.enabled === true : (current?.enabled ?? false),
        write_orders: 'write_orders' in body ? body.write_orders === true : (current?.write_orders ?? false),
        ...(current ? {} : { price_list: null, synced_at: null, sync_error: null }),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'account_id' },
    )
    if (error) {
      console.error('[erp/connection POST]', error.message)
      return NextResponse.json({ error: 'No se pudo guardar' }, { status: 500 })
    }
    try {
      const counts = await syncErp(admin, (await loadErpConnection(admin, accountId))!)
      return NextResponse.json({ ok: true, ...counts })
    } catch (err) {
      return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : 'El ERP no respondió' }, { status: 502 })
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
