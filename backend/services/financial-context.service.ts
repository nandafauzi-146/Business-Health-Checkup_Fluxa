/**
 * backend/services/financial-context.service.ts
 * Service terisolasi per-tenant (businessId wajib) untuk mengumpulkan data finansial
 * terkini bagi FluxAI Chat Advisor.
 */

import type { BusinessChatContext } from '@intelligence/index';

export interface FetchFinancialContextOptions {
  businessId: string;
  ownerName?: string;
}

function splitChunks<T>(items: T[], size = 100): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

async function fetchPagedRows<T>(
  buildQuery: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: any }>,
  pageSize = 1000,
  maxRows = 50_000
): Promise<{ data: T[]; error: any }> {
  const rows: T[] = [];
  for (let from = 0; from < maxRows; from += pageSize) {
    const { data, error } = await buildQuery(from, from + pageSize - 1);
    if (error) return { data: [], error };
    const batch = data ?? [];
    rows.push(...batch);
    if (batch.length < pageSize) break;
  }
  return { data: rows, error: null };
}

function isMissingStatusColumnError(error: any): boolean {
  return Boolean(error && /expenses\.status|column .*status.* does not exist/i.test(error.message || ''));
}

export async function fetchBusinessFinancialContext(
  supabase: any,
  options: FetchFinancialContextOptions
): Promise<BusinessChatContext> {
  const businessId = options?.businessId;
  if (!businessId) {
    throw new Error('businessId wajib disertakan untuk isolasi data finansial.');
  }

  const now = new Date();
  const dateParts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);

  const year = Number(dateParts.find((part) => part.type === 'year')?.value);
  const month = Number(dateParts.find((part) => part.type === 'month')?.value);
  const day = Number(dateParts.find((part) => part.type === 'day')?.value);

  const startDate = `${year}-${String(month).padStart(2, '0')}-01`;
  const today = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const startTimestamp = new Date(`${startDate}T00:00:00+07:00`).toISOString();
  const nextMonth = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
  const nextMonthTimestamp = new Date(`${nextMonth}T00:00:00+07:00`).toISOString();

  let [salesRes, expensesRes, receivablesRes, payablesRes, productsRes, openShiftsRes, lastClosedShiftRes] = await Promise.all([
    fetchPagedRows<any>((from, to) =>
      supabase
        .from('sales')
        .select('final_amount, sale_items(quantity, buy_price)')
        .eq('business_id', businessId)
        .eq('status', 'completed')
        .gte('created_at', startTimestamp)
        .lt('created_at', nextMonthTimestamp)
        .order('created_at', { ascending: false })
        .range(from, to)
    ),
    fetchPagedRows<any>((from, to) =>
      supabase
        .from('expenses')
        .select('amount, description, expense_date, status, expense_categories(name)')
        .eq('business_id', businessId)
        .neq('status', 'rejected')
        .gte('expense_date', startDate)
        .lte('expense_date', today)
        .order('expense_date', { ascending: false })
        .range(from, to)
    ),
    supabase
      .from('receivables')
      .select('total_amount, paid_amount, due_date, created_at, note')
      .eq('business_id', businessId)
      .neq('status', 'paid')
      .order('created_at', { ascending: false }),
    supabase
      .from('supplier_payables')
      .select('type, party_name, supplier_name, due_date, created_at, total_amount, paid_amount')
      .eq('business_id', businessId)
      .neq('status', 'paid')
      .order('created_at', { ascending: false }),
    supabase
      .from('products')
      .select('name, stock, min_stock, buy_price, sell_price')
      .eq('business_id', businessId)
      .eq('is_active', true),
    supabase
      .from('shifts')
      .select('id, initial_cash')
      .eq('business_id', businessId)
      .eq('status', 'open'),
    supabase
      .from('shifts')
      .select('final_cash')
      .eq('business_id', businessId)
      .eq('status', 'closed')
      .order('closed_at', { ascending: false, nullsFirst: false })
      .limit(1),
  ]);

  // Fallback jika kolom expenses.status (migrasi 0030) belum ada di database
  if (isMissingStatusColumnError(expensesRes.error)) {
    expensesRes = await fetchPagedRows<any>((from, to) =>
      supabase
        .from('expenses')
        .select('amount, description, expense_date, expense_categories(name)')
        .eq('business_id', businessId)
        .gte('expense_date', startDate)
        .lte('expense_date', today)
        .order('expense_date', { ascending: false })
        .range(from, to)
    );
  }

  const queryError = [
    salesRes.error,
    expensesRes.error,
    receivablesRes.error,
    payablesRes.error,
    productsRes.error,
    openShiftsRes.error,
    lastClosedShiftRes.error,
  ].find(Boolean);

  if (queryError) throw queryError;

  const sales = salesRes.data || [];
  const expenses = expensesRes.data || [];
  const legacyReceivables = receivablesRes.data || [];
  const businessDebts = payablesRes.data || [];
  const products = (productsRes.data || []).map((p: any) => ({
    ...p,
    min_stock: p.min_stock ?? 5,
  }));
  const openShifts = openShiftsRes.data || [];

  // Hitung kas di tangan secara konsisten dengan modul rekonsiliasi shift
  let cashOnHand = 0;
  if (openShifts.length > 0) {
    const openShiftIds = openShifts.map((s: any) => s.id);
    let cashSales = 0;
    let shiftCashExpenses = 0;

    for (const shiftBatch of splitChunks(openShiftIds, 100)) {
      let [cashSalesRes, shiftExpRes] = await Promise.all([
        fetchPagedRows<any>((from, to) =>
          supabase
            .from('sales')
            .select('final_amount')
            .eq('business_id', businessId)
            .in('shift_id', shiftBatch)
            .eq('payment_method', 'cash')
            .eq('status', 'completed')
            .order('created_at', { ascending: false })
            .range(from, to)
        ),
        fetchPagedRows<any>((from, to) =>
          supabase
            .from('expenses')
            .select('amount')
            .eq('business_id', businessId)
            .in('shift_id', shiftBatch)
            .eq('cash_impact', true)
            .neq('status', 'rejected')
            .order('created_at', { ascending: false })
            .range(from, to)
        ),
      ]);

      if (isMissingStatusColumnError(shiftExpRes.error)) {
        shiftExpRes = await fetchPagedRows<any>((from, to) =>
          supabase
            .from('expenses')
            .select('amount')
            .eq('business_id', businessId)
            .in('shift_id', shiftBatch)
            .eq('cash_impact', true)
            .order('created_at', { ascending: false })
            .range(from, to)
        );
      }

      if (cashSalesRes.error) throw cashSalesRes.error;
      if (shiftExpRes.error) throw shiftExpRes.error;

      cashSales += cashSalesRes.data.reduce((sum: number, s: any) => sum + (s.final_amount || 0), 0);
      shiftCashExpenses += shiftExpRes.data.reduce((sum: number, e: any) => sum + (e.amount || 0), 0);
    }

    const initialCash = openShifts.reduce((sum: number, s: any) => sum + (s.initial_cash || 0), 0);
    cashOnHand = Math.max(0, initialCash + cashSales - shiftCashExpenses);
  } else {
    const latestClosed = lastClosedShiftRes.data?.[0];
    cashOnHand = Math.max(0, latestClosed?.final_cash || 0);
  }

  let revenue = 0;
  let cogs = 0;
  sales.forEach((s: any) => {
    revenue += s.final_amount || 0;
    (s.sale_items || []).forEach((item: any) => {
      cogs += (item.quantity || 0) * (item.buy_price || 0);
    });
  });

  const opex = expenses.reduce((sum: number, e: any) => sum + (e.amount || 0), 0);
  const grossProfit = revenue - cogs;
  const netProfit = grossProfit - opex;
  const inventory = products.reduce(
    (sum: number, p: any) => sum + Math.max(0, p.stock || 0) * (p.buy_price || 0),
    0
  );

  // Pisahkan supplier_payables berdasarkan kolom type ('payable' vs 'receivable')
  const payableRows = businessDebts.filter((r: any) => (r.type || 'payable') === 'payable');
  const businessReceivableRows = businessDebts.filter((r: any) => r.type === 'receivable');

  const totalPayables = payableRows.reduce(
    (sum: number, r: any) => sum + Math.max(0, (r.total_amount || 0) - (r.paid_amount || 0)),
    0
  );
  const totalReceivables =
    legacyReceivables.reduce((sum: number, r: any) => sum + Math.max(0, (r.total_amount || 0) - (r.paid_amount || 0)), 0) +
    businessReceivableRows.reduce((sum: number, r: any) => sum + Math.max(0, (r.total_amount || 0) - (r.paid_amount || 0)), 0);

  return {
    owner_name: options?.ownerName || 'Pemilik',
    period_start: startDate,
    period_end: today,
    revenue,
    cogs,
    gross_profit: grossProfit,
    gross_margin: revenue > 0 ? ((grossProfit / revenue) * 100).toFixed(1) : '0',
    opex,
    net_profit: netProfit,
    net_margin: revenue > 0 ? ((netProfit / revenue) * 100).toFixed(1) : '0',
    cash_on_hand: cashOnHand,
    inventory,
    receivables: totalReceivables,
    payables: totalPayables,
    receivable_list: [
      ...businessReceivableRows.map((r: any) => ({
        party_name: r.party_name || r.supplier_name || 'Mitra Usaha',
        remaining_amount: Math.max(0, (r.total_amount || 0) - (r.paid_amount || 0)),
        due_date: r.due_date,
      })),
      ...legacyReceivables.map((r: any) => ({
        party_name: 'Piutang Pelanggan',
        remaining_amount: Math.max(0, (r.total_amount || 0) - (r.paid_amount || 0)),
        due_date: r.due_date,
      })),
    ],
    payable_list: payableRows.map((r: any) => ({
      supplier_name: r.party_name || r.supplier_name || 'Supplier',
      remaining_amount: Math.max(0, (r.total_amount || 0) - (r.paid_amount || 0)),
      due_date: r.due_date,
      created_at: r.created_at,
    })),
    expense_list: expenses.map((e: any) => ({
      description: e.description,
      category_name: (e.expense_categories as any)?.name || 'Umum',
      amount: e.amount,
      expense_date: e.expense_date,
    })),
    product_list: products,
  };
}
