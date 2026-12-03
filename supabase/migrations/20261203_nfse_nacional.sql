-- NFS-e Nacional (Emissor Nacional / Sefin Nacional) — emissão em homologação.
-- NÃO aplicada automaticamente: revisar e rodar no SQL Editor do Supabase (projeto infor-historico).

-- 1) Configuração da empresa: dados que a DPS exige e que ainda não existiam.
--    rps_series / rps_next passam a ser usados como série e próximo número da DPS.
alter table public.nfse_config
  add column if not exists ibge_code text,                       -- cLocEmi: código IBGE do município do prestador (Montes Claros = 3143302)
  add column if not exists simples_option text default '3',      -- opSimpNac: 1 Não optante, 2 MEI, 3 ME/EPP
  add column if not exists simples_regime text default '1',      -- regApTribSN (só para ME/EPP): 1 = tributos federais e municipal pelo SN
  add column if not exists special_regime text default '0';      -- regEspTrib: 0 Nenhum, 1 Cooperativa, 2 Estimativa, 3 ME municipal, 4 Notário, 5 Autônomo, 6 Soc. profissionais, 9 Outros

alter table public.nfse_config drop constraint if exists nfse_config_simples_option_check;
alter table public.nfse_config add constraint nfse_config_simples_option_check check (simples_option in ('1','2','3'));
alter table public.nfse_config drop constraint if exists nfse_config_special_regime_check;
alter table public.nfse_config add constraint nfse_config_special_regime_check check (special_regime in ('0','1','2','3','4','5','6','9'));

-- 2) Tipos de serviço: códigos do padrão nacional.
--    municipal_code passa a ser o desdobramento municipal (cTribMun, 3 dígitos).
alter table public.nfse_service_types
  add column if not exists national_code text,                   -- cTribNac: 6 dígitos (item + subitem LC 116 + desdobro nacional)
  add column if not exists nbs_code text;                        -- cNBS: 9 dígitos

-- 3) Notas emitidas (uma linha por DPS enviada).
create table if not exists public.nfse_documents (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default private.current_company_id() references public.companies(id) on delete cascade,
  client_id uuid references public.clients(id) on delete set null,
  invoice_id uuid references public.invoices(id) on delete set null,
  service_type_id uuid references public.nfse_service_types(id) on delete set null,
  environment text not null check (environment in ('homologacao','producao')),
  series text not null,
  number bigint not null,
  dps_id text not null,
  competence date not null,
  amount numeric(15,2) not null check (amount > 0),
  description text not null,
  status text not null default 'pendente' check (status in ('pendente','autorizada','rejeitada','erro')),
  access_key text,
  nfse_number text,
  dps_xml text,
  nfse_xml text,
  response jsonb,
  error_message text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, environment, series, number)
);

create index if not exists nfse_documents_company_created_idx on public.nfse_documents (company_id, created_at desc);
create index if not exists nfse_documents_invoice_idx on public.nfse_documents (invoice_id);

alter table public.nfse_documents enable row level security;

drop policy if exists nfse_documents_s on public.nfse_documents;
create policy nfse_documents_s on public.nfse_documents for select
  using (company_id = (select private.current_company_id()) and (select private.can('financeiro','read')));

drop policy if exists nfse_documents_i on public.nfse_documents;
create policy nfse_documents_i on public.nfse_documents for insert
  with check (company_id = (select private.current_company_id()) and (select private.can('financeiro','edit')));

drop policy if exists nfse_documents_u on public.nfse_documents;
create policy nfse_documents_u on public.nfse_documents for update
  using (company_id = (select private.current_company_id()) and (select private.can('financeiro','edit')))
  with check (company_id = (select private.current_company_id()));

-- Sem política de DELETE: nota emitida não se apaga, se cancela (evento na Sefin).
