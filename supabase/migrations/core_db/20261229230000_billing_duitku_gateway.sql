-- ============================================================
-- Migration: Clean switch billing payment gateway to Duitku POP
-- + webhook_logs table for callback observability.
--
-- Non-destructive toward frozen Hub read columns (midtrans_order_id,
-- redirect_url remain readable and mirrored for Customer Hub snapshot
-- compatibility while Duitku columns are authoritative).
-- ============================================================

-- ── 1. platform_settings: switch active provider & mode to Duitku ───────────
delete from public.platform_settings
where key = 'midtrans_mode';

insert into public.platform_settings (key, value)
values
  ('payment_provider', 'duitku'),
  ('duitku_mode', 'sandbox')
on conflict (key) do nothing;

-- ── 2. subscription_invoices: gateway-neutral Duitku columns ────────────────
alter table public.subscription_invoices
  add column if not exists provider text not null default 'duitku',
  add column if not exists gateway_ref text,
  add column if not exists gateway_transaction_id text,
  add column if not exists gateway_mode text,
  add column if not exists payment_url text,
  add column if not exists expires_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'subscription_invoices_provider_check'
  ) then
    alter table public.subscription_invoices
      add constraint subscription_invoices_provider_check
      check (provider in ('duitku', 'manual'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'subscription_invoices_gateway_mode_check'
  ) then
    alter table public.subscription_invoices
      add constraint subscription_invoices_gateway_mode_check
      check (gateway_mode is null or gateway_mode in ('sandbox', 'production'));
  end if;
end $$;

create unique index if not exists subscription_invoices_provider_ref_uniq
  on public.subscription_invoices (provider, gateway_ref)
  where gateway_ref is not null;

create index if not exists subscription_invoices_status_created_idx
  on public.subscription_invoices (status, created_at desc);

comment on column public.subscription_invoices.provider is
  'Payment gateway provider for this invoice (duitku | manual).';
comment on column public.subscription_invoices.gateway_ref is
  'Merchant order identifier sent to the gateway (Duitku merchantOrderId).';
comment on column public.subscription_invoices.gateway_transaction_id is
  'Gateway-issued reference / transaction ID (Duitku reference).';
comment on column public.subscription_invoices.gateway_mode is
  'Gateway environment when the invoice was created (sandbox | production). Callback/inquiry MUST verify against this mode.';
comment on column public.subscription_invoices.payment_url is
  'Hosted checkout redirect URL returned by Duitku POP createInvoice.';
comment on column public.subscription_invoices.expires_at is
  'Invoice payment expiry timestamp.';

-- ── 3. webhook_logs: audit & troubleshooting for payment callbacks ──────────
create table if not exists public.webhook_logs (
  id              uuid primary key default gen_random_uuid(),
  provider        text not null,
  external_ref    text,
  event_type      text,
  http_status     integer,
  signature_valid boolean not null default false,
  payload         jsonb,
  error_message   text,
  processed_at    timestamptz not null default now()
);

create index if not exists webhook_logs_processed_idx
  on public.webhook_logs (processed_at desc);
create index if not exists webhook_logs_external_ref_idx
  on public.webhook_logs (provider, external_ref);

alter table public.webhook_logs enable row level security;
alter table public.webhook_logs force row level security;
revoke all on public.webhook_logs from anon, authenticated;

drop policy if exists "service_role_bypass" on public.webhook_logs;
create policy "service_role_bypass" on public.webhook_logs
  for all to service_role using (true) with check (true);
