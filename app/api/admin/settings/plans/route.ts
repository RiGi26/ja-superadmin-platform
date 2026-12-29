import { NextResponse } from 'next/server'
import { z } from 'zod'
import { verifySuperadmin } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'

const PlanUpdateSchema = z.object({
  id: z.string().uuid(),
  tier_display_name: z.string().trim().min(1).max(60),
  price_monthly: z.number().int().min(0),
  price_yearly: z.number().int().min(0),
  is_active: z.boolean(),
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

  const parsed = PlanUpdateSchema.safeParse(raw)
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Input paket tidak valid.', issues: parsed.error.issues },
      { status: 400 },
    )
  }

  const db = createAdminClient()
  const { data: existing } = await db
    .from('subscription_plans')
    .select('id, platform')
    .eq('id', parsed.data.id)
    .maybeSingle()

  if (!existing) {
    return NextResponse.json({ error: 'Paket tidak ditemukan.' }, { status: 404 })
  }
  if (existing.platform !== 'stock' && existing.platform !== 'lms') {
    return NextResponse.json(
      { error: 'Hanya paket Stock dan LMS yang dapat diubah dari panel ini.' },
      { status: 400 },
    )
  }

  const { error } = await db
    .from('subscription_plans')
    .update({
      tier_display_name: parsed.data.tier_display_name,
      price_monthly: parsed.data.price_monthly,
      price_yearly: parsed.data.price_yearly,
      is_active: parsed.data.is_active,
      updated_at: new Date().toISOString(),
    })
    .eq('id', parsed.data.id)

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ ok: true })
}
