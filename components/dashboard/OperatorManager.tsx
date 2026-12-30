'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { toast } from 'sonner'
import type { CoreE1OperatorV2 } from '@/lib/superadmin-e1-schemas'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { StatusPill } from '@/components/dashboard/StatusPill'
import { Loader2, Search, ShieldAlert, UserPlus } from 'lucide-react'

type LookedUpUser = {
  core_subject: string
  email: string
  email_confirmed: boolean
  is_anonymous: boolean
  is_banned: boolean
  last_sign_in_at: string | null
  already_operator: boolean
}

export function OperatorManager({
  operators,
  currentUserId,
  canWrite,
  mfaVerified,
  missingRpc = false,
}: {
  operators: CoreE1OperatorV2[]
  currentUserId: string
  canWrite: boolean
  mfaVerified: boolean
  missingRpc?: boolean
}) {
  const router = useRouter()
  const [addOpen, setAddOpen] = useState(false)
  const [emailQuery, setEmailQuery] = useState('')
  const [lookupBusy, setLookupBusy] = useState(false)
  const [foundUser, setFoundUser] = useState<LookedUpUser | null>(null)
  const [role, setRole] = useState<'superadmin' | 'ops_readonly'>('ops_readonly')
  const [label, setLabel] = useState('')
  const [reason, setReason] = useState('')
  const [submitBusy, setSubmitBusy] = useState(false)

  const [editTarget, setEditTarget] = useState<CoreE1OperatorV2 | null>(null)
  const [editMode, setEditMode] = useState<'toggle_active' | 'change_role'>('toggle_active')
  const [editRole, setEditRole] = useState<'superadmin' | 'ops_readonly'>('ops_readonly')
  const [editLabel, setEditLabel] = useState('')
  const [editReason, setEditReason] = useState('')

  const activeSuperadminCount = operators.filter(
    (o) => o.is_active && o.role === 'superadmin' && !o.is_banned && !o.is_deleted,
  ).length

  async function handleLookupEmail() {
    if (!emailQuery.trim()) return
    setLookupBusy(true)
    setFoundUser(null)
    try {
      const res = await fetch(`/api/admin/operators/lookup?email=${encodeURIComponent(emailQuery.trim())}`, {
        cache: 'no-store',
      })
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        user?: LookedUpUser
        error?: string
      }
      if (!res.ok || !data.ok || !data.user) {
        toast.error(data.error ?? 'Email tidak ditemukan di Auth Core E1.')
        return
      }
      setFoundUser(data.user)
      if (!label) setLabel(data.user.email.split('@')[0] ?? 'Operator')
    } catch {
      toast.error('Koneksi gagal saat mencari user Auth Core E1.')
    } finally {
      setLookupBusy(false)
    }
  }

  async function handleAddSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!foundUser || reason.trim().length < 10 || label.trim().length < 2) return
    setSubmitBusy(true)
    try {
      const res = await fetch('/api/admin/operators', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetSubject: foundUser.core_subject,
          role,
          label: label.trim(),
          reason: reason.trim(),
        }),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
      if (!res.ok || !data.ok) {
        toast.error(data.error ?? 'Gagal menambahkan operator.')
        return
      }
      toast.success('Operator berhasil diperbarui. Pastikan emailnya juga ada di SUPERADMIN_EMAILS Vercel.')
      setAddOpen(false)
      setFoundUser(null)
      setEmailQuery('')
      setLabel('')
      setReason('')
      router.refresh()
    } catch {
      toast.error('Koneksi gagal saat menyimpan operator.')
    } finally {
      setSubmitBusy(false)
    }
  }

  function openToggleActive(op: CoreE1OperatorV2) {
    setEditTarget(op)
    setEditMode('toggle_active')
    setEditReason('')
  }

  function openChangeRole(op: CoreE1OperatorV2) {
    setEditTarget(op)
    setEditMode('change_role')
    setEditRole(op.role === 'superadmin' ? 'ops_readonly' : 'superadmin')
    setEditLabel(op.label)
    setEditReason('')
  }

  async function handleEditSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!editTarget || editReason.trim().length < 10) return
    setSubmitBusy(true)
    try {
      const payload =
        editMode === 'toggle_active'
          ? {
              operation: 'set_active',
              isActive: !editTarget.is_active,
              reason: editReason.trim(),
            }
          : {
              operation: 'update_role',
              role: editRole,
              label: editLabel.trim(),
              reason: editReason.trim(),
            }

      const res = await fetch(`/api/admin/operators/${editTarget.core_subject}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
      if (!res.ok || !data.ok) {
        toast.error(data.error ?? 'Gagal memperbarui status operator.')
        return
      }
      toast.success('Status operator diperbarui.')
      setEditTarget(null)
      setEditReason('')
      router.refresh()
    } catch {
      toast.error('Koneksi gagal saat memperbarui operator.')
    } finally {
      setSubmitBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-muted-foreground leading-relaxed">
          Akses dual-key aktif: email wajib ada di env <span className="font-mono text-foreground">SUPERADMIN_EMAILS</span> dan status aktif di tabel ini. Minimal 1 <span className="font-mono text-foreground">superadmin</span> aktif dijaga oleh sistem.
        </p>
        {canWrite && !missingRpc ? (
          <Button
            type="button"
            size="sm"
            onClick={() => setAddOpen(true)}
            className="min-h-11 sm:min-h-8 w-full sm:w-auto shrink-0 font-semibold"
          >
            <UserPlus size={14} /> Tambah Operator
          </Button>
        ) : null}
      </div>

      {missingRpc ? (
        <div className="rounded-lg border border-[#f3deb8] bg-[#fff6e9] dark:border-amber-800/70 dark:bg-amber-950/50 p-3 text-xs text-[#8a591c] dark:text-amber-200">
          RPC manajemen operator (<span className="font-mono">20261230235000_superadmin_ops_suite</span>) belum diterapkan di Core E1 — menampilkan operator aktif read-only.
        </div>
      ) : null}

      <div className="divide-y divide-border/60 rounded-xl border border-border overflow-hidden">
        {operators.length === 0 ? (
          <p className="px-4 py-6 text-sm text-muted-foreground text-center">Belum ada operator tercatat.</p>
        ) : (
          operators.map((op) => {
            const isSelf = op.core_subject === currentUserId
            const isLastSuperadmin = op.is_active && op.role === 'superadmin' && activeSuperadminCount <= 1
            return (
              <div
                key={op.core_subject}
                className="p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-sm font-medium text-foreground">{op.label}</p>
                    <StatusPill
                      label={op.role}
                      tone={op.role === 'superadmin' ? 'info' : 'neutral'}
                      className="text-[10px]"
                    />
                    <StatusPill
                      label={op.is_active ? 'Aktif' : 'Dicabut'}
                      tone={op.is_active ? 'success' : 'danger'}
                      dot
                      className="text-[10px]"
                    />
                    {isSelf ? (
                      <StatusPill label="Anda" tone="neutral" className="text-[10px]" />
                    ) : null}
                  </div>
                  <p className="text-xs font-mono text-muted-foreground break-all">
                    {op.email ?? op.core_subject}
                  </p>
                  {!op.email_confirmed || op.is_banned || op.is_deleted ? (
                    <p className="text-[11px] text-destructive">
                      {op.is_deleted
                        ? 'Akun Auth dihapus'
                        : op.is_banned
                          ? 'Akun Auth dibanned'
                          : 'Email belum terverifikasi'}
                    </p>
                  ) : null}
                </div>

                {canWrite && !missingRpc ? (
                  <div className="flex items-center gap-2 flex-wrap shrink-0">
                    {op.is_active ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        disabled={isLastSuperadmin}
                        onClick={() => openChangeRole(op)}
                        className="min-h-10 sm:min-h-7"
                      >
                        Ubah Role
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={op.is_active && isLastSuperadmin}
                      onClick={() => openToggleActive(op)}
                      className={`min-h-10 sm:min-h-7 ${op.is_active ? 'text-destructive hover:text-destructive' : ''}`}
                    >
                      {op.is_active ? 'Cabut Akses' : 'Aktifkan Lagi'}
                    </Button>
                  </div>
                ) : null}
              </div>
            )
          })
        )}
      </div>

      {/* Add operator dialog */}
      <Dialog open={addOpen} onOpenChange={(next) => !submitBusy && setAddOpen(next)}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Tambah / Perbarui Operator</DialogTitle>
            <DialogDescription className="text-xs">
              Operator harus sudah memiliki akun terverifikasi di Supabase Auth Core E1.
            </DialogDescription>
          </DialogHeader>

          {!mfaVerified ? (
            <div className="rounded-lg border border-[#f3deb8] bg-[#fff6e9] dark:border-amber-800/70 dark:bg-amber-950/50 p-3 space-y-2">
              <div className="flex items-start gap-2 text-xs text-[#8a591c] dark:text-amber-200">
                <ShieldAlert size={15} className="shrink-0 mt-0.5" />
                <p>Verifikasi MFA TOTP (AAL2) wajib sebelum mengubah daftar operator.</p>
              </div>
              <Button className="w-full min-h-11 font-semibold" render={<Link href="/mfa?next=/dashboard/settings" />}>
                Atur / Verifikasi MFA
              </Button>
            </div>
          ) : (
            <form onSubmit={handleAddSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="op-email-lookup" className="text-xs uppercase tracking-wider text-muted-foreground">
                  Cari Email Auth Core E1
                </Label>
                <div className="flex gap-2">
                  <Input
                    id="op-email-lookup"
                    type="email"
                    value={emailQuery}
                    onChange={(e) => setEmailQuery(e.target.value)}
                    placeholder="ops@webzoka.com"
                    className="min-h-11 text-base sm:text-sm"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleLookupEmail}
                    disabled={lookupBusy || !emailQuery.includes('@')}
                    className="min-h-11 shrink-0"
                  >
                    {lookupBusy ? <Loader2 size={14} className="animate-spin" /> : <Search size={14} />}
                    Cek
                  </Button>
                </div>
              </div>

              {foundUser ? (
                <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs space-y-1">
                  <p className="font-mono text-foreground break-all">{foundUser.email}</p>
                  <p className="text-muted-foreground font-mono break-all">ID: {foundUser.core_subject}</p>
                  <div className="flex gap-1.5 pt-1 flex-wrap">
                    <StatusPill
                      label={foundUser.email_confirmed ? 'Terverifikasi' : 'Belum Verifikasi'}
                      tone={foundUser.email_confirmed ? 'success' : 'danger'}
                      className="text-[10px]"
                    />
                    {foundUser.is_banned ? (
                      <StatusPill label="Banned" tone="danger" className="text-[10px]" />
                    ) : null}
                    {foundUser.already_operator ? (
                      <StatusPill label="Sudah terdaftar" tone="info" className="text-[10px]" />
                    ) : null}
                  </div>
                </div>
              ) : null}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="op-label" className="text-xs uppercase tracking-wider text-muted-foreground">
                    Label Internal
                  </Label>
                  <Input
                    id="op-label"
                    type="text"
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    placeholder="Tim Ops"
                    maxLength={100}
                    className="min-h-11 text-base sm:text-sm"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="op-role" className="text-xs uppercase tracking-wider text-muted-foreground">
                    Role
                  </Label>
                  <select
                    id="op-role"
                    value={role}
                    onChange={(e) => setRole(e.target.value === 'superadmin' ? 'superadmin' : 'ops_readonly')}
                    className="w-full min-h-11 rounded-lg border border-input bg-background px-3 text-base sm:text-sm text-foreground"
                  >
                    <option value="ops_readonly">ops_readonly (Monitor)</option>
                    <option value="superadmin">superadmin (Penuh)</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="op-reason" className="text-xs uppercase tracking-wider text-muted-foreground">
                  Alasan Audit (min. 10 karakter)
                </Label>
                <Textarea
                  id="op-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  maxLength={500}
                  rows={2}
                  placeholder="Penambahan operator monitor untuk jadwal piket..."
                  className="text-base sm:text-sm"
                  required
                />
              </div>

              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setAddOpen(false)} className="min-h-11 sm:min-h-9">
                  Batal
                </Button>
                <Button
                  type="submit"
                  disabled={
                    submitBusy ||
                    !foundUser ||
                    !foundUser.email_confirmed ||
                    foundUser.is_banned ||
                    label.trim().length < 2 ||
                    reason.trim().length < 10
                  }
                  className="min-h-11 sm:min-h-9 font-semibold"
                >
                  {submitBusy ? <Loader2 size={14} className="animate-spin" /> : null}
                  Simpan Operator
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* Edit / revoke dialog */}
      <Dialog open={Boolean(editTarget)} onOpenChange={(next) => !submitBusy && !next && setEditTarget(null)}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editMode === 'change_role'
                ? 'Ubah Role Operator'
                : editTarget?.is_active
                  ? 'Cabut Akses Operator'
                  : 'Aktifkan Kembali Operator'}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {editTarget?.email ?? editTarget?.core_subject}
            </DialogDescription>
          </DialogHeader>

          {!mfaVerified ? (
            <div className="rounded-lg border border-[#f3deb8] bg-[#fff6e9] dark:border-amber-800/70 dark:bg-amber-950/50 p-3 space-y-2">
              <p className="text-xs text-[#8a591c] dark:text-amber-200">
                Verifikasi MFA TOTP (AAL2) wajib sebelum mengubah status operator.
              </p>
              <Button className="w-full min-h-11 font-semibold" render={<Link href="/mfa?next=/dashboard/settings" />}>
                Atur / Verifikasi MFA
              </Button>
            </div>
          ) : (
            <form onSubmit={handleEditSubmit} className="space-y-4">
              {editMode === 'change_role' ? (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="edit-op-label" className="text-xs uppercase tracking-wider text-muted-foreground">
                      Label
                    </Label>
                    <Input
                      id="edit-op-label"
                      value={editLabel}
                      onChange={(e) => setEditLabel(e.target.value)}
                      className="min-h-11 text-base sm:text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="edit-op-role" className="text-xs uppercase tracking-wider text-muted-foreground">
                      Role Baru
                    </Label>
                    <select
                      id="edit-op-role"
                      value={editRole}
                      onChange={(e) => setEditRole(e.target.value === 'superadmin' ? 'superadmin' : 'ops_readonly')}
                      className="w-full min-h-11 rounded-lg border border-input bg-background px-3 text-base sm:text-sm text-foreground"
                    >
                      <option value="ops_readonly">ops_readonly (Monitor)</option>
                      <option value="superadmin">superadmin (Penuh)</option>
                    </select>
                  </div>
                </div>
              ) : null}

              <div className="space-y-1.5">
                <Label htmlFor="edit-op-reason" className="text-xs uppercase tracking-wider text-muted-foreground">
                  Alasan Audit (min. 10 karakter)
                </Label>
                <Textarea
                  id="edit-op-reason"
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  maxLength={500}
                  rows={3}
                  placeholder="Jelaskan alasan perubahan akses operator..."
                  className="text-base sm:text-sm"
                  required
                />
              </div>

              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setEditTarget(null)} className="min-h-11 sm:min-h-9">
                  Batal
                </Button>
                <Button
                  type="submit"
                  variant={editMode === 'toggle_active' && editTarget?.is_active ? 'destructive' : 'default'}
                  disabled={submitBusy || editReason.trim().length < 10}
                  className="min-h-11 sm:min-h-9 font-semibold"
                >
                  {submitBusy ? <Loader2 size={14} className="animate-spin" /> : null}
                  Konfirmasi
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
