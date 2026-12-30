import Link from 'next/link'
import { ShieldOff } from 'lucide-react'
import { Button } from '@/components/ui/button'

export default async function UnauthorizedPage({
  searchParams,
}: {
  searchParams: Promise<{ reason?: string }>
}) {
  const { reason } = await searchParams
  const isMfa = reason === 'mfa'

  return (
    <div className="min-h-dvh bg-background flex items-center justify-center p-6">
      <div className="text-center max-w-sm">
        <div className="w-14 h-14 rounded-2xl bg-red-950 flex items-center justify-center mx-auto mb-6">
          <ShieldOff size={26} className="text-red-400" />
        </div>
        <h1 className="text-xl font-semibold text-foreground mb-2">
          {isMfa ? 'MFA Diperlukan' : 'Akses Ditolak'}
        </h1>
        <p className="text-sm text-muted-foreground mb-8">
          {isMfa
            ? 'Sesi superadmin mewajibkan verifikasi MFA (AAL2). Aktifkan atau verifikasi TOTP terlebih dahulu.'
            : 'Halaman ini hanya untuk operator superadmin Webzoka.'}
        </p>
        <div className="flex flex-col gap-2">
          {isMfa ? (
            <Button
              className="w-full min-h-11 font-semibold"
              render={<Link href="/mfa" />}
            >
              Atur / Verifikasi MFA
            </Button>
          ) : null}
          <Button
            variant="outline"
            className="w-full min-h-11 border-border text-foreground hover:bg-muted"
            render={<Link href="/login" />}
          >
            Kembali ke Login
          </Button>
        </div>
      </div>
    </div>
  )
}
