// Stage 2 Core outbox SQL + protocol/signature unit tests (synthetic PGlite only).
import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import { PGlite } from '../../../.wt-webzoka-stock-pdf/node_modules/@electric-sql/pglite/dist/index.js'

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
function load(path, deps = {}, globals = {}) {
  const loaded = { exports: {} }
  vm.runInNewContext(
    ts.transpileModule(read(path), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText,
    {
      module: loaded, exports: loaded.exports,
      Date, Object, Number, Set, Array, Buffer, JSON, Error, Promise, Math,
      TextDecoder, AbortSignal, setTimeout, clearTimeout,
      process: { env: {} }, ...globals,
      require(name) { assert.ok(Object.hasOwn(deps, name), name); return deps[name] },
    },
  )
  return loaded.exports
}

const active = load('lib/stock-active-protocol.ts')
const proto = load('lib/stock-authority-protocol.ts', { './stock-active-protocol': active })
const sig = load('lib/stock-authority-signature.ts', {
  'server-only': {},
  'node:crypto': { createHmac, timingSafeEqual: (a, b) => a.length === b.length && a.equals(b) },
})

const id = n => `72000000-0000-4000-8000-${String(n).padStart(12, '0')}`

test('Core authority outbox enqueue, pending priority, delivery, ack, and grant checks', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      CREATE ROLE anon NOLOGIN;
      CREATE ROLE authenticated NOLOGIN;
      CREATE ROLE service_role NOLOGIN BYPASSRLS;
      CREATE SCHEMA auth;
      CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_setting('request.jwt.claims',true)::jsonb->>'role' $$;
      CREATE SCHEMA stock_membership_private;
      CREATE TABLE stock_membership_private.resources(company_id uuid PRIMARY KEY, instance_id uuid, core_tenant_id uuid, revoked_at timestamptz);
      CREATE FUNCTION stock_membership_private.immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'IMMUTABLE'; END $$;
      INSERT INTO stock_membership_private.resources VALUES ('${id(3)}','${id(4)}','${id(7)}',null);
      ${read('supabase/proposals/20261223000100_core_stock_authority_outbox.sql')}
    `)
    const asRole = async (role, sql, params = []) => {
      await db.exec(`BEGIN; SET LOCAL ROLE ${role}; SELECT set_config('request.jwt.claims','{"role":"${role}"}',true)`)
      try {
        const res = (await db.query(sql, params)).rows
        await db.exec('COMMIT')
        return res
      } catch (err) {
        await db.exec('ROLLBACK')
        throw err
      }
    }
    const ev1 = proto.parseStockAuthorityEvent({
      kind: 'stock_authority_event_v1', eventId: id(101), eventType: 'company_updated',
      companyId: id(3), instanceId: id(4), membershipId: null, coreSubject: null, coreSessionId: null,
      minRevision: null, occurredAt: new Date().toISOString(),
    })
    const ev2 = proto.parseStockAuthorityEvent({
      kind: 'stock_authority_event_v1', eventId: id(102), eventType: 'session_revoked',
      companyId: null, instanceId: null, membershipId: null, coreSubject: id(2), coreSessionId: id(12),
      minRevision: null, occurredAt: new Date().toISOString(),
    })
    await assert.rejects(asRole('authenticated', 'SELECT public.core_stock_authority_enqueue($1::jsonb)', [JSON.stringify(ev1)]), /permission denied/)
    assert.equal((await asRole('service_role', 'SELECT public.core_stock_authority_enqueue($1::jsonb) AS id', [JSON.stringify(ev1)]))[0].id, id(101))
    assert.equal((await asRole('service_role', 'SELECT public.core_stock_authority_enqueue($1::jsonb) AS id', [JSON.stringify(ev2)]))[0].id, id(102))
    assert.equal((await asRole('service_role', 'SELECT public.core_stock_authority_enqueue_for_tenant($1::uuid,$2::uuid,$3::text) AS id', [id(103), id(7), 'company_suspended']))[0].id, id(103))
    assert.equal((await asRole('service_role', 'SELECT public.core_stock_authority_enqueue_for_tenant($1::uuid,$2::uuid,$3::text) AS id', [id(104), id(999), 'company_suspended']))[0].id, null)

    const pending = (await asRole('service_role', 'SELECT public.core_stock_authority_pending() AS ids'))[0].ids
    assert.equal(pending[0], id(102), 'urgent revocation must come before company_updated')
    const delivered = (await asRole('service_role', 'SELECT public.core_stock_authority_delivery($1::uuid) AS p', [id(102)]))[0].p
    assert.deepEqual(delivered, JSON.parse(JSON.stringify(ev2)))
    const receipt = {
      status: 'applied', eventId: id(102), eventType: 'session_revoked',
      affectedLeases: 1, affectedSessions: 1, appliedAt: new Date().toISOString(),
    }
    assert.equal((await asRole('service_role', 'SELECT public.core_stock_authority_ack($1::uuid,$2::jsonb) AS ok', [id(102), JSON.stringify(receipt)]))[0].ok, true)
    assert.equal((await asRole('service_role', 'SELECT public.core_stock_authority_ack($1::uuid,$2::jsonb) AS ok', [id(102), JSON.stringify(receipt)]))[0].ok, true)
    await assert.rejects(
      asRole('service_role', 'SELECT public.core_stock_authority_ack($1::uuid,$2::jsonb)', [id(102), JSON.stringify({ ...receipt, affectedSessions: 9 })]),
      /ACK_CONFLICT/,
    )
    assert.equal((await asRole('service_role', 'SELECT public.core_stock_authority_delivery($1::uuid) AS p', [id(102)]))[0].p, null)

    // Signature round-trip sanity.
    const secret = 'x'.repeat(40), tsStr = String(Date.now()), nonce = randomBytes(16).toString('hex'), body = JSON.stringify(ev2)
    const s = sig.signStockAuthority(secret, 'request', tsStr, nonce, body)
    assert.equal(sig.verifyStockAuthority(secret, 'request', tsStr, nonce, s, body), true)
  } finally {
    await db.close()
  }
})
