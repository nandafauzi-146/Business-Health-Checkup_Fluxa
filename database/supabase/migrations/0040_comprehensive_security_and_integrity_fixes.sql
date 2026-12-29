-- ==============================================================================
-- 0040_comprehensive_security_and_integrity_fixes.sql
-- Perbaikan menyeluruh keamanan multi-tenant, RLS, integritas stok/keuangan,
-- webhook Midtrans atomik, audit log, dan indeks komposit.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Kunci Akses Langganan: Pastikan admin & kasir juga terkunci saat langganan
--    / trial pemilik bisnis habis (bukan hanya owner).
-- ------------------------------------------------------------------------------
create or replace function public.is_admin_or_owner()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select public.owner_has_active_access(auth.uid())
  or exists (
    select 1
    from public.profiles p
    join public.businesses b on b.id = p.business_id
    where p.id = auth.uid()
      and p.approval_status = 'approved'
      and p.role = 'admin'
      and public.owner_has_active_access(b.owner_id)
  );
$$;

create or replace function public.is_staff()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select public.owner_has_active_access(auth.uid())
  or exists (
    select 1
    from public.profiles p
    join public.businesses b on b.id = p.business_id
    where p.id = auth.uid()
      and p.approval_status = 'approved'
      and p.role in ('kasir', 'admin')
      and public.owner_has_active_access(b.owner_id)
  );
$$;

-- ------------------------------------------------------------------------------
-- 2. Perbaiki Trigger Profile & Actor Guards (0018, 0029, 0036)
-- ------------------------------------------------------------------------------
-- 2a. Kembalikan 'supabase_auth_admin' agar sinkronisasi email Supabase Auth tidak error
create or replace function public.guard_profile_approval_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') = 'service_role'
    or session_user in ('postgres', 'supabase_admin', 'supabase_auth_admin')
    or public.is_super_admin() then
    return new;
  end if;

  if old.approval_status is distinct from new.approval_status
    or old.approved_at is distinct from new.approved_at
    or old.reviewed_by is distinct from new.reviewed_by
    or old.reviewed_at is distinct from new.reviewed_at
    or old.trial_started_at is distinct from new.trial_started_at
    or old.trial_ends_at is distinct from new.trial_ends_at
    or old.email is distinct from new.email then
    raise exception 'Akses ditolak: status persetujuan dan trial hanya dapat diubah oleh layanan atau Super Admin.';
  end if;

  return new;
end;
$$;

-- 2b. Izinkan super_admin di guard_approved_business_actor (sebelumnya memblokir update_trial_duration_settings)
create or replace function public.guard_approved_business_actor()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') = 'service_role'
    or session_user in ('postgres', 'supabase_admin')
    or public.is_super_admin() then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  if not public.is_staff() then
    raise exception 'Akun belum disetujui atau masa aktif bisnis telah berakhir.';
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

-- 2c. Ubah trg_owner_business_creation menjadi AFTER INSERT OR UPDATE agar tidak melanggar FK profiles(id)
create or replace function public.handle_owner_business_creation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_bid uuid;
begin
  if new.role = 'owner' and new.business_id is null then
    insert into public.businesses (owner_id, name)
    values (new.id, coalesce(nullif(trim(new.full_name), '') || ' Store', 'Toko Fluxa'))
    on conflict (owner_id) do update set name = excluded.name
    returning id into v_bid;

    update public.profiles
    set business_id = v_bid
    where id = new.id and business_id is null;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_owner_business_creation on public.profiles;
create trigger trg_owner_business_creation
  after insert or update of role on public.profiles
  for each row
  when (new.role = 'owner' and new.business_id is null)
  execute function public.handle_owner_business_creation();

revoke all on function public.handle_owner_business_creation() from public, anon, authenticated;

-- 2d. Perbaiki enforce_tenant_isolation agar NULL-safe (IS DISTINCT FROM) dan pasang ke 5 tabel tersisa
create or replace function public.enforce_tenant_isolation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_current_bid uuid;
begin
  if coalesce(auth.role(), '') = 'service_role'
     or session_user in ('postgres', 'supabase_admin') then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  v_current_bid := public.current_business_id();
  if v_current_bid is null and not public.is_super_admin() then
    raise exception 'Akses ditolak: Pengguna tidak terasosiasi dengan bisnis aktif.';
  end if;

  if tg_op = 'INSERT' then
    if new.business_id is null then
      new.business_id := v_current_bid;
    elsif new.business_id is distinct from v_current_bid and not public.is_super_admin() then
      raise exception 'Akses ditolak: Tidak dapat membuat data untuk bisnis lain.';
    end if;
  elsif tg_op = 'UPDATE' then
    if old.business_id is distinct from new.business_id and not public.is_super_admin() then
      raise exception 'Akses ditolak: Pemindahan tenant tidak diizinkan.';
    end if;
    if old.business_id is distinct from v_current_bid and not public.is_super_admin() then
      raise exception 'Akses ditolak: Tidak dapat memperbarui data milik bisnis lain.';
    end if;
  elsif tg_op = 'DELETE' then
    if old.business_id is distinct from v_current_bid and not public.is_super_admin() then
      raise exception 'Akses ditolak: Tidak dapat menghapus data milik bisnis lain.';
    end if;
    return old;
  end if;

  return new;
end;
$$;

revoke all on function public.enforce_tenant_isolation() from public, anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array[
    'promotions',
    'refund_requests',
    'supplier_payables',
    'supplier_payments',
    'debt_categories'
  ]
  loop
    if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = t) then
      execute format('drop trigger if exists trg_tenant_isolation on public.%I', t);
      execute format(
        'create trigger trg_tenant_isolation before insert or update or delete on public.%I for each row execute function public.enforce_tenant_isolation()',
        t
      );
    end if;
  end loop;
end;
$$;

-- 2e. Ganti constraint unik promotions.code global menjadi per-bisnis (business_id, code)
alter table public.promotions drop constraint if exists promotions_code_key;
alter table public.promotions drop constraint if exists promotions_business_code_key;
alter table public.promotions add constraint promotions_business_code_key unique (business_id, code);

-- 2f. Perbaiki trigger updated_at pada refund_requests jika sempat hilang
drop trigger if exists trg_refund_requests_updated_at on public.refund_requests;
create trigger trg_refund_requests_updated_at
  before update on public.refund_requests
  for each row execute function public.handle_updated_at();

-- ------------------------------------------------------------------------------
-- 3. Tutup Kebocoran RLS Lintas-Tenant dari Migrasi 0030 (expenses & expense_categories)
--    serta Perketat RLS product_ingredients, raw_material_sub_ingredients,
--    supplier_payables, supplier_payments, debt_categories
-- ------------------------------------------------------------------------------
-- Backfill expenses yang business_id-nya NULL (akibat bug /api/pos/expense sebelumnya)
update public.expenses e
set business_id = coalesce(
  (select s.business_id from public.shifts s where s.id = e.shift_id),
  (select p.business_id from public.profiles p where p.id = e.created_by),
  (select b.id from public.businesses b order by b.created_at asc limit 1)
)
where e.business_id is null;

update public.expense_categories ec
set business_id = (select b.id from public.businesses b order by b.created_at asc limit 1)
where ec.business_id is null;

-- Drop semua policy 0030 yang tidak memeriksa business_id
drop policy if exists "kasir_insert_shift_expense" on public.expenses;
drop policy if exists "kasir_select_own_shift_expenses" on public.expenses;
drop policy if exists "admin_owner_manage_expenses" on public.expenses;
drop policy if exists "Data biaya operasional hanya untuk admin dan owner bisnis" on public.expenses;

create policy "kasir_insert_shift_expense"
  on public.expenses for insert
  to authenticated
  with check (
    business_id = public.current_business_id()
    and created_by = auth.uid()
    and public.is_staff()
  );

create policy "kasir_select_own_shift_expenses"
  on public.expenses for select
  to authenticated
  using (
    (business_id = public.current_business_id() and (created_by = auth.uid() or public.is_admin_or_owner()))
    or public.is_super_admin()
  );

create policy "admin_owner_manage_expenses"
  on public.expenses for all
  to authenticated
  using (
    (business_id = public.current_business_id() and public.is_admin_or_owner())
    or public.is_super_admin()
  )
  with check (
    (business_id = public.current_business_id() and public.is_admin_or_owner())
    or public.is_super_admin()
  );

drop policy if exists "allow_select_expense_categories_authenticated" on public.expense_categories;
drop policy if exists "allow_select_expense_categories_business_staff" on public.expense_categories;
drop policy if exists "admin_owner_manage_expense_categories" on public.expense_categories;
drop policy if exists "Kategori biaya hanya untuk admin dan owner bisnis" on public.expense_categories;

create policy "allow_select_expense_categories_business_staff"
  on public.expense_categories for select
  to authenticated
  using (
    (business_id = public.current_business_id() and public.is_staff())
    or public.is_super_admin()
  );

create policy "admin_owner_manage_expense_categories"
  on public.expense_categories for all
  to authenticated
  using (
    (business_id = public.current_business_id() and public.is_admin_or_owner())
    or public.is_super_admin()
  )
  with check (
    (business_id = public.current_business_id() and public.is_admin_or_owner())
    or public.is_super_admin()
  );

-- Perketat RLS product_ingredients & raw_material_sub_ingredients agar referensi FK wajib satu bisnis
drop policy if exists "Resep produk hanya dapat dikelola oleh admin bisnis" on public.product_ingredients;
drop policy if exists "product_ingredients_admin_manage" on public.product_ingredients;
create policy "product_ingredients_admin_manage"
  on public.product_ingredients for all
  to authenticated
  using (
    (business_id = public.current_business_id() and public.current_role() = 'admin' and public.is_admin_or_owner())
    or public.is_super_admin()
  )
  with check (
    (
      business_id = public.current_business_id()
      and public.current_role() = 'admin'
      and public.is_admin_or_owner()
      and exists (select 1 from public.products p where p.id = product_id and p.business_id = public.current_business_id())
      and exists (select 1 from public.raw_materials rm where rm.id = raw_material_id and rm.business_id = public.current_business_id())
    )
    or public.is_super_admin()
  );

drop policy if exists "Sub-resep bahan olahan hanya dapat dikelola oleh admin bisnis" on public.raw_material_sub_ingredients;
drop policy if exists "raw_material_sub_ingredients_admin_manage" on public.raw_material_sub_ingredients;
create policy "raw_material_sub_ingredients_admin_manage"
  on public.raw_material_sub_ingredients for all
  to authenticated
  using (
    (business_id = public.current_business_id() and public.current_role() = 'admin' and public.is_admin_or_owner())
    or public.is_super_admin()
  )
  with check (
    (
      business_id = public.current_business_id()
      and public.current_role() = 'admin'
      and public.is_admin_or_owner()
      and exists (select 1 from public.raw_materials p where p.id = parent_material_id and p.business_id = public.current_business_id())
      and exists (select 1 from public.raw_materials s where s.id = sub_material_id and s.business_id = public.current_business_id())
    )
    or public.is_super_admin()
  );

-- Pastikan RLS supplier_payables & supplier_payments tenant-scoped
drop policy if exists "Hutang supplier hanya untuk admin dan owner" on public.supplier_payables;
drop policy if exists "Hutang & Piutang hanya untuk admin dan owner bisnis" on public.supplier_payables;
create policy "Hutang & Piutang hanya untuk admin dan owner bisnis"
  on public.supplier_payables for all
  to authenticated
  using (
    (business_id = public.current_business_id() and public.is_admin_or_owner())
    or public.is_super_admin()
  )
  with check (
    (business_id = public.current_business_id() and public.is_admin_or_owner())
    or public.is_super_admin()
  );

drop policy if exists "Pembayaran hutang supplier hanya untuk admin dan owner" on public.supplier_payments;
drop policy if exists "Pembayaran hutang hanya untuk admin dan owner bisnis" on public.supplier_payments;
create policy "Pembayaran hutang hanya untuk admin dan owner bisnis"
  on public.supplier_payments for all
  to authenticated
  using (
    (business_id = public.current_business_id() and public.is_admin_or_owner())
    or public.is_super_admin()
  )
  with check (
    (business_id = public.current_business_id() and public.is_admin_or_owner())
    or public.is_super_admin()
  );

-- ------------------------------------------------------------------------------
-- 4. Perbaiki Views: v_monthly_revenue_cogs (tidak melipatgandakan omzet)
--    & v_daily_sales_summary (WIB Asia/Jakarta).
--    (v_raw_materials_summary di-drop & dibuat ulang di bagian 5 setelah alter kolom.)
-- ------------------------------------------------------------------------------
create or replace view public.v_monthly_revenue_cogs
with (security_invoker = true)
as
with item_cogs as (
  select
    sale_id,
    coalesce(sum(buy_price * quantity), 0)::bigint as cogs
  from public.sale_items
  group by sale_id
)
select
  to_char(date_trunc('month', s.created_at at time zone 'Asia/Jakarta'), 'YYYY-MM') as month,
  count(s.id)::integer as total_orders,
  coalesce(sum(s.final_amount), 0)::integer as gross_revenue,
  coalesce(sum(coalesce(ic.cogs, 0)), 0)::integer as cogs,
  coalesce(sum(s.final_amount - coalesce(ic.cogs, 0)), 0)::integer as gross_profit
from public.sales s
left join item_cogs ic on ic.sale_id = s.id
where s.status = 'completed'
group by date_trunc('month', s.created_at at time zone 'Asia/Jakarta')
order by month desc;

create or replace view public.v_daily_sales_summary
with (security_invoker = true)
as
select
  (s.created_at at time zone 'Asia/Jakarta')::date as sale_date,
  count(s.id)::integer as transaction_count,
  coalesce(sum(s.final_amount), 0)::integer as total_revenue,
  coalesce(sum(case when s.payment_method = 'cash' then s.final_amount else 0 end), 0)::integer as cash_revenue,
  coalesce(sum(case when s.payment_method in ('non_cash', 'qris', 'transfer') then s.final_amount else 0 end), 0)::integer as non_cash_revenue,
  coalesce(sum(case when s.payment_method = 'credit' then s.final_amount else 0 end), 0)::integer as credit_revenue
from public.sales s
where s.status = 'completed'
group by (s.created_at at time zone 'Asia/Jakarta')::date
order by sale_date desc;

-- ------------------------------------------------------------------------------
-- 5. Perlebar Presisi Stok Bahan Baku ke numeric(14,4) (atasi pembulatan 4g -> 0kg)
--    dan tambahkan SET search_path pada fungsi 0035
-- ------------------------------------------------------------------------------
drop view if exists public.v_raw_materials_summary;

alter table public.raw_materials
  alter column stock type numeric(14,4),
  alter column min_stock type numeric(14,4);

alter table public.raw_material_movements
  alter column quantity type numeric(14,4),
  alter column previous_stock type numeric(14,4),
  alter column current_stock type numeric(14,4);

create or replace view public.v_raw_materials_summary
with (security_invoker = true)
as
select
  rm.id,
  rm.business_id,
  rm.name,
  rm.sku,
  rm.material_type,
  rm.stock,
  rm.min_stock,
  rm.unit,
  rm.cost_per_unit,
  rm.batch_yield,
  case
    when rm.stock <= 0 then 'out_of_stock'
    when rm.stock <= rm.min_stock then 'low_stock'
    else 'safe'
  end as stock_status,
  case
    when rm.stock <= rm.min_stock then true
    else false
  end as is_need_restock,
  count(distinct pi.id) as products_count,
  count(distinct rsi.id) as sub_ingredients_count,
  rm.updated_at
from public.raw_materials rm
left join public.product_ingredients pi on pi.raw_material_id = rm.id
left join public.raw_material_sub_ingredients rsi on rsi.parent_material_id = rm.id
group by rm.id, rm.business_id, rm.name, rm.sku, rm.material_type, rm.stock, rm.min_stock, rm.unit, rm.cost_per_unit, rm.batch_yield, rm.updated_at;

revoke all on public.v_raw_materials_summary from public, anon;
grant select on public.v_raw_materials_summary to authenticated;

alter function public.convert_ingredient_unit(numeric, text, text, numeric) set search_path = public;
alter function public.calculate_recipe_ingredient_costs(jsonb) set search_path = public;

-- ------------------------------------------------------------------------------
-- 6. Perbaiki Shift, Pengeluaran Kasir, & Penutupan Shift (0002, 0029, 0030)
-- ------------------------------------------------------------------------------
-- Hapus constraint expected_cash >= 0 agar shift tetap bisa ditutup saat biaya laci > kas masuk
alter table public.shifts drop constraint if exists shifts_expected_cash_check;

-- Cegah race condition 2 shift terbuka sekaligus untuk kasir yang sama
create unique index if not exists uq_shifts_one_open_per_cashier
  on public.shifts (business_id, cashier_id)
  where status = 'open';

create or replace function public.open_shift(
  p_initial_cash integer,
  p_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cashier_id uuid := auth.uid();
  v_business_id uuid := public.current_business_id();
  v_existing_shift uuid;
  v_shift_id uuid;
begin
  if v_cashier_id is null or not public.is_staff() then
    raise exception 'Akses ditolak: Akun belum aktif atau langganan usaha telah berakhir.';
  end if;

  if v_business_id is null then
    raise exception 'Akun belum terasosiasi dengan bisnis aktif.';
  end if;

  if p_initial_cash is null or p_initial_cash < 0 then
    raise exception 'Nominal kas awal modal tidak valid.';
  end if;

  select id into v_existing_shift
  from public.shifts
  where cashier_id = v_cashier_id
    and business_id = v_business_id
    and status = 'open'
  limit 1;

  if v_existing_shift is not null then
    raise exception 'Anda masih memiliki shift yang aktif (ID: %). Tutup shift lama terlebih dahulu.', v_existing_shift;
  end if;

  insert into public.shifts (cashier_id, business_id, initial_cash, note, status)
  values (v_cashier_id, v_business_id, p_initial_cash, p_note, 'open')
  returning id into v_shift_id;

  return v_shift_id;
end;
$$;

create or replace function public.submit_cashier_expense(
  p_amount integer,
  p_description text,
  p_category_id uuid default null,
  p_shift_id uuid default null,
  p_cash_impact boolean default true,
  p_receipt_url text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_business_id uuid := public.current_business_id();
  v_shift_id uuid;
  v_shift public.shifts%rowtype;
  v_expense_id uuid;
  v_expense_date date := (now() at time zone 'Asia/Jakarta')::date;
begin
  if v_user_id is null or not public.is_staff() then
    raise exception 'Pengguna harus login dengan akun aktif untuk mencatat pengeluaran.';
  end if;

  if v_business_id is null then
    raise exception 'Pengguna tidak terasosiasi dengan bisnis aktif.';
  end if;

  if p_amount is null or p_amount <= 0 then
    raise exception 'Nominal pengeluaran harus lebih besar dari 0.';
  end if;

  if p_description is null or trim(p_description) = '' then
    raise exception 'Alasan / keterangan pengeluaran wajib diisi.';
  end if;

  if p_category_id is not null and not exists (
    select 1 from public.expense_categories
    where id = p_category_id and business_id = v_business_id
  ) then
    raise exception 'Kategori pengeluaran tidak valid untuk bisnis Anda.';
  end if;

  v_shift_id := p_shift_id;
  if v_shift_id is null then
    select * into v_shift
    from public.shifts
    where cashier_id = v_user_id
      and business_id = v_business_id
      and status = 'open'
    order by opened_at desc
    limit 1;

    if found then
      v_shift_id := v_shift.id;
    end if;
  else
    select * into v_shift from public.shifts where id = v_shift_id;
    if not found or v_shift.status <> 'open' then
      raise exception 'Shift tidak valid atau sudah ditutup.';
    end if;
    if v_shift.business_id is distinct from v_business_id then
      raise exception 'Akses ditolak: Shift ini milik bisnis lain.';
    end if;
    if v_shift.cashier_id is distinct from v_user_id and not public.is_admin_or_owner() then
      raise exception 'Akses ditolak: Anda hanya dapat mencatat biaya pada shift Anda sendiri.';
    end if;
  end if;

  -- Trigger trg_audit_expenses_created (0016) otomatis menulis audit log — tidak perlu duplikat manual
  insert into public.expenses (
    business_id,
    shift_id,
    category_id,
    amount,
    description,
    expense_date,
    status,
    cash_impact,
    receipt_url,
    created_by
  ) values (
    v_business_id,
    v_shift_id,
    p_category_id,
    p_amount,
    trim(p_description),
    v_expense_date,
    'approved',
    coalesce(p_cash_impact, true),
    p_receipt_url,
    v_user_id
  ) returning id into v_expense_id;

  return v_expense_id;
end;
$$;

create or replace function public.verify_cashier_expense(
  p_expense_id uuid,
  p_action text,
  p_reason text default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_business_id uuid := public.current_business_id();
  v_expense public.expenses%rowtype;
  v_new_status text;
begin
  if not public.is_admin_or_owner() then
    raise exception 'Akses ditolak: Hanya Admin atau Owner yang berwenang memverifikasi pengeluaran.';
  end if;

  if v_business_id is null and not public.is_super_admin() then
    raise exception 'Pengguna tidak terasosiasi dengan bisnis aktif.';
  end if;

  if p_action not in ('approve', 'reject', 'clarification') then
    raise exception 'Aksi verifikasi tidak valid. Gunakan approve, reject, atau clarification.';
  end if;

  if p_action in ('reject', 'clarification') and (p_reason is null or trim(p_reason) = '') then
    raise exception 'Alasan wajib diisi saat menolak atau meminta klarifikasi pengeluaran.';
  end if;

  select * into v_expense from public.expenses where id = p_expense_id for update;
  if not found then
    raise exception 'Data pengeluaran tidak ditemukan.';
  end if;

  if v_expense.business_id is distinct from v_business_id and not public.is_super_admin() then
    raise exception 'Akses ditolak: Data pengeluaran ini milik bisnis lain.';
  end if;

  if p_action = 'approve' then
    v_new_status := 'approved';
  elsif p_action = 'reject' then
    v_new_status := 'rejected';
  else
    v_new_status := 'clarification';
  end if;

  update public.expenses
  set status = v_new_status,
      reviewed_by = v_user_id,
      reviewed_at = now(),
      rejection_reason = case when p_action = 'approve' then null else trim(p_reason) end,
      updated_at = now()
  where id = p_expense_id;

  insert into public.audit_logs (
    user_id,
    business_id,
    action,
    table_name,
    record_id,
    old_data,
    new_data
  ) values (
    v_user_id,
    v_expense.business_id,
    'VERIFY_EXPENSE',
    'expenses',
    p_expense_id,
    jsonb_build_object('old_status', v_expense.status),
    jsonb_build_object('new_status', v_new_status, 'reason', p_reason, 'action', p_action)
  );

  return true;
end;
$$;

drop function if exists public.close_shift(uuid, integer, text);
create or replace function public.close_shift(
  p_shift_id uuid,
  p_final_cash integer,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_business_id uuid := public.current_business_id();
  v_shift public.shifts%rowtype;
  v_cash_sales integer := 0;
  v_shift_expenses integer := 0;
  v_expected_cash integer := 0;
  v_difference integer := 0;
begin
  if v_user_id is null or not public.is_staff() then
    raise exception 'Akses ditolak: Akun tidak aktif.';
  end if;

  if v_business_id is null and not public.is_super_admin() then
    raise exception 'Pengguna tidak terasosiasi dengan bisnis aktif.';
  end if;

  select * into v_shift from public.shifts where id = p_shift_id for update;
  if not found then
    raise exception 'Shift tidak ditemukan.';
  end if;

  if v_shift.business_id is distinct from v_business_id and not public.is_super_admin() then
    raise exception 'Akses ditolak: Shift ini milik bisnis lain.';
  end if;

  if v_shift.status = 'closed' then
    raise exception 'Shift ini sudah ditutup sebelumnya.';
  end if;

  if v_shift.cashier_id is distinct from v_user_id and not public.is_admin_or_owner() then
    raise exception 'Akses ditolak: Anda tidak memiliki akses untuk menutup shift ini.';
  end if;

  if p_final_cash is null or p_final_cash < 0 then
    raise exception 'Nominal kas akhir fisik tidak valid.';
  end if;

  select coalesce(sum(final_amount), 0) into v_cash_sales
  from public.sales
  where shift_id = p_shift_id
    and business_id = v_shift.business_id
    and payment_method = 'cash'
    and status = 'completed';

  select coalesce(sum(amount), 0) into v_shift_expenses
  from public.expenses
  where shift_id = p_shift_id
    and business_id = v_shift.business_id
    and cash_impact = true
    and status <> 'rejected';

  v_expected_cash := v_shift.initial_cash + v_cash_sales - v_shift_expenses;
  v_difference := p_final_cash - v_expected_cash;

  -- Trigger trg_audit_shifts_change (0016) otomatis mencatat CLOSE_SHIFT (hindari duplikat log)
  update public.shifts
  set closed_at = now(),
      final_cash = p_final_cash,
      expected_cash = v_expected_cash,
      difference = v_difference,
      note = coalesce(p_note, note),
      status = 'closed',
      updated_at = now()
  where id = p_shift_id;

  return jsonb_build_object(
    'shift_id', p_shift_id,
    'initial_cash', v_shift.initial_cash,
    'cash_sales', v_cash_sales,
    'cash_expenses', v_shift_expenses,
    'expected_cash', v_expected_cash,
    'final_cash', p_final_cash,
    'difference', v_difference
  );
end;
$$;

-- ------------------------------------------------------------------------------
-- 7. Perbaiki RPC Penjualan, Void, Stok, Resep, & Refund (Tenant-Safe + Guards 0019)
-- ------------------------------------------------------------------------------
-- Perbaiki audit CREATE_SALE agar tidak mencatat final_amount = 0 saat INSERT awal
drop trigger if exists trg_audit_sales_created on public.sales;

create or replace function public.create_sale(
  p_shift_id uuid,
  p_payment_method text,
  p_discount integer default 0,
  p_items jsonb default '[]'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cashier_id uuid;
  v_business_id uuid;
  v_sale_id uuid;
  v_invoice_number text;
  v_shift public.shifts%rowtype;
  v_total_amount integer := 0;
  v_final_amount integer := 0;
  v_discount integer := coalesce(p_discount, 0);
  v_item record;
  v_product public.products%rowtype;
  v_subtotal integer;
  v_ingredient record;
  v_raw_mat public.raw_materials%rowtype;
  v_qty_needed numeric;
  v_converted_needed numeric;
  v_actual_deducted numeric;
begin
  v_cashier_id := auth.uid();
  if v_cashier_id is null or not public.is_staff() then
    raise exception 'Pengguna harus login dengan akun aktif untuk memproses transaksi.';
  end if;

  v_business_id := public.current_business_id();
  if v_business_id is null then
    raise exception 'Pengguna tidak terasosiasi dengan bisnis aktif.';
  end if;

  if v_discount < 0 then
    raise exception 'Diskon tidak boleh bernilai negatif.';
  end if;

  select * into v_shift from public.shifts where id = p_shift_id for update;
  if not found or v_shift.status != 'open' then
    raise exception 'Shift tidak valid atau sudah ditutup.';
  end if;

  if v_shift.business_id is distinct from v_business_id and not public.is_super_admin() then
    raise exception 'Akses ditolak: Shift ini milik bisnis lain.';
  end if;

  if v_shift.cashier_id is distinct from v_cashier_id and not public.is_admin_or_owner() then
    raise exception 'Akses ditolak: Transaksi hanya dapat diproses pada shift milik Anda.';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Keranjang belanja tidak boleh kosong.';
  end if;

  if p_payment_method not in ('cash', 'non_cash') then
    raise exception 'Metode pembayaran tidak valid.';
  end if;

  v_invoice_number := 'TRKFLX-' || to_char(now() at time zone 'Asia/Jakarta', 'YYYYMMDD') || '-' || upper(substr(md5(random()::text), 1, 6));

  insert into public.sales (
    invoice_number,
    shift_id,
    cashier_id,
    business_id,
    total_amount,
    discount,
    final_amount,
    payment_method,
    payment_status,
    status
  ) values (
    v_invoice_number,
    p_shift_id,
    v_cashier_id,
    v_business_id,
    0,
    v_discount,
    0,
    p_payment_method,
    'paid',
    'completed'
  ) returning id into v_sale_id;

  for v_item in select * from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer)
  loop
    if v_item.quantity is null or v_item.quantity <= 0 then
      raise exception 'Jumlah barang harus lebih besar dari 0.';
    end if;

    select * into v_product from public.products where id = v_item.product_id for update;
    if not found then
      raise exception 'Produk tidak ditemukan.';
    end if;

    if v_product.business_id is distinct from v_business_id and not public.is_super_admin() then
      raise exception 'Akses ditolak: Produk "%" bukan milik bisnis Anda.', v_product.name;
    end if;

    if not v_product.is_active then
      raise exception 'Produk "%" sedang tidak aktif.', v_product.name;
    end if;

    if v_product.stock < v_item.quantity then
      raise exception 'Stok untuk produk "%" tidak mencukupi (sisa: %, diminta: %).',
        v_product.name, v_product.stock, v_item.quantity;
    end if;

    v_subtotal := v_product.sell_price * v_item.quantity;
    v_total_amount := v_total_amount + v_subtotal;

    insert into public.sale_items (
      sale_id,
      product_id,
      business_id,
      quantity,
      unit_price,
      buy_price,
      subtotal
    ) values (
      v_sale_id,
      v_product.id,
      v_business_id,
      v_item.quantity,
      v_product.sell_price,
      v_product.buy_price,
      v_subtotal
    );

    update public.products
    set stock = stock - v_item.quantity
    where id = v_product.id;

    insert into public.stock_movements (
      product_id,
      business_id,
      type,
      quantity,
      previous_stock,
      current_stock,
      reference_id,
      note,
      created_by
    ) values (
      v_product.id,
      v_business_id,
      'sale',
      -v_item.quantity,
      v_product.stock,
      v_product.stock - v_item.quantity,
      v_sale_id,
      'Penjualan invoice ' || v_invoice_number,
      v_cashier_id
    );

    -- Kurangi stok bahan baku milik bisnis yang sama dengan konversi satuan akurat
    for v_ingredient in
      select raw_material_id, quantity as qty_per_unit, unit
      from public.product_ingredients
      where product_id = v_product.id
        and business_id = v_business_id
    loop
      v_qty_needed := v_ingredient.qty_per_unit * v_item.quantity;

      select * into v_raw_mat
      from public.raw_materials
      where id = v_ingredient.raw_material_id
        and business_id = v_business_id
      for update;

      if found then
        v_converted_needed := public.convert_ingredient_unit(
          v_qty_needed,
          v_ingredient.unit,
          v_raw_mat.unit,
          1.0
        );
        v_actual_deducted := least(greatest(0, v_raw_mat.stock), greatest(0, v_converted_needed));

        update public.raw_materials
        set stock = greatest(0, stock - v_actual_deducted),
            updated_at = now()
        where id = v_raw_mat.id;

        insert into public.raw_material_movements (
          raw_material_id,
          business_id,
          type,
          quantity,
          previous_stock,
          current_stock,
          reference_id,
          note,
          created_by
        ) values (
          v_raw_mat.id,
          v_business_id,
          'sale_usage',
          -v_actual_deducted,
          v_raw_mat.stock,
          greatest(0, v_raw_mat.stock - v_actual_deducted),
          v_sale_id,
          'Pemakaian bahan untuk invoice ' || v_invoice_number || ' (' || v_product.name || ' x' || v_item.quantity || ')',
          v_cashier_id
        );
      end if;
    end loop;
  end loop;

  if v_discount > v_total_amount then
    raise exception 'Diskon tidak boleh melebihi total belanja.';
  end if;

  v_final_amount := v_total_amount - v_discount;

  update public.sales
  set total_amount = v_total_amount,
      final_amount = v_final_amount
  where id = v_sale_id;

  -- Catat audit log setelah total & final_amount selesai dihitung
  insert into public.audit_logs (
    user_id,
    business_id,
    action,
    table_name,
    record_id,
    new_data
  ) values (
    v_cashier_id,
    v_business_id,
    'CREATE_SALE',
    'sales',
    v_sale_id,
    jsonb_build_object(
      'invoice_number', v_invoice_number,
      'total_amount', v_total_amount,
      'discount', v_discount,
      'final_amount', v_final_amount,
      'payment_method', p_payment_method
    )
  );

  return v_sale_id;
end;
$$;

-- Perbaiki void_sale: kembalikan jumlah tepat dari raw_material_movements (tidak 1000x!),
-- cek NULL-safe business_id, dan selesaikan refund_requests pending terkait
create or replace function public.void_sale(
  p_sale_id uuid,
  p_reason text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sale public.sales%rowtype;
  v_item record;
  v_product public.products%rowtype;
  v_usage record;
  v_raw_mat public.raw_materials%rowtype;
  v_qty_return numeric;
  v_business_id uuid := public.current_business_id();
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null or not public.is_admin_or_owner() then
    raise exception 'Akses ditolak: Hanya Admin atau Owner yang dapat melakukan void transaksi.';
  end if;

  if v_business_id is null and not public.is_super_admin() then
    raise exception 'Pengguna tidak terasosiasi dengan bisnis aktif.';
  end if;

  select * into v_sale from public.sales where id = p_sale_id for update;
  if not found then
    raise exception 'Transaksi penjualan tidak ditemukan.';
  end if;

  if v_sale.business_id is distinct from v_business_id and not public.is_super_admin() then
    raise exception 'Akses ditolak: Transaksi ini milik bisnis lain.';
  end if;

  if v_sale.status = 'voided' then
    raise exception 'Transaksi ini sudah divoid sebelumnya.';
  end if;

  if p_reason is null or trim(p_reason) = '' then
    raise exception 'Alasan pembatalan (void) wajib diisi.';
  end if;

  for v_item in
    select product_id, quantity from public.sale_items where sale_id = p_sale_id
  loop
    select * into v_product from public.products where id = v_item.product_id for update;
    if found then
      update public.products
      set stock = stock + v_item.quantity
      where id = v_item.product_id;

      insert into public.stock_movements (
        product_id,
        business_id,
        type,
        quantity,
        previous_stock,
        current_stock,
        reference_id,
        note,
        created_by
      ) values (
        v_item.product_id,
        v_sale.business_id,
        'void_return',
        v_item.quantity,
        v_product.stock,
        v_product.stock + v_item.quantity,
        p_sale_id,
        'Void invoice ' || v_sale.invoice_number || ': ' || coalesce(trim(p_reason), 'Tanpa alasan'),
        v_user_id
      );
    end if;
  end loop;

  -- Kembalikan stok bahan baku persis sebesar delta yang pernah dipotong (sudah terkonversi & ter-clamp)
  for v_usage in
    select raw_material_id, sum(abs(quantity)) as total_deducted
    from public.raw_material_movements
    where reference_id = p_sale_id
      and business_id = v_sale.business_id
      and type = 'sale_usage'
    group by raw_material_id
  loop
    v_qty_return := coalesce(v_usage.total_deducted, 0);
    if v_qty_return > 0 then
      select * into v_raw_mat
      from public.raw_materials
      where id = v_usage.raw_material_id
        and business_id = v_sale.business_id
      for update;

      if found then
        update public.raw_materials
        set stock = stock + v_qty_return,
            updated_at = now()
        where id = v_raw_mat.id;

        insert into public.raw_material_movements (
          raw_material_id,
          business_id,
          type,
          quantity,
          previous_stock,
          current_stock,
          reference_id,
          note,
          created_by
        ) values (
          v_raw_mat.id,
          v_sale.business_id,
          'void_return',
          v_qty_return,
          v_raw_mat.stock,
          v_raw_mat.stock + v_qty_return,
          p_sale_id,
          'Void return bahan baku dari invoice ' || v_sale.invoice_number,
          v_user_id
        );
      end if;
    end if;
  end loop;

  delete from public.receivables where sale_id = p_sale_id;

  update public.sales
  set status = 'voided',
      void_reason = trim(p_reason),
      voided_by = v_user_id,
      voided_at = now(),
      updated_at = now()
  where id = p_sale_id;

  -- Tutup pengajuan refund pending terkait transaksi ini jika divoid langsung oleh admin/owner
  update public.refund_requests
  set status = 'approved',
      reviewed_by = v_user_id,
      reviewed_at = now()
  where sale_id = p_sale_id
    and business_id = v_sale.business_id
    and status = 'pending';

  return true;
end;
$$;

-- Perbaiki adjust_stock: NULL-safe business_id
create or replace function public.adjust_stock(
  p_product_id uuid,
  p_type text,
  p_quantity integer,
  p_note text default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_product public.products%rowtype;
  v_new_stock integer;
  v_business_id uuid := public.current_business_id();
  v_effective_quantity integer;
begin
  if not public.is_admin_or_owner() then
    raise exception 'Akses ditolak: Hanya Admin atau Owner yang dapat menyesuaikan stok.';
  end if;

  if v_business_id is null and not public.is_super_admin() then
    raise exception 'Pengguna tidak terasosiasi dengan bisnis aktif.';
  end if;

  select * into v_product from public.products where id = p_product_id for update;
  if not found then
    raise exception 'Produk tidak ditemukan.';
  end if;

  if v_product.business_id is distinct from v_business_id and not public.is_super_admin() then
    raise exception 'Akses ditolak: Produk ini milik bisnis lain.';
  end if;

  if p_type = 'in' then
    if p_quantity is null or p_quantity <= 0 then raise exception 'Jumlah stok masuk harus lebih dari 0.'; end if;
    v_new_stock := v_product.stock + p_quantity;
    v_effective_quantity := p_quantity;
  elsif p_type = 'out' then
    if p_quantity is null or p_quantity <= 0 then raise exception 'Jumlah stok keluar harus lebih dari 0.'; end if;
    if v_product.stock < p_quantity then raise exception 'Stok tidak mencukupi.'; end if;
    v_new_stock := v_product.stock - p_quantity;
    v_effective_quantity := -p_quantity;
  elsif p_type = 'adjustment' then
    if p_quantity is null or p_quantity < 0 then raise exception 'Nilai penyesuaian stok akhir tidak boleh negatif.'; end if;
    v_new_stock := p_quantity;
    v_effective_quantity := v_new_stock - v_product.stock;
  else
    raise exception 'Tipe pergerakan stok tidak valid.';
  end if;

  update public.products set stock = v_new_stock where id = p_product_id;

  insert into public.stock_movements (
    product_id,
    business_id,
    type,
    quantity,
    previous_stock,
    current_stock,
    note,
    created_by
  ) values (
    p_product_id,
    v_product.business_id,
    p_type,
    v_effective_quantity,
    v_product.stock,
    v_new_stock,
    coalesce(p_note, 'Penyesuaian stok'),
    auth.uid()
  );

  return v_new_stock;
end;
$$;

-- Perbaiki produce_semi_finished_material & adjust_raw_material_stock:
-- filter sub_material dengan business_id dan konversi satuan saat menjumlah v_total_recipe_qty
create or replace function public.produce_semi_finished_material(
  p_material_id uuid,
  p_produced_quantity numeric,
  p_note text default null
)
returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
  v_parent public.raw_materials%rowtype;
  v_sub record;
  v_sub_mat public.raw_materials%rowtype;
  v_needed_qty numeric;
  v_converted_needed numeric;
  v_batch_ratio numeric;
  v_total_batch_cost numeric := 0;
  v_unit_cost numeric;
  v_user_id uuid := auth.uid();
  v_business_id uuid := public.current_business_id();
  v_new_stock numeric;
  v_total_recipe_qty numeric := 0;
begin
  if v_user_id is null or v_business_id is null then
    raise exception 'Pengguna harus login dan terasosiasi dengan bisnis.';
  end if;

  if (public.current_role() <> 'admin' or not public.is_admin_or_owner()) and not public.is_super_admin() then
    raise exception 'Akses ditolak: Pengelolaan dan produksi bahan olahan hanya dapat dilakukan oleh Admin aktif.';
  end if;

  if p_produced_quantity is null or p_produced_quantity <= 0 then
    raise exception 'Jumlah produksi harus lebih besar dari 0.';
  end if;

  select * into v_parent from public.raw_materials where id = p_material_id for update;
  if not found then
    raise exception 'Bahan olahan tidak ditemukan.';
  end if;

  if v_parent.business_id is distinct from v_business_id and not public.is_super_admin() then
    raise exception 'Akses ditolak: Bahan bukan milik bisnis Anda.';
  end if;

  if v_parent.material_type <> 'semi_finished' then
    raise exception 'Hanya bahan tipe olahan/setengah jadi yang dapat diproduksi melalui sub-resep.';
  end if;

  -- Normalisasi satuan sub-resep ke satuan parent agar penjumlahan campur kg+g akurat
  select coalesce(sum(public.convert_ingredient_unit(quantity, unit, v_parent.unit, 1.0)), 0)
  into v_total_recipe_qty
  from public.raw_material_sub_ingredients
  where parent_material_id = p_material_id
    and business_id = v_parent.business_id;

  if v_total_recipe_qty <= 0 then
    raise exception 'Bumbu olahan belum memiliki komposisi bahan penyusun.';
  end if;

  v_batch_ratio := p_produced_quantity / coalesce(nullif(v_parent.batch_yield, 0), v_total_recipe_qty);

  for v_sub in
    select sub_material_id, quantity, unit
    from public.raw_material_sub_ingredients
    where parent_material_id = p_material_id
      and business_id = v_parent.business_id
  loop
    v_needed_qty := v_sub.quantity * v_batch_ratio;

    select * into v_sub_mat
    from public.raw_materials
    where id = v_sub.sub_material_id
      and business_id = v_parent.business_id
    for update;

    if not found then
      raise exception 'Bahan rempah penyusun tidak ditemukan pada bisnis Anda.';
    end if;

    v_converted_needed := public.convert_ingredient_unit(v_needed_qty, v_sub.unit, v_sub_mat.unit, 1.0);
    if v_sub_mat.stock < v_converted_needed then
      raise exception 'Stok bahan mentah "%" tidak mencukupi untuk membuat % % % (sisa: % %, butuh: % %).',
        v_sub_mat.name, p_produced_quantity, v_parent.unit, v_parent.name,
        v_sub_mat.stock, v_sub_mat.unit, v_converted_needed, v_sub_mat.unit;
    end if;
  end loop;

  for v_sub in
    select sub_material_id, quantity, unit
    from public.raw_material_sub_ingredients
    where parent_material_id = p_material_id
      and business_id = v_parent.business_id
  loop
    v_needed_qty := v_sub.quantity * v_batch_ratio;

    select * into v_sub_mat
    from public.raw_materials
    where id = v_sub.sub_material_id
      and business_id = v_parent.business_id;

    v_converted_needed := public.convert_ingredient_unit(v_needed_qty, v_sub.unit, v_sub_mat.unit, 1.0);
    v_total_batch_cost := v_total_batch_cost + (v_converted_needed * v_sub_mat.cost_per_unit);

    update public.raw_materials
    set stock = stock - v_converted_needed,
        updated_at = now()
    where id = v_sub_mat.id;

    insert into public.raw_material_movements (
      raw_material_id, business_id, type, quantity, previous_stock, current_stock, reference_id, note, created_by
    ) values (
      v_sub_mat.id, v_parent.business_id, 'production', -v_converted_needed,
      v_sub_mat.stock, v_sub_mat.stock - v_converted_needed, v_parent.id,
      'Pembuatan bumbu olahan: ' || v_parent.name || ' (' || p_produced_quantity || ' ' || v_parent.unit || ')',
      v_user_id
    );
  end loop;

  if p_produced_quantity > 0 and v_total_batch_cost > 0 then
    v_unit_cost := round(v_total_batch_cost / p_produced_quantity, 2);
  else
    v_unit_cost := v_parent.cost_per_unit;
  end if;

  v_new_stock := v_parent.stock + p_produced_quantity;

  update public.raw_materials
  set stock = v_new_stock,
      cost_per_unit = v_unit_cost,
      updated_at = now()
  where id = v_parent.id;

  insert into public.raw_material_movements (
    raw_material_id, business_id, type, quantity, previous_stock, current_stock, reference_id, note, created_by
  ) values (
    v_parent.id, v_parent.business_id, 'production', p_produced_quantity,
    v_parent.stock, v_new_stock, null,
    coalesce(p_note, 'Hasil olahan/produksi bumbu basah: +' || p_produced_quantity || ' ' || v_parent.unit),
    v_user_id
  );

  return v_new_stock;
end;
$$;

create or replace function public.adjust_raw_material_stock(
  p_raw_material_id uuid,
  p_type text,
  p_quantity numeric,
  p_note text default null
)
returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
  v_material public.raw_materials%rowtype;
  v_new_stock numeric;
  v_user_id uuid := auth.uid();
  v_business_id uuid := public.current_business_id();
  v_delta numeric;
  v_added_qty numeric := 0;
  v_batch_ratio numeric;
  v_sub record;
  v_sub_mat public.raw_materials%rowtype;
  v_needed_qty numeric;
  v_converted_needed numeric;
  v_total_recipe_qty numeric := 0;
begin
  if v_user_id is null or v_business_id is null then
    raise exception 'Pengguna harus login dan terasosiasi dengan bisnis.';
  end if;

  if (public.current_role() <> 'admin' or not public.is_admin_or_owner()) and not public.is_super_admin() then
    raise exception 'Akses ditolak: Pengelolaan stok bahan baku hanya dapat dilakukan oleh Admin aktif.';
  end if;

  if p_quantity is null or p_quantity < 0 then
    raise exception 'Jumlah takaran stok harus angka positif.';
  end if;

  if p_type not in ('in', 'out', 'adjustment') then
    raise exception 'Tipe penyesuaian tidak valid. Gunakan: in, out, atau adjustment.';
  end if;

  select * into v_material from public.raw_materials where id = p_raw_material_id for update;
  if not found then
    raise exception 'Bahan baku tidak ditemukan.';
  end if;

  if v_material.business_id is distinct from v_business_id and not public.is_super_admin() then
    raise exception 'Akses ditolak: Bahan baku bukan milik bisnis Anda.';
  end if;

  if p_type = 'in' then
    v_new_stock := v_material.stock + p_quantity;
    v_delta := p_quantity;
    v_added_qty := p_quantity;
  elsif p_type = 'out' then
    if v_material.stock < p_quantity then
      raise exception 'Stok tidak mencukupi (sisa: % %, diminta keluar: % %).',
        v_material.stock, v_material.unit, p_quantity, v_material.unit;
    end if;
    v_new_stock := v_material.stock - p_quantity;
    v_delta := -p_quantity;
  elsif p_type = 'adjustment' then
    v_new_stock := p_quantity;
    v_delta := p_quantity - v_material.stock;
    if v_delta > 0 then
      v_added_qty := v_delta;
    end if;
  end if;

  if v_material.material_type = 'semi_finished' and v_added_qty > 0 then
    if exists (
      select 1 from public.raw_material_sub_ingredients
      where parent_material_id = p_raw_material_id
        and business_id = v_material.business_id
    ) then
      select coalesce(sum(public.convert_ingredient_unit(quantity, unit, v_material.unit, 1.0)), 0)
      into v_total_recipe_qty
      from public.raw_material_sub_ingredients
      where parent_material_id = p_raw_material_id
        and business_id = v_material.business_id;

      v_batch_ratio := v_added_qty / coalesce(nullif(v_material.batch_yield, 0), nullif(v_total_recipe_qty, 0), 1000);

      for v_sub in
        select sub_material_id, quantity, unit
        from public.raw_material_sub_ingredients
        where parent_material_id = p_raw_material_id
          and business_id = v_material.business_id
      loop
        v_needed_qty := v_sub.quantity * v_batch_ratio;

        select * into v_sub_mat
        from public.raw_materials
        where id = v_sub.sub_material_id
          and business_id = v_material.business_id
        for update;

        if not found then
          raise exception 'Bahan rempah penyusun tidak ditemukan pada bisnis Anda.';
        end if;

        v_converted_needed := public.convert_ingredient_unit(v_needed_qty, v_sub.unit, v_sub_mat.unit, 1.0);
        if v_sub_mat.stock < v_converted_needed then
          raise exception 'Stok bahan mentah "%" tidak mencukupi untuk restock bumbu % (sisa: % %, butuh: % %).',
            v_sub_mat.name, v_material.name,
            v_sub_mat.stock, v_sub_mat.unit, v_converted_needed, v_sub_mat.unit;
        end if;
      end loop;

      for v_sub in
        select sub_material_id, quantity, unit
        from public.raw_material_sub_ingredients
        where parent_material_id = p_raw_material_id
          and business_id = v_material.business_id
      loop
        v_needed_qty := v_sub.quantity * v_batch_ratio;

        select * into v_sub_mat
        from public.raw_materials
        where id = v_sub.sub_material_id
          and business_id = v_material.business_id;

        v_converted_needed := public.convert_ingredient_unit(v_needed_qty, v_sub.unit, v_sub_mat.unit, 1.0);

        update public.raw_materials
        set stock = stock - v_converted_needed,
            updated_at = now()
        where id = v_sub_mat.id;

        insert into public.raw_material_movements (
          raw_material_id, business_id, type, quantity, previous_stock, current_stock, reference_id, note, created_by
        ) values (
          v_sub_mat.id, v_material.business_id, 'production', -v_converted_needed,
          v_sub_mat.stock, v_sub_mat.stock - v_converted_needed, p_raw_material_id,
          'Pemakaian bahan mentah untuk restock bumbu: ' || v_material.name || ' (+' || v_added_qty || ' ' || v_material.unit || ')',
          v_user_id
        );
      end loop;
    end if;
  end if;

  update public.raw_materials
  set stock = v_new_stock,
      updated_at = now()
  where id = p_raw_material_id;

  insert into public.raw_material_movements (
    raw_material_id, business_id, type, quantity, previous_stock, current_stock, note, created_by
  ) values (
    p_raw_material_id, v_material.business_id, p_type, v_delta, v_material.stock, v_new_stock,
    coalesce(p_note, case
      when p_type = 'in' then 'Restock bumbu/bahan masuk'
      when p_type = 'out' then 'Pengeluaran / penyusutan bahan baku'
      else 'Koreksi stok opname bahan baku'
    end),
    v_user_id
  );

  return v_new_stock;
end;
$$;

-- Perbaiki approve_sale_refund_request: tambah filter business_id & gunakan is_admin_or_owner()
create or replace function public.approve_sale_refund_request(
  p_request_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_business_id uuid := public.current_business_id();
  v_request public.refund_requests%rowtype;
begin
  if v_user_id is null or not public.is_admin_or_owner() then
    raise exception 'Akses tidak diizinkan.';
  end if;

  if v_business_id is null and not public.is_super_admin() then
    raise exception 'Akses tidak diizinkan.';
  end if;

  select * into v_request
  from public.refund_requests
  where id = p_request_id
    and (business_id = v_business_id or public.is_super_admin())
  for update;

  if not found or v_request.status <> 'pending' then
    raise exception 'Pengajuan tidak ditemukan atau sudah diproses.';
  end if;

  perform public.void_sale(v_request.sale_id, v_request.reason);

  update public.refund_requests
  set status = 'approved',
      reviewed_by = v_user_id,
      reviewed_at = now()
  where id = p_request_id;

  return true;
end;
$$;

-- Perbaiki update_trial_duration_settings: jangan izinkan non-service_role memalsukan p_actor_id
create or replace function public.update_trial_duration_settings(
  p_new_duration integer,
  p_actor_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid;
  v_setting_id uuid;
  v_prev_duration integer;
  v_diff integer;
  v_config_version uuid;
  v_users_extended integer := 0;
  v_total_additional_days integer := 0;
  v_result jsonb;
begin
  if coalesce(auth.role(), '') = 'service_role' or session_user in ('postgres', 'supabase_admin') then
    v_actor := coalesce(p_actor_id, auth.uid());
  elsif public.is_super_admin() then
    v_actor := auth.uid();
  else
    raise exception 'Akses ditolak: Hanya Super Admin yang dapat mengubah durasi trial.';
  end if;

  if p_new_duration is null or p_new_duration <= 0 then
    raise exception 'Durasi trial harus berupa bilangan bulat lebih dari 0.';
  end if;

  insert into public.system_settings (key, value, description, updated_by)
  values ('trial_duration_days', '7'::jsonb, 'Durasi trial awal akun owner baru (dalam hari)', v_actor)
  on conflict (key) do nothing;

  select id, coalesce((value#>>'{}')::integer, (value)::text::integer, 7)
  into v_setting_id, v_prev_duration
  from public.system_settings
  where key = 'trial_duration_days'
  for update;

  v_config_version := gen_random_uuid();

  update public.system_settings
  set value = to_jsonb(p_new_duration),
      updated_by = v_actor,
      updated_at = now()
  where key = 'trial_duration_days';

  v_diff := p_new_duration - v_prev_duration;

  if v_diff > 0 then
    with eligible_users as (
      select
        p.id,
        p.trial_ends_at as prev_ends_at,
        p.trial_ends_at + make_interval(days => v_diff) as next_ends_at
      from public.profiles p
      where p.role = 'owner'
        and p.approval_status = 'approved'
        and p.trial_ends_at is not null
        and p.trial_ends_at > now()
        and not exists (
          select 1 from public.subscriptions s
          where s.owner_id = p.id
            and s.status in ('active', 'cancelled')
            and s.current_period_end > now()
        )
        and not exists (
          select 1 from public.subscription_payments sp
          where sp.owner_id = p.id
            and sp.status = 'success'
        )
      for update of p
    ),
    updated_profiles as (
      update public.profiles p
      set trial_ends_at = eu.next_ends_at
      from eligible_users eu
      where p.id = eu.id
      returning p.id, eu.prev_ends_at, eu.next_ends_at
    ),
    inserted_history as (
      insert into public.trial_extension_history (
        user_id, previous_duration_days, new_duration_days, additional_days,
        config_version, previous_trial_ends_at, new_trial_ends_at, extended_by, created_at
      )
      select
        up.id, v_prev_duration, p_new_duration, v_diff,
        v_config_version, up.prev_ends_at, up.next_ends_at, v_actor, now()
      from updated_profiles up
      returning id
    )
    select count(*) into v_users_extended from inserted_history;

    v_total_additional_days := v_users_extended * v_diff;
  end if;

  insert into public.audit_logs (
    user_id, action, table_name, record_id, old_data, new_data, created_at
  ) values (
    v_actor, 'SUPER_ADMIN_TRIAL_DURATION_UPDATED', 'system_settings',
    coalesce(v_setting_id, v_config_version),
    jsonb_build_object('trial_duration_days', v_prev_duration::text),
    jsonb_build_object(
      'trial_duration_days', p_new_duration::text,
      'previous_duration_days', v_prev_duration::text,
      'additional_days', greatest(0, v_diff)::text,
      'users_extended', v_users_extended::text,
      'total_additional_days', v_total_additional_days::text,
      'config_version', v_config_version::text
    ),
    now()
  );

  v_result := jsonb_build_object(
    'success', true,
    'previous_duration_days', v_prev_duration,
    'new_duration_days', p_new_duration,
    'additional_days', greatest(0, v_diff),
    'users_extended', v_users_extended,
    'total_additional_days', v_total_additional_days,
    'config_version', v_config_version
  );

  return v_result;
end;
$$;

-- ------------------------------------------------------------------------------
-- 8. Perbaiki RPC Midtrans 0039 (search_path + extensions, FOR UPDATE subscriptions,
--    penambahan atomik, reversal refund, ON CONFLICT DO NOTHING, tutup trial_ends_at)
-- ------------------------------------------------------------------------------
create or replace function public.apply_midtrans_subscription_payment(
  p_order_id text,
  p_status text,
  p_transaction_id text,
  p_paid_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  payment_row public.subscription_payments%rowtype;
  current_row public.subscriptions%rowtype;
  next_start timestamptz;
  next_end timestamptz;
  v_rows_updated integer;
  v_duration_days integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required.';
  end if;

  if p_status not in ('pending', 'success', 'failed', 'expired', 'cancelled', 'refunded') then
    raise exception 'Unsupported payment status.';
  end if;

  select * into payment_row
  from public.subscription_payments
  where order_id = p_order_id
  for update;

  if not found then
    raise exception 'Subscription payment not found.';
  end if;

  if payment_row.status = 'refunded'
    or (payment_row.status = 'success' and p_status <> 'refunded') then
    return;
  end if;

  if p_status = 'refunded' and payment_row.status <> 'success' then
    raise exception 'Only successful payments can be refunded.';
  end if;

  if p_status = 'success' then
    update public.subscription_payments
    set status = 'success',
        gateway_transaction_id = coalesce(p_transaction_id, payment_row.gateway_transaction_id),
        paid_at = coalesce(p_paid_at, now()),
        updated_at = now()
    where id = payment_row.id
      and status <> 'success';

    get diagnostics v_rows_updated = row_count;
    if v_rows_updated = 0 then
      return;
    end if;
  elsif p_status = 'refunded' then
    update public.subscription_payments
    set status = 'refunded',
        gateway_transaction_id = coalesce(p_transaction_id, payment_row.gateway_transaction_id),
        updated_at = now()
    where id = payment_row.id
      and status = 'success';

    get diagnostics v_rows_updated = row_count;
    if v_rows_updated = 0 then
      return;
    end if;
  else
    update public.subscription_payments
    set status = p_status,
        gateway_transaction_id = coalesce(p_transaction_id, payment_row.gateway_transaction_id),
        updated_at = now()
    where id = payment_row.id
      and status not in ('success', 'refunded');
  end if;

  insert into public.midtrans_webhook_events (
    event_hash, order_id, transaction_status, transaction_id
  )
  values (
    encode(sha256(convert_to(p_order_id || ':' || p_status || ':' || coalesce(p_transaction_id, ''), 'UTF8')), 'hex'),
    p_order_id, p_status, p_transaction_id
  )
  on conflict (event_hash) do nothing;

  if p_status = 'refunded' then
    update public.subscriptions
    set status = 'suspended',
        updated_at = now()
    where owner_id = payment_row.owner_id;

    if coalesce(payment_row.amount, 0) > 0 then
      insert into public.platform_ledger_entries (
        entry_type, direction, amount, currency, source_type, source_id
      )
      values (
        'reversal', 'debit', payment_row.amount, 'IDR', 'subscription_payment', payment_row.id
      )
      on conflict (entry_type, source_type, source_id) do nothing;
    end if;

    return;
  end if;

  if p_status <> 'success' then
    return;
  end if;

  -- Setujui owner pending & tutup masa trial lama agar refund di kemudian hari tidak membuka akses trial
  update public.profiles
  set approval_status = 'approved',
      approved_at = coalesce(approved_at, now()),
      reviewed_at = coalesce(reviewed_at, now()),
      trial_ends_at = least(coalesce(trial_ends_at, now()), now())
  where id = payment_row.owner_id;

  v_duration_days := coalesce(payment_row.duration_days, 30);

  select * into current_row
  from public.subscriptions
  where owner_id = payment_row.owner_id
  for update;

  if found and current_row.current_period_end > now() then
    next_start := current_row.current_period_end;
  else
    next_start := now();
  end if;

  next_end := next_start + make_interval(days => v_duration_days);

  insert into public.subscriptions (
    owner_id, plan_id, status, current_period_start, current_period_end, cancel_at_period_end, updated_at
  )
  values (
    payment_row.owner_id, payment_row.plan_id, 'active', next_start, next_end, false, now()
  )
  on conflict (owner_id) do update set
    plan_id = excluded.plan_id,
    status = 'active',
    current_period_start = greatest(now(), public.subscriptions.current_period_end),
    current_period_end = greatest(now(), public.subscriptions.current_period_end) + make_interval(days => v_duration_days),
    cancel_at_period_end = false,
    updated_at = now();

  update public.subscription_payments
  set subscription_id = (select id from public.subscriptions where owner_id = payment_row.owner_id)
  where id = payment_row.id;

  if coalesce(payment_row.amount, 0) > 0 then
    insert into public.platform_ledger_entries (
      entry_type, direction, amount, currency, source_type, source_id
    )
    values (
      'subscription_payment', 'credit', payment_row.amount, 'IDR', 'subscription_payment', payment_row.id
    )
    on conflict (entry_type, source_type, source_id) do nothing;
  end if;
end;
$$;

-- ------------------------------------------------------------------------------
-- 9. Cabut Izin Eksekusi PUBLIC / anon yang Terbuka Kembali di 0029 & 0036
-- ------------------------------------------------------------------------------
revoke all on function public.open_shift(integer, text) from public, anon;
grant execute on function public.open_shift(integer, text) to authenticated;

revoke all on function public.create_sale(uuid, text, integer, jsonb) from public, anon;
grant execute on function public.create_sale(uuid, text, integer, jsonb) to authenticated;

revoke all on function public.void_sale(uuid, text) from public, anon;
grant execute on function public.void_sale(uuid, text) to authenticated;

revoke all on function public.adjust_stock(uuid, text, integer, text) from public, anon;
grant execute on function public.adjust_stock(uuid, text, integer, text) to authenticated;

revoke all on function public.produce_semi_finished_material(uuid, numeric, text) from public, anon;
grant execute on function public.produce_semi_finished_material(uuid, numeric, text) to authenticated;

revoke all on function public.adjust_raw_material_stock(uuid, text, numeric, text) from public, anon;
grant execute on function public.adjust_raw_material_stock(uuid, text, numeric, text) to authenticated;

revoke all on function public.submit_cashier_expense(integer, text, uuid, uuid, boolean, text) from public, anon;
grant execute on function public.submit_cashier_expense(integer, text, uuid, uuid, boolean, text) to authenticated;

revoke all on function public.verify_cashier_expense(uuid, text, text) from public, anon;
grant execute on function public.verify_cashier_expense(uuid, text, text) to authenticated;

revoke all on function public.close_shift(uuid, integer, text) from public, anon;
grant execute on function public.close_shift(uuid, integer, text) to authenticated;

revoke all on function public.approve_sale_refund_request(uuid) from public, anon;
grant execute on function public.approve_sale_refund_request(uuid) to authenticated;

revoke all on function public.get_initial_trial_duration() from public, anon;
grant execute on function public.get_initial_trial_duration() to authenticated, service_role;

revoke all on function public.update_trial_duration_settings(integer, uuid) from public, anon;
grant execute on function public.update_trial_duration_settings(integer, uuid) to authenticated, service_role;

revoke all on function public.apply_midtrans_subscription_payment(text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.apply_midtrans_subscription_payment(text, text, text, timestamptz) to service_role;

-- ------------------------------------------------------------------------------
-- 10. Indeks Komposit Multi-Tenant & Hapus Indeks Duplikat
-- ------------------------------------------------------------------------------
drop index if exists public.idx_expenses_expense_date;

create index if not exists idx_sales_business_created_at
  on public.sales (business_id, created_at desc);

create index if not exists idx_sales_shift_status_method
  on public.sales (shift_id, status, payment_method);

create index if not exists idx_expenses_business_date
  on public.expenses (business_id, expense_date desc);

create index if not exists idx_expenses_shift_cash_status
  on public.expenses (shift_id, cash_impact, status);

create index if not exists idx_audit_logs_business_created_at
  on public.audit_logs (business_id, created_at desc);

create index if not exists idx_stock_movements_business_created_at
  on public.stock_movements (business_id, created_at desc);

create index if not exists idx_raw_material_movements_business_created_at
  on public.raw_material_movements (business_id, created_at desc);

create index if not exists idx_products_business_active
  on public.products (business_id, is_active);

create index if not exists idx_refund_requests_business_status_created_at
  on public.refund_requests (business_id, status, created_at desc);

notify pgrst, 'reload schema';
