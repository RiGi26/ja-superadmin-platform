import { NextResponse } from 'next/server'
import { z } from 'zod'
import { verifySuperadmin } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'

const PromoSchema = z.object({
  active: z.boolean(),
  discountPct: z.number().int().min(0).max(95),
  tier: z.enum(['starter', 'pro', 'enterprise']),
  months: z.number().int().min(1).max(24),
  startDate: z.string().trim().nullable().optional(),
  endDate: z.string().trim().nullable().optional(),
  code: z.string().trim().min(2).max(64),
})

export async function PATCH(request: Request) {
  if (!(await verifySuperadmin())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  let raw: unknown
  try {
    raw = await request.json()
  } catch {
    return NextResponse.json({ error: 'Body JSON tidak valid.' }, { status: 400 })
  }

  const parsed = PromoSchema.safeParse(raw)
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Data kampanye promo tidak valid.', issues: parsed.error.issues },
      { status: 400 },
    )
  }

  const value = {
    active: parsed.data.active,
    discountPct: parsed.data.discountPct,
    tier: parsed.data.tier,
    months: parsed.data.months,
    startDate: parsed.data.startDate ? parsed.data.startDate : null,
    endDate: parsed.data.endDate ? parsed.data.endDate : null,
    code: parsed.data.code,
  }

  const db = createAdminClient()
  const { error } = await db.from('platform_settings').upsert(
    {
      key: 'promo_campaign',
      value: JSON.stringify(value),
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'key' },
  )

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ ok: true, promo: value })
}
