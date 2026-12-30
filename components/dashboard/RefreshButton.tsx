'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Loader2, RefreshCw } from 'lucide-react'

export function RefreshButton({ label = 'Refresh' }: { label?: string }) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [lastRefreshed, setLastRefreshed] = useState<string | null>(null)

  function handleClick() {
    startTransition(() => {
      router.refresh()
      setLastRefreshed(
        new Date().toLocaleTimeString('id-ID', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          timeZone: 'Asia/Jakarta',
        }),
      )
    })
  }

  return (
    <div className="flex items-center gap-2">
      {lastRefreshed ? (
        <span className="text-[11px] text-muted-foreground tabular-nums hidden sm:inline">
          {lastRefreshed} WIB
        </span>
      ) : null}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={handleClick}
        disabled={isPending}
        className="min-h-11 sm:min-h-8 shrink-0"
      >
        {isPending ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
        {label}
      </Button>
    </div>
  )
}
