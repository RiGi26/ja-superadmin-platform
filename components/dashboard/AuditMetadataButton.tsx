'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Code2 } from 'lucide-react'

export function AuditMetadataButton({
  action,
  reason,
  actorSubject,
  targetType,
  targetId,
  metadata,
}: {
  action: string
  reason: string
  actorSubject: string
  targetType: string
  targetId: string
  metadata: Record<string, unknown>
}) {
  const [open, setOpen] = useState(false)

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        onClick={() => setOpen(true)}
        className="min-h-9 sm:min-h-7 text-muted-foreground hover:text-foreground"
        aria-label={`Lihat metadata audit ${action}`}
      >
        <Code2 size={13} />
        Detail
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-mono text-sm">{action}</DialogTitle>
            <DialogDescription className="text-xs">
              Catatan immutable di <span className="font-mono">superadmin_ops_private.audit_logs</span>
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-1 gap-2 rounded-lg border border-border bg-muted/30 p-3">
              <div>
                <p className="text-muted-foreground">Target</p>
                <p className="font-mono text-foreground break-all">{targetType}:{targetId}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Actor Subject</p>
                <p className="font-mono text-foreground break-all">{actorSubject}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Alasan</p>
                <p className="text-foreground">{reason}</p>
              </div>
            </div>
            <div>
              <p className="text-muted-foreground mb-1">Metadata JSON</p>
              <pre className="rounded-lg border border-border bg-muted/50 p-3 text-[11px] font-mono text-foreground overflow-x-auto max-h-60">
                {JSON.stringify(metadata ?? {}, null, 2)}
              </pre>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
