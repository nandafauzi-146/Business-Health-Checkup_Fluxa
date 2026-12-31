-- ==============================================================================
-- 0041_backend_deep_audit_hardening.sql
-- Hardening lanjutan pasca deep backend audit:
--   1. apply_midtrans_subscription_payment: cegah auto-approve akun rejected,
--      cegah downgrade cancelled/expired -> pending, dan jangan suspend renewal
--      aktif saat tagihan lama di-refund.
--   2. update_trial_duration_settings: batas atas 1..365 hari (anti DoS overflow).
--   3. promotions: RLS SELECT wajib is_staff() & CHECK percentage <= 100.
--   4. refund_requests: RLS & request_sale_refund wajib is_staff(), partial unique
--      index pending per sale, serta RPC atomik reject_sale_refund_request.
--   5. Indeks partial pending subscription_payments.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. apply_midtrans_subscription_payment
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
  owner_profile public.profiles%rowtype;
  next_start timestamptz;
  next_end timestamptz;
  v_rows_updated integer;
  v_duration_days integer;
  v_has_other_active_payment boolean;
  v_adjusted_end timestamptz;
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

  -- Status terminal & cegah downgrade cancelled/expired -> pending
  if payment_row.status = 'refunded'
    or (payment_row.status = 'success' and p_status <> 'refunded')
    or (payment_row.status in ('cancelled', 'expired', 'failed') and p_status = 'pending') then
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

  v_duration_days := greatest(1, coalesce(payment_row.duration_days, 30));

  if p_status = 'refunded' then
    select * into current_row
    from public.subscriptions
    where owner_id = payment_row.owner_id
    for update;

    if found then
      select exists (
        select 1
        from public.subscription_payments sp
        where sp.owner_id = payment_row.owner_id
          and sp.id <> payment_row.id
          and sp.status = 'success'
      ) into v_has_other_active_payment;

      v_adjusted_end := current_row.current_period_end - make_interval(days => v_duration_days);

      if v_has_other_active_payment and v_adjusted_end > now() then
        update public.subscriptions
        set current_period_end = v_adjusted_end,
            updated_at = now()
        where owner_id = payment_row.owner_id;
      else
        update public.subscriptions
        set status = 'suspended',
            updated_at = now()
        where owner_id = payment_row.owner_id;
      end if;
    end if;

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

  -- Selalu catat kredit ledger untuk pembayaran yang masuk
  if coalesce(payment_row.amount, 0) > 0 then
    insert into public.platform_ledger_entries (
      entry_type, direction, amount, currency, source_type, source_id
    )
    values (
      'subscription_payment', 'credit', payment_row.amount, 'IDR', 'subscription_payment', payment_row.id
    )
    on conflict (entry_type, source_type, source_id) do nothing;
  end if;

  -- Periksa status profil owner: JANGAN auto-approve akun yang sudah ditolak (rejected)
  select * into owner_profile
  from public.profiles
  where id = payment_row.owner_id
  for update;

  if not found or owner_profile.role <> 'owner' then
    return;
  end if;

  if owner_profile.approval_status = 'rejected' then
    insert into public.audit_logs (
      user_id, business_id, action, table_name, record_id, new_data
    )
    values (
      null,
      owner_profile.business_id,
      'REJECTED_OWNER_PAYMENT_RECEIVED',
      'subscription_payments',
      payment_row.id,
      jsonb_build_object(
        'order_id', payment_row.order_id,
        'owner_id', payment_row.owner_id,
        'amount', payment_row.amount,
        'reason', 'Pembayaran masuk untuk akun yang sudah ditolak; perlu rekonsiliasi/refund manual.'
      )
    );
    return;
  end if;

  -- Hanya auto-approve jika pending + jalur subscribe
  if owner_profile.approval_status = 'pending' then
    if owner_profile.registration_path = 'subscribe' then
      update public.profiles
      set approval_status = 'approved',
          approved_at = coalesce(approved_at, now()),
          reviewed_at = coalesce(reviewed_at, now()),
          trial_ends_at = least(coalesce(trial_ends_at, now()), now())
      where id = payment_row.owner_id
        and role = 'owner'
        and approval_status = 'pending'
        and registration_path = 'subscribe';
    else
      -- Jalur trial pending yang entah bagaimana membayar: catat untuk tinjauan manual
      insert into public.audit_logs (
        user_id, business_id, action, table_name, record_id, new_data
      )
      values (
        null,
        owner_profile.business_id,
        'PENDING_TRIAL_PAYMENT_RECEIVED',
        'subscription_payments',
        payment_row.id,
        jsonb_build_object(
          'order_id', payment_row.order_id,
          'owner_id', payment_row.owner_id,
          'amount', payment_row.amount
        )
      );
      return;
    end if;
  elsif owner_profile.approval_status = 'approved' then
    -- Tutup masa trial lama tanpa menimpa approved_at / reviewed_at
    update public.profiles
    set trial_ends_at = least(coalesce(trial_ends_at, now()), now())
    where id = payment_row.owner_id
      and trial_ends_at is not null
      and trial_ends_at > now();
  else
    return;
  end if;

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
end;
$$;

revoke all on function public.apply_midtrans_subscription_payment(text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.apply_midtrans_subscription_payment(text, text, text, timestamptz) to service_role;

-- ------------------------------------------------------------------------------
-- 2. update_trial_duration_settings: batas atas 1..365 hari
-- ------------------------------------------------------------------------------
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

  if p_new_duration is null or p_new_duration < 1 or p_new_duration > 365 then
    raise exception 'Durasi trial harus berupa bilangan bulat antara 1 hingga 365 hari.';
  end if;

  insert into public.system_settings (key, value, description, updated_by)
  values ('trial_duration_days', '7'::jsonb, 'Durasi trial awal akun owner baru (dalam hari)', v_actor)
  on conflict (key) do nothing;

  select id, least(365, greatest(1, coalesce((value#>>'{}')::integer, (value)::text::integer, 7)))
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

revoke all on function public.update_trial_duration_settings(integer, uuid) from public, anon;
grant execute on function public.update_trial_duration_settings(integer, uuid) to authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 3. promotions: RLS SELECT wajib is_staff() & CHECK percentage <= 100
-- ------------------------------------------------------------------------------
drop policy if exists "Promosi dapat dibaca oleh staf bisnis" on public.promotions;
create policy "Promosi dapat dibaca oleh staf bisnis"
  on public.promotions for select
  to authenticated
  using (
    (business_id = public.current_business_id() and public.is_staff())
    or public.is_super_admin()
  );

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'promotions_percentage_max_100'
      and conrelid = 'public.promotions'::regclass
  ) then
    alter table public.promotions
      add constraint promotions_percentage_max_100
      check (type <> 'percentage' or value <= 100) not valid;
  end if;
end;
$$;

-- ------------------------------------------------------------------------------
-- 4. refund_requests: is_staff() enforcement, unique pending index,
--    dan RPC atomik reject_sale_refund_request
-- ------------------------------------------------------------------------------
create or replace function public.request_sale_refund(
  p_sale_id uuid,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_business_id uuid := public.current_business_id();
  v_sale public.sales%rowtype;
  v_request_id uuid;
begin
  if v_user_id is null or public.current_role() <> 'kasir' or not public.is_staff() then
    raise exception 'Hanya Kasir aktif yang dapat mengajukan refund.';
  end if;

  if v_business_id is null then
    raise exception 'Pengguna tidak terasosiasi dengan bisnis aktif.';
  end if;

  if p_reason is null or char_length(trim(p_reason)) < 3 or char_length(trim(p_reason)) > 500 then
    raise exception 'Alasan refund harus berisi 3 hingga 500 karakter.';
  end if;

  select * into v_sale
  from public.sales
  where id = p_sale_id
    and business_id = v_business_id
    and cashier_id = v_user_id
  for update;

  if not found then
    raise exception 'Transaksi tidak ditemukan atau bukan milik Anda.';
  end if;

  if v_sale.status <> 'completed' then
    raise exception 'Hanya transaksi selesai yang dapat diajukan refund.';
  end if;

  if exists (
    select 1 from public.refund_requests
    where sale_id = p_sale_id
      and business_id = v_business_id
      and status = 'pending'
  ) then
    raise exception 'Sudah ada pengajuan refund yang menunggu untuk transaksi ini.';
  end if;

  insert into public.refund_requests (sale_id, business_id, requested_by, reason, status)
  values (p_sale_id, v_business_id, v_user_id, trim(p_reason), 'pending')
  returning id into v_request_id;

  return v_request_id;
end;
$$;

revoke all on function public.request_sale_refund(uuid, text) from public, anon;
grant execute on function public.request_sale_refund(uuid, text) to authenticated;

create or replace function public.reject_sale_refund_request(
  p_request_id uuid,
  p_reject_note text default null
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
  v_clean_note text := nullif(trim(coalesce(p_reject_note, '')), '');
begin
  if v_user_id is null or not public.is_admin_or_owner() then
    raise exception 'Akses tidak diizinkan.';
  end if;

  if v_business_id is null and not public.is_super_admin() then
    raise exception 'Akses tidak diizinkan.';
  end if;

  if v_clean_note is not null and char_length(v_clean_note) > 500 then
    raise exception 'Catatan penolakan maksimal 500 karakter.';
  end if;

  select * into v_request
  from public.refund_requests
  where id = p_request_id
    and (business_id = v_business_id or public.is_super_admin())
  for update;

  if not found or v_request.status <> 'pending' then
    raise exception 'Pengajuan tidak ditemukan atau sudah diproses.';
  end if;

  update public.refund_requests
  set status = 'rejected',
      reviewed_by = v_user_id,
      reviewed_at = now(),
      reject_note = v_clean_note
  where id = p_request_id;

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
    v_request.business_id,
    'REJECT_REFUND_REQUEST',
    'refund_requests',
    v_request.id,
    jsonb_build_object('status', 'pending'),
    jsonb_build_object(
      'status', 'rejected',
      'sale_id', v_request.sale_id,
      'reject_note', v_clean_note
    )
  );

  return true;
end;
$$;

revoke all on function public.reject_sale_refund_request(uuid, text) from public, anon;
grant execute on function public.reject_sale_refund_request(uuid, text) to authenticated;

create unique index if not exists uq_refund_requests_one_pending_per_sale
  on public.refund_requests (sale_id)
  where status = 'pending';

drop policy if exists "Kasir melihat pengajuan refund sendiri atau admin melihat bisnis" on public.refund_requests;
drop policy if exists "Kasir melihat pengajuan refund sendiri" on public.refund_requests;
drop policy if exists "Pengajuan refund hanya dapat dibaca oleh staf bisnis" on public.refund_requests;
create policy "Pengajuan refund hanya dapat dibaca oleh staf bisnis"
  on public.refund_requests for select
  to authenticated
  using (
    (business_id = public.current_business_id() and public.is_staff() and (requested_by = auth.uid() or public.is_admin_or_owner()))
    or public.is_super_admin()
  );

drop policy if exists "Kasir membuat pengajuan refund untuk bisnisnya" on public.refund_requests;
drop policy if exists "Kasir membuat pengajuan refund" on public.refund_requests;
drop policy if exists "Pengajuan refund hanya dapat dibuat oleh kasir aktif" on public.refund_requests;
create policy "Pengajuan refund hanya dapat dibuat oleh kasir aktif"
  on public.refund_requests for insert
  to authenticated
  with check (
    business_id = public.current_business_id()
    and requested_by = auth.uid()
    and public.is_staff()
  );

-- ------------------------------------------------------------------------------
-- 5. Indeks partial pending subscription_payments per owner
-- ------------------------------------------------------------------------------
create index if not exists idx_subscription_payments_owner_pending
  on public.subscription_payments (owner_id, created_at desc)
  where status = 'pending';

notify pgrst, 'reload schema';
