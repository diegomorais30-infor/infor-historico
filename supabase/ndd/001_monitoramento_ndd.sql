-- Monitoramento NDD: tabelas próprias, independentes do restante do InforGest.
-- Não referencia clients, equipment, contracts nem meter_readings.
-- Escrita só pela rotina de sincronização (chave de serviço); a equipe só lê.

create table if not exists public.ndd_customers (
  company_id uuid not null references public.companies(id) on delete cascade,
  ndd_id text not null,
  name text not null,
  display_name text,
  city text,
  state text,
  synced_at timestamptz not null default now(),
  primary key (company_id, ndd_id)
);

create table if not exists public.ndd_printers (
  company_id uuid not null references public.companies(id) on delete cascade,
  ndd_id text not null,
  customer_ndd_id text,
  customer_name text,
  display_name text,
  serial_number text,
  asset_number text,
  manufacturer text,
  model text,
  printer_type text,          -- Network / Local / Manual
  address text,               -- IP ou computador (USB)
  site_name text,
  is_monitored boolean,
  is_managed boolean,
  counters_status text,
  last_counter_at timestamptz,
  raw jsonb,
  synced_at timestamptz not null default now(),
  primary key (company_id, ndd_id)
);

create table if not exists public.ndd_supplies (
  company_id uuid not null references public.companies(id) on delete cascade,
  printer_ndd_id text not null,
  supply_key text not null,   -- tipo + cor (+ id do suprimento quando houver)
  customer_ndd_id text,
  customer_name text,
  printer_serial text,
  supply_type text,
  supply_color text,
  part_number text,
  load_pct numeric,           -- carga atual em %
  is_finishing boolean,
  estimated_end date,
  capacity numeric,
  total_pages numeric,
  raw jsonb,
  synced_at timestamptz not null default now(),
  primary key (company_id, printer_ndd_id, supply_key)
);

create table if not exists public.ndd_sync_runs (
  id bigint generated always as identity primary key,
  company_id uuid not null references public.companies(id) on delete cascade,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  ok boolean,
  origem text,                -- 'cron' ou 'manual'
  customers int, printers int, supplies int,
  message text
);

create index if not exists ndd_printers_customer_idx on public.ndd_printers (company_id, customer_ndd_id);
create index if not exists ndd_supplies_printer_idx on public.ndd_supplies (company_id, printer_ndd_id);
create index if not exists ndd_sync_runs_company_idx on public.ndd_sync_runs (company_id, started_at desc);

alter table public.ndd_customers enable row level security;
alter table public.ndd_printers enable row level security;
alter table public.ndd_supplies enable row level security;
alter table public.ndd_sync_runs enable row level security;

-- Leitura: qualquer pessoa da própria empresa. Sem políticas de escrita (só a chave de serviço escreve).
create policy ndd_customers_select on public.ndd_customers for select to authenticated
  using (company_id = (select private.current_company_id()));
create policy ndd_printers_select on public.ndd_printers for select to authenticated
  using (company_id = (select private.current_company_id()));
create policy ndd_supplies_select on public.ndd_supplies for select to authenticated
  using (company_id = (select private.current_company_id()));
create policy ndd_sync_runs_select on public.ndd_sync_runs for select to authenticated
  using (company_id = (select private.current_company_id()));

revoke insert, update, delete on public.ndd_customers, public.ndd_printers, public.ndd_supplies, public.ndd_sync_runs from anon, authenticated;
revoke all on public.ndd_customers, public.ndd_printers, public.ndd_supplies, public.ndd_sync_runs from anon;
