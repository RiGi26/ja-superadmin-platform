import Link from 'next/link'
import { createAdminClient } from '@/lib/supabase/admin'
import { CreateTenantForm } from '@/components/dashboard/CreateTenantForm'
import { ArrowLeft, ArrowRight, Info } from 'lucide-react'

interface SearchParams {
  name?: string
  email?: string
}

export default async function NewTenantPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>
}) {
  const params = await searchParams
  const db = createAdminClient()
  const { data: plans } = await db
    .from('subscription_plans')
    .select('id, platform, tier, tier_display_name, price_monthly')
    .eq('is_active', true)
    .eq('platform', 'lms')
    .order('price_monthly', { ascending: true })

  return (
    <div className="max-w-2xl space-y-5">
      <div>
        <Link
          href="/dashboard/tenants"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors mb-3"
        >
          <ArrowLeft size={14} /> Kembali ke daftar tenant
        </Link>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          Buat Tenant Portal Learn (LMS)
        </h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          Tenant baru otomatis mendapatkan trial 14 hari dan welcome email.
        </p>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-primary/20 bg-secondary/70 p-4">
        <div className="flex items-start gap-2.5 text-sm">
          <Info size={16} className="text-primary shrink-0 mt-0.5" />
          <p className="text-foreground/90">
            Ingin mendaftarkan akun <strong className="font-semibold">Portal Business (Stock)</strong>?
            Gunakan alur undangan aman tanpa password sementara.
          </p>
        </div>
        <Link
          href="/dashboard/customers/new"
          className="inline-flex items-center gap-1.5 shrink-0 text-xs font-semibold text-primary hover:underline"
        >
          Ke Register Stock <ArrowRight size={13} />
        </Link>
      </div>

      <CreateTenantForm
        plans={plans ?? []}
        defaultName={params.name ?? ''}
        defaultEmail={params.email ?? ''}
      />
    </div>
  )
}
