'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { StatusPill } from '@/components/dashboard/StatusPill'
import {
  ArrowLeft,
  Check,
  Copy,
  KeyRound,
  Loader2,
  LogOut,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react'

type TotpFactor = {
  id: string
  friendly_name?: string
  status: string
  created_at: string
}

type EnrollState = {
  factorId: string
  qrCode: string
  secret: string
}

async function logAuthEvent(event: 'mfa_enrolled' | 'mfa_verified' | 'logout') {
  try {
    await fetch('/api/auth/superadmin/event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event }),
      keepalive: true,
    })
  } catch {
    // Non-blocking audit call.
  }
}

export function MfaFlowClient({
  email,
  nextPath,
  mfaEnforced,
}: {
  email: string
  nextPath: string
  mfaEnforced: boolean
}) {
  const router = useRouter()
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [aal, setAal] = useState<'aal1' | 'aal2'>('aal1')
  const [factors, setFactors] = useState<TotpFactor[]>([])
  const [enroll, setEnroll] = useState<EnrollState | null>(null)
  const [code, setCode] = useState('')
  const [showSecret, setShowSecret] = useState(false)
  const [copiedSecret, setCopiedSecret] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const refreshFactors = useCallback(async () => {
    setLoading(true)
    setErrorMsg(null)
    try {
      const supabase = createClient()
      const [aalRes, factorRes] = await Promise.all([
        supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
        supabase.auth.mfa.listFactors(),
      ])

      if (aalRes.data?.currentLevel === 'aal2') {
        setAal('aal2')
      } else {
        setAal('aal1')
      }

      const totp = (factorRes.data?.totp ?? []) as TotpFactor[]
      const all = (factorRes.data?.all ?? []) as Array<TotpFactor & { factor_type?: string }>
      const verifiedOrAll = totp.length > 0
        ? totp
        : all.filter((f) => f.factor_type === 'totp')
      setFactors(verifiedOrAll)
    } catch {
      setErrorMsg('Gagal memuat status MFA. Silakan muat ulang halaman.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    const loadInitial = async () => {
      try {
        const supabase = createClient()
        const [aalRes, factorRes] = await Promise.all([
          supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
          supabase.auth.mfa.listFactors(),
        ])
        if (!active) return
        setAal(aalRes.data?.currentLevel === 'aal2' ? 'aal2' : 'aal1')
        const totp = (factorRes.data?.totp ?? []) as TotpFactor[]
        const all = (factorRes.data?.all ?? []) as Array<TotpFactor & { factor_type?: string }>
        setFactors(totp.length > 0 ? totp : all.filter((f) => f.factor_type === 'totp'))
      } catch {
        if (active) setErrorMsg('Gagal memuat status MFA. Silakan muat ulang halaman.')
      } finally {
        if (active) setLoading(false)
      }
    }
    void loadInitial()
    return () => {
      active = false
    }
  }, [])

  const verifiedFactors = factors.filter((f) => f.status === 'verified')

  async function handleStartEnroll() {
    setBusy(true)
    setErrorMsg(null)
    try {
      const supabase = createClient()
      // Remove stale unverified factors so re-enrollment does not collide.
      const unverified = factors.filter((f) => f.status !== 'verified')
      for (const stale of unverified) {
        await supabase.auth.mfa.unenroll({ factorId: stale.id }).catch(() => {})
      }

      const friendlyName = verifiedFactors.length > 0
        ? `Webzoka Superadmin #${verifiedFactors.length + 1}`
        : 'Webzoka Superadmin'

      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: 'totp',
        friendlyName,
      })
      if (error || !data?.id || !data.totp?.qr_code || !data.totp?.secret) {
        setErrorMsg(error?.message ?? 'Gagal memulai pendaftaran TOTP.')
        return
      }

      setEnroll({
        factorId: data.id,
        qrCode: data.totp.qr_code,
        secret: data.totp.secret,
      })
      setCode('')
      setShowSecret(false)
    } catch {
      setErrorMsg('Koneksi gagal saat mendaftarkan authenticator.')
    } finally {
      setBusy(false)
    }
  }

  async function handleVerifyEnroll(e: React.FormEvent) {
    e.preventDefault()
    if (!enroll || code.length !== 6) {
      setErrorMsg('Masukkan 6 digit kode dari aplikasi authenticator.')
      return
    }
    setBusy(true)
    setErrorMsg(null)
    try {
      const supabase = createClient()
      const { error } = await supabase.auth.mfa.challengeAndVerify({
        factorId: enroll.factorId,
        code,
      })
      if (error) {
        setErrorMsg('Kode OTP salah atau kedaluwarsa. Coba lagi.')
        return
      }
      await logAuthEvent('mfa_enrolled')
      toast.success('MFA TOTP berhasil diaktifkan (AAL2).')
      setEnroll(null)
      setCode('')
      await refreshFactors()
      router.push(nextPath)
      router.refresh()
    } catch {
      setErrorMsg('Verifikasi kode gagal. Silakan coba lagi.')
    } finally {
      setBusy(false)
    }
  }

  async function handleVerifyChallenge(e: React.FormEvent) {
    e.preventDefault()
    const targetFactor = verifiedFactors[0]
    if (!targetFactor || code.length !== 6) {
      setErrorMsg('Masukkan 6 digit kode OTP dari authenticator.')
      return
    }
    setBusy(true)
    setErrorMsg(null)
    try {
      const supabase = createClient()
      const { error } = await supabase.auth.mfa.challengeAndVerify({
        factorId: targetFactor.id,
        code,
      })
      if (error) {
        setErrorMsg('Kode OTP tidak cocok atau kedaluwarsa.')
        return
      }
      await logAuthEvent('mfa_verified')
      toast.success('Verifikasi MFA berhasil (AAL2).')
      router.push(nextPath)
      router.refresh()
    } catch {
      setErrorMsg('Gagal memverifikasi MFA. Coba lagi.')
    } finally {
      setBusy(false)
    }
  }

  async function handleUnenroll(factorId: string) {
    if (verifiedFactors.length <= 1 && mfaEnforced) {
      toast.error('Tidak dapat menghapus faktor terakhir saat SUPERADMIN_REQUIRE_MFA aktif.')
      return
    }
    const ok = window.confirm('Hapus faktor authenticator ini? Pastikan Anda memiliki akses backup.')
    if (!ok) return

    setBusy(true)
    setErrorMsg(null)
    try {
      const supabase = createClient()
      const { error } = await supabase.auth.mfa.unenroll({ factorId })
      if (error) {
        setErrorMsg(error.message || 'Gagal menghapus faktor MFA.')
        return
      }
      toast.success('Faktor authenticator dihapus.')
      await refreshFactors()
    } catch {
      setErrorMsg('Gagal menghapus faktor MFA.')
    } finally {
      setBusy(false)
    }
  }

  async function handleCopySecret() {
    if (!enroll?.secret) return
    try {
      await navigator.clipboard.writeText(enroll.secret)
      setCopiedSecret(true)
      toast.success('Secret manual disalin.')
      setTimeout(() => setCopiedSecret(false), 2000)
    } catch {
      toast.error('Gagal menyalin secret.')
    }
  }

  async function handleLogout() {
    setBusy(true)
    await logAuthEvent('logout')
    const supabase = createClient()
    await supabase.auth.signOut()
    router.push('/login')
  }

  const mode = enroll
    ? 'enroll_verify'
    : verifiedFactors.length === 0
      ? 'enroll_intro'
      : aal === 'aal1'
        ? 'challenge'
        : 'manage'

  return (
    <div className="min-h-dvh bg-background flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-md space-y-4">
        <div className="flex items-center justify-between gap-2">
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground min-h-11"
          >
            <ArrowLeft size={15} /> Dashboard
          </Link>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleLogout}
            disabled={busy}
            className="min-h-11 text-muted-foreground hover:text-destructive"
          >
            <LogOut size={14} /> Logout
          </Button>
        </div>

        <Card className="bg-card border-border shadow-xs">
          <CardHeader className="pb-4 space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <div className="size-9 rounded-lg bg-secondary text-accent-foreground flex items-center justify-center">
                  <KeyRound size={17} />
                </div>
                <div>
                  <CardTitle className="text-base text-foreground">Keamanan &amp; MFA TOTP</CardTitle>
                  <p className="text-xs text-muted-foreground truncate max-w-56">{email}</p>
                </div>
              </div>
              <StatusPill
                label={aal === 'aal2' ? 'AAL2 Aktif' : 'AAL1'}
                tone={aal === 'aal2' ? 'success' : 'warning'}
                dot
              />
            </div>
            <CardDescription className="text-xs">
              {mfaEnforced
                ? 'Sesi Superadmin mewajibkan verifikasi authenticator (AAL2).'
                : 'Aksi operasional sensitif (retry, reconcile, kelola operator) wajib AAL2.'}
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            {errorMsg ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive"
              >
                <ShieldAlert size={15} className="shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            ) : null}

            {loading ? (
              <div className="flex items-center justify-center py-10 text-muted-foreground gap-2 text-sm">
                <Loader2 size={16} className="animate-spin" /> Memeriksa faktor MFA…
              </div>
            ) : mode === 'enroll_intro' ? (
              <div className="space-y-4">
                <div className="rounded-lg border border-border bg-muted/40 p-3.5 text-sm text-foreground space-y-1.5">
                  <p className="font-medium">Belum ada authenticator terdaftar</p>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    Gunakan Google Authenticator, 1Password, Authy, atau aplikasi TOTP lain untuk melindungi akses Superadmin.
                  </p>
                </div>
                <Button
                  type="button"
                  onClick={handleStartEnroll}
                  disabled={busy}
                  className="w-full min-h-11 font-semibold"
                >
                  {busy ? <Loader2 size={15} className="animate-spin" /> : <ShieldCheck size={15} />}
                  Aktifkan Authenticator (TOTP)
                </Button>
              </div>
            ) : mode === 'enroll_verify' && enroll ? (
              <form onSubmit={handleVerifyEnroll} className="space-y-4">
                <div className="flex flex-col items-center gap-3 rounded-xl border border-border bg-white p-4">
                  {/* Supabase returns a safe SVG data URI directly; zero external QR library needed */}
                  {/* eslint-disable-next-line @next/next/no-img-element -- Supabase returns an inline SVG data URI directly */}
                  <img
                    src={enroll.qrCode}
                    alt="QR Code pendaftaran authenticator TOTP"
                    className="size-48 object-contain"
                  />
                  <p className="text-xs text-slate-600 text-center">
                    Pindai QR dengan aplikasi authenticator Anda
                  </p>
                </div>

                <div className="space-y-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setShowSecret((v) => !v)}
                    className="w-full min-h-11 text-xs"
                  >
                    {showSecret ? 'Sembunyikan kode manual' : 'Tidak bisa pindai? Lihat kode manual'}
                  </Button>
                  {showSecret ? (
                    <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 p-2.5">
                      <code className="text-xs font-mono text-foreground break-all flex-1">
                        {enroll.secret}
                      </code>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={handleCopySecret}
                        aria-label="Salin kode manual TOTP"
                        className="shrink-0 min-h-11 min-w-11"
                      >
                        {copiedSecret ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
                      </Button>
                    </div>
                  ) : null}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="mfa-enroll-code" className="text-xs uppercase tracking-wider text-muted-foreground">
                    Kode 6 Digit
                  </Label>
                  <Input
                    id="mfa-enroll-code"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    className="min-h-11 text-base sm:text-sm font-mono tracking-[0.35em] text-center tabular-nums"
                  />
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11 sm:flex-1"
                    disabled={busy}
                    onClick={() => {
                      setEnroll(null)
                      setCode('')
                      setErrorMsg(null)
                    }}
                  >
                    Batal
                  </Button>
                  <Button
                    type="submit"
                    disabled={busy || code.length !== 6}
                    className="min-h-11 sm:flex-1 font-semibold"
                  >
                    {busy ? <Loader2 size={15} className="animate-spin" /> : null}
                    Verifikasi &amp; Aktifkan
                  </Button>
                </div>
              </form>
            ) : mode === 'challenge' ? (
              <form onSubmit={handleVerifyChallenge} className="space-y-4">
                <div className="rounded-lg border border-border bg-muted/40 p-3.5 text-xs text-muted-foreground leading-relaxed">
                  Masukkan 6 digit kode dari <span className="font-medium text-foreground">{verifiedFactors[0]?.friendly_name ?? 'Authenticator'}</span> untuk meningkatkan sesi ke <span className="font-mono text-foreground">AAL2</span>.
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="mfa-challenge-code" className="text-xs uppercase tracking-wider text-muted-foreground">
                    Kode OTP Authenticator
                  </Label>
                  <Input
                    id="mfa-challenge-code"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    className="min-h-11 text-base sm:text-sm font-mono tracking-[0.35em] text-center tabular-nums"
                    autoFocus
                  />
                </div>

                <Button
                  type="submit"
                  disabled={busy || code.length !== 6}
                  className="w-full min-h-11 font-semibold"
                >
                  {busy ? <Loader2 size={15} className="animate-spin" /> : <ShieldCheck size={15} />}
                  Verifikasi Sesi (AAL2)
                </Button>
              </form>
            ) : (
              <div className="space-y-4">
                <div className="rounded-lg border border-[#d4e8db] bg-[#edf7f0] dark:border-emerald-800/70 dark:bg-emerald-950/50 p-3.5 flex items-start gap-2.5">
                  <ShieldCheck size={18} className="text-[#275b45] dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div className="text-xs text-[#275b45] dark:text-emerald-200 space-y-0.5">
                    <p className="font-semibold">Sesi sudah terverifikasi MFA (AAL2)</p>
                    <p>Anda dapat menjalankan seluruh aksi operasional sensitif dan mengelola operator.</p>
                  </div>
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Faktor Terdaftar ({verifiedFactors.length})
                  </p>
                  <div className="divide-y divide-border/60 rounded-lg border border-border">
                    {verifiedFactors.map((f) => (
                      <div key={f.id} className="flex items-center justify-between gap-2 p-3">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-foreground truncate">
                            {f.friendly_name || 'Authenticator TOTP'}
                          </p>
                          <p className="text-[11px] font-mono text-muted-foreground truncate">
                            {f.id.slice(0, 12)}… · {f.status}
                          </p>
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          disabled={busy || (verifiedFactors.length <= 1 && mfaEnforced)}
                          onClick={() => handleUnenroll(f.id)}
                          aria-label={`Hapus faktor ${f.friendly_name || 'TOTP'}`}
                          className="min-h-11 min-w-11 text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 size={15} />
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleStartEnroll}
                    disabled={busy}
                    className="min-h-11 sm:flex-1"
                  >
                    Tambah Backup TOTP
                  </Button>
                  <Button
                    type="button"
                    className="min-h-11 sm:flex-1 font-semibold"
                    render={<Link href={nextPath} />}
                  >
                    Lanjut ke Dashboard
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
