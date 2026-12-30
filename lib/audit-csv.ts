// Pure CSV cell & document formatter with formula-injection neutralization.
export function sanitizeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined
    ? ''
    : typeof value === 'string'
      ? value
      : typeof value === 'object'
        ? JSON.stringify(value)
        : String(value)

  // Neutralize spreadsheet formula triggers (Excel / Sheets / Calc).
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw
  const escaped = neutralized.replace(/"/g, '""')
  return `"${escaped}"`
}

export function buildAuditCsv(
  rows: Array<{
    id: string
    created_at: string
    actor_subject: string
    actor_role: string
    action: string
    target_type: string
    target_id: string
    outcome: string
    reason: string
    metadata: Record<string, unknown>
  }>,
): string {
  const header = [
    'id',
    'created_at',
    'actor_subject',
    'actor_role',
    'action',
    'target_type',
    'target_id',
    'outcome',
    'reason',
    'metadata_json',
  ]
  const lines = [header.join(',')]
  for (const row of rows) {
    lines.push(
      [
        row.id,
        row.created_at,
        row.actor_subject,
        row.actor_role,
        row.action,
        row.target_type,
        row.target_id,
        row.outcome,
        row.reason,
        row.metadata ?? {},
      ]
        .map(sanitizeCsvCell)
        .join(','),
    )
  }
  return `${lines.join('\r\n')}\r\n`
}
