import { NextResponse } from 'next/server'
import { z } from 'zod'
import { verifySuperadmin } from '@/lib/auth'
import { getDuitkuKeyStatus, setDuitkuMode } from '@/lib/payments'

const BodySchema = z.object({
  mode: z.enum(['sandbox', 'production']),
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

  const parsed = BodySchema.safeParse(raw)
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Mode harus 'sandbox' atau 'production'." },
      { status: 400 },
    )
  }

  const { mode } = parsed.data
  const keys = getDuitkuKeyStatus()
  if (!keys[mode]) {
    const suffix = mode.toUpperCase()
    return NextResponse.json(
      {
        error: `Kredensial Duitku ${mode} belum diset di environment (DUITKU_MERCHANT_CODE_${suffix} & DUITKU_API_KEY_${suffix}, atau DUITKU_${suffix}_MERCHANT_CODE & DUITKU_${suffix}_API_KEY).`,
      },
      { status: 409 },
    )
  }

  try {
    await setDuitkuMode(mode)
    return NextResponse.json({ ok: true, mode, keys })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal menyimpan mode Duitku.'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
