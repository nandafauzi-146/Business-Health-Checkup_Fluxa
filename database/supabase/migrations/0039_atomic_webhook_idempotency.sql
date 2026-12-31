-- Migration 0039: Atomic Webhook Idempotency & Prevent Double Credit
-- Ensures webhook events are recorded with a unique idempotency key
-- and payment status updates are atomic to avoid concurrent double-credit.

create table if not exists public.midtrans_webhook_events (
  id uuid primary key default gen_random_uuid(),
  event_hash text not null unique,
  order_id text not null,
  transaction_status text not null,
  transaction_id text,
  received_at timestamptz not null default now()
);

create index if not exists idx_midtrans_webhook_events_order_id
  on public.midtrans_webhook_events (order_id);

alter table public.midtrans_webhook_events enable row level security;

drop policy if exists "Super admins read Midtrans events" on public.midtrans_webhook_events;
create policy "Super admins read Midtrans events"
  on public.midtrans_webhook_events for select to authenticated
  using (public.is_super_admin());

grant select on public.midtrans_webhook_events to authenticated;
grant all on public.midtrans_webhook_events to service_role;

-- Update apply_midtrans_subscription_payment to perform an atomic conditional update
create or replace function public.apply_midtrans_subscription_payment(
  p_order_id text,
  p_status text,
  p_transaction_id text,
  p_paid_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  payment_row public.subscription_payments%rowtype;
  current_row public.subscriptions%rowtype;
  next_start timestamptz;
  next_end timestamptz;
  v_rows_updated integer;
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

  -- If payment is already refunded, or already success (and incoming status is not refund), exit idempotently
  if payment_row.status = 'refunded'
    or (payment_row.status = 'success' and p_status <> 'refunded') then
    return;
  end if;

  if p_status = 'refunded' and payment_row.status <> 'success' then
    raise exception 'Only successful payments can be refunded.';
  end if;

  -- Atomic conditional update: only update if status is NOT already 'success'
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
      -- Concurrently processed by another request, exit cleanly
      return;
    end if;
  else
    update public.subscription_payments
    set status = p_status,
        gateway_transaction_id = coalesce(p_transaction_id, payment_row.gateway_transaction_id),
        updated_at = now()
    where id = payment_row.id;
  end if;

  -- Record event hash idempotently
  insert into public.midtrans_webhook_events (
    event_hash, order_id, transaction_status, transaction_id
  )
  values (
    encode(digest(p_order_id || ':' || p_status || ':' || coalesce(p_transaction_id, ''), 'sha256'), 'hex'),
    p_order_id, p_status, p_transaction_id
  )
  on conflict (event_hash) do nothing;

  if p_status = 'refunded' then
    update public.subscriptions
    set status = 'suspended',
        updated_at = now()
    where owner_id = payment_row.owner_id;
    return;
  end if;

  if p_status <> 'success' then
    return;
  end if;

  -- Auto-approve pending owner
  update public.profiles
  set approval_status = 'approved',
      approved_at = now(),
      reviewed_at = now(),
      trial_ends_at = now()
  where id = payment_row.owner_id
    and approval_status = 'pending';

  -- Calculate subscription period
  select * into current_row
  from public.subscriptions
  where owner_id = payment_row.owner_id;

  if found and current_row.current_period_end > now() then
    next_start := current_row.current_period_end;
  else
    next_start := now();
  end if;

  next_end := next_start + (coalesce(payment_row.duration_days, 30) || ' days')::interval;

  insert into public.subscriptions (
    owner_id,
    plan_id,
    status,
    current_period_start,
    current_period_end,
    cancel_at_period_end,
    updated_at
  )
  values (
    payment_row.owner_id,
    payment_row.plan_id,
    'active',
    next_start,
    next_end,
    false,
    now()
  )
  on conflict (owner_id) do update set
    plan_id = excluded.plan_id,
    status = 'active',
    current_period_start = excluded.current_period_start,
    current_period_end = excluded.current_period_end,
    cancel_at_period_end = false,
    updated_at = now();

  -- Link subscription_id to payment
  update public.subscription_payments
  set subscription_id = (select id from public.subscriptions where owner_id = payment_row.owner_id)
  where id = payment_row.id;

  -- Platform ledger credit entry
  insert into public.platform_ledger_entries (
    entry_type,
    direction,
    amount,
    currency,
    source_type,
    source_id
  )
  values (
    'subscription_payment',
    'credit',
    payment_row.amount,
    'IDR',
    'subscription_payment',
    payment_row.id
  );
end;
$$;
