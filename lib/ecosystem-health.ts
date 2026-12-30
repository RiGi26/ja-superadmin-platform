import 'server-only'

export interface EcosystemProbeTarget {
  id: 'hub' | 'business' | 'lms' | 'superadmin' | 'landing'
  name: string
  role: string
  url: string
  healthUrl: string
  expectJson: boolean
}

export interface EcosystemProbeResult {
  id: EcosystemProbeTarget['id']
  name: string
  role: string
  url: string
  healthUrl: string
  ok: boolean
  status: number | null
  latencyMs: number
  dataSource: string | null
  dbTarget: string | null
  error: string | null
  checkedAt: string
}

// Strict hardcoded allowlist — zero user-supplied URLs (SSRF-proof).
export const ECOSYSTEM_PROBE_TARGETS: readonly EcosystemProbeTarget[] = [
  {
    id: 'hub',
    name: 'Customer Hub',
    role: 'Billing, Duitku, SSO Owner',
    url: 'https://hub.webzoka.com',
    healthUrl: 'https://hub.webzoka.com/api/health',
    expectJson: true,
  },
  {
    id: 'business',
    name: 'Webzoka Business',
    role: 'Operasional Bisnis & Stok',
    url: 'https://business.webzoka.com',
    healthUrl: 'https://business.webzoka.com/api/health',
    expectJson: true,
  },
  {
    id: 'lms',
    name: 'Webzoka Learn',
    role: 'LMS & Kelas',
    url: 'https://learn.webzoka.com',
    healthUrl: 'https://learn.webzoka.com/api/health',
    expectJson: true,
  },
  {
    id: 'superadmin',
    name: 'Superadmin Control Plane',
    role: 'Observability & Recovery Ops',
    url: 'https://superadmin.webzoka.com',
    healthUrl: 'https://superadmin.webzoka.com/api/health',
    expectJson: true,
  },
  {
    id: 'landing',
    name: 'Landing Webzoka',
    role: 'Katalog & Informasi Produk',
    url: 'https://webzoka.com',
    healthUrl: 'https://webzoka.com',
    expectJson: false,
  },
] as const

async function probeTarget(target: EcosystemProbeTarget): Promise<EcosystemProbeResult> {
  const started = Date.now()
  const checkedAt = new Date().toISOString()
  try {
    const res = await fetch(target.healthUrl, {
      method: 'GET',
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(4000),
      headers: { Accept: target.expectJson ? 'application/json' : 'text/html' },
    })
    const latencyMs = Date.now() - started

    let dataSource: string | null = null
    let dbTarget: string | null = null
    let jsonOk = true

    if (target.expectJson && res.headers.get('content-type')?.includes('application/json')) {
      const json = (await res.json().catch(() => null)) as Record<string, unknown> | null
      if (json) {
        if (json.ok === false) jsonOk = false
        if (typeof json.dataSource === 'string') dataSource = json.dataSource.slice(0, 40)
        if (typeof json.dbTarget === 'string') dbTarget = json.dbTarget.slice(0, 80)
      }
    } else {
      await res.body?.cancel().catch(() => {})
    }

    const ok = res.status >= 200 && res.status < 300 && jsonOk
    return {
      id: target.id,
      name: target.name,
      role: target.role,
      url: target.url,
      healthUrl: target.healthUrl,
      ok,
      status: res.status,
      latencyMs,
      dataSource,
      dbTarget,
      error: ok ? null : `HTTP ${res.status}`,
      checkedAt,
    }
  } catch (err) {
    return {
      id: target.id,
      name: target.name,
      role: target.role,
      url: target.url,
      healthUrl: target.healthUrl,
      ok: false,
      status: null,
      latencyMs: Date.now() - started,
      dataSource: null,
      dbTarget: null,
      error: err instanceof Error && err.name === 'TimeoutError' ? 'Timeout (4s)' : 'Tidak terjangkau',
      checkedAt,
    }
  }
}

export async function probeEcosystemHealth(): Promise<EcosystemProbeResult[]> {
  return Promise.all(ECOSYSTEM_PROBE_TARGETS.map(probeTarget))
}
