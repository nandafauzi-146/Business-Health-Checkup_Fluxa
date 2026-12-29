import 'server-only'

import type { createClient } from '@/lib/supabase/server'
import type { FinancialHealthInput } from '@intelligence/index'

type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>

interface BusinessHealthPeriod {
  periodStart: string
  periodEnd: string
}

interface OwnerBusiness {
  businessId: string
  ownerName: string
}

interface LoadOptions {
  includePastCheckups?: boolean
}

function splitIntoBatches<T>(items: T[], size = 100): T[][] {
  const batches: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    batches.push(items.slice(i, i + size))
  }
  return batches
}

export async function loadOwnerBusinessHealthData(
  supabase: SupabaseServerClient,
  owner: OwnerBusiness,
  period: BusinessHealthPeriod,
  options: LoadOptions = {}
) {
  const { includePastCheckups = true } = options
  const endDateParts = period.periodEnd.split('-').map(Number)
  const endExclusive = new Date(Date.UTC(
    endDateParts[0],
    endDateParts[1] - 1,
    endDateParts[2] + 1
  )).toISOString().slice(0, 10)
  const startTimestamp = new Date(`${period.periodStart}T00:00:00+07:00`).toISOString()
  const endTimestamp = new Date(`${endExclusive}T00:00:00+07:00`).toISOString()

  let [
    businessRes,
    salesRes,
    expensesRes,
    receivablesRes,
    supplierPayablesRes,
    productsRes,
    openShiftsRes,
    lastClosedShiftRes,
    checkupsRes,
  ] = await Promise.all([
    supabase
      .from('businesses')
      .select('name')
      .eq('id', owner.businessId)
      .single(),
    supabase
      .from('sales')
      .select('id, final_amount, shift_id')
      .eq('business_id', owner.businessId)
      .eq('status', 'completed')
      .gte('created_at', startTimestamp)
      .lt('created_at', endTimestamp),
    supabase
      .from('expenses')
      .select('amount, description, expense_date, status, expense_categories (name)')
      .eq('business_id', owner.businessId)
      .neq('status', 'rejected')
      .gte('expense_date', period.periodStart)
      .lt('expense_date', endExclusive)
      .order('expense_date', { ascending: false })
      .limit(500),
    supabase
      .from('receivables')
      .select('total_amount, paid_amount, due_date, status, created_at, note')
      .eq('business_id', owner.businessId)
      .neq('status', 'paid')
      .order('created_at', { ascending: false }),
    supabase
      .from('supplier_payables')
      .select('type, party_name, total_amount, paid_amount, due_date, status, created_at, note, supplier_name')
      .eq('business_id', owner.businessId)
      .neq('status', 'paid')
      .order('created_at', { ascending: false }),
    supabase
      .from('products')
      .select('name, stock, min_stock, buy_price, sell_price')
      .eq('business_id', owner.businessId)
      .eq('is_active', true),
    supabase
      .from('shifts')
      .select('id, initial_cash')
      .eq('business_id', owner.businessId)
      .eq('status', 'open'),
    supabase
      .from('shifts')
      .select('final_cash')
      .eq('business_id', owner.businessId)
      .eq('status', 'closed')
      .order('closed_at', { ascending: false })
      .limit(1),
    includePastCheckups
      ? supabase
        .from('checkups')
        .select('*')
        .eq('business_id', owner.businessId)
        .order('created_at', { ascending: false })
        .limit(6)
      : Promise.resolve({ data: [], error: null }),
  ])

  // Fallback jika kolom expenses.status (migrasi 0030) belum ada di database
  if (expensesRes.error && /expenses\.status|column .*status.* does not exist/i.test(expensesRes.error.message || '')) {
    const fallbackExpenses = await supabase
      .from('expenses')
      .select('amount, description, expense_date, expense_categories (name)')
      .eq('business_id', owner.businessId)
      .gte('expense_date', period.periodStart)
      .lt('expense_date', endExclusive)
      .order('expense_date', { ascending: false })
      .limit(500)
    expensesRes = fallbackExpenses as typeof expensesRes
  }

  const queryError = [
    businessRes.error,
    salesRes.error,
    expensesRes.error,
    receivablesRes.error,
    supplierPayablesRes.error,
    productsRes.error,
    openShiftsRes.error,
    lastClosedShiftRes.error,
    checkupsRes.error,
  ].find(Boolean)
  if (queryError) throw new Error(`Gagal memuat data diagnosis: ${queryError.message}`)
  if (!businessRes.data) throw new Error('Bisnis Owner tidak ditemukan.')

  const sales = salesRes.data ?? []
  const saleIds = sales.map((sale) => sale.id)
  const saleItems: { quantity: number; buy_price: number }[] = []

  // Batch .in('sale_id', ...) agar tidak melebihi batas panjang URL PostgREST
  for (const batch of splitIntoBatches(saleIds, 100)) {
    const { data, error } = await supabase
      .from('sale_items')
      .select('quantity, buy_price')
      .eq('business_id', owner.businessId)
      .in('sale_id', batch)
    if (error) throw new Error(`Gagal memuat rincian HPP: ${error.message}`)
    if (data) saleItems.push(...data)
  }

  const expenses = expensesRes.data ?? []
  const legacyReceivables = receivablesRes.data ?? []
  const debtRows = supplierPayablesRes.data ?? []
  const products = productsRes.data ?? []
  const openShifts = openShiftsRes.data ?? []
  const openShiftIds = openShifts.map((shift) => shift.id)

  // Hitung saldo kas riil: shift terbuka (modal + jual tunai - kas keluar), atau final_cash shift terakhir jika tutup
  let cashOnHand = 0
  if (openShiftIds.length > 0) {
    const [cashSalesRes, shiftExpRes] = await Promise.all([
      supabase
        .from('sales')
        .select('final_amount')
        .eq('business_id', owner.businessId)
        .in('shift_id', openShiftIds)
        .eq('payment_method', 'cash')
        .eq('status', 'completed'),
      supabase
        .from('expenses')
        .select('amount')
        .eq('business_id', owner.businessId)
        .in('shift_id', openShiftIds)
        .eq('cash_impact', true)
        .neq('status', 'rejected'),
    ])
    if (cashSalesRes.error) throw new Error(`Gagal memuat saldo kas shift: ${cashSalesRes.error.message}`)
    const initialCash = openShifts.reduce((sum, shift) => sum + (shift.initial_cash || 0), 0)
    const cashSales = (cashSalesRes.data ?? []).reduce((sum, sale) => sum + (sale.final_amount || 0), 0)
    const shiftCashExpenses = (shiftExpRes.data ?? []).reduce((sum, exp) => sum + (exp.amount || 0), 0)
    cashOnHand = Math.max(0, initialCash + cashSales - shiftCashExpenses)
  } else {
    const latestClosed = lastClosedShiftRes.data?.[0]
    cashOnHand = Math.max(0, latestClosed?.final_cash || 0)
  }

  // Pisahkan supplier_payables berdasarkan kolom type ('payable' = utang, 'receivable' = piutang usaha)
  const payableDetails = debtRows
    .filter((row: any) => (row.type || 'payable') === 'payable')
    .map((row: any) => ({
      customer_name: row.party_name || row.supplier_name || 'Supplier',
      total_amount: row.total_amount || 0,
      paid_amount: row.paid_amount || 0,
      remaining_amount: Math.max(0, (row.total_amount || 0) - (row.paid_amount || 0)),
      due_date: row.due_date,
      created_at: row.created_at,
      note: row.note,
    }))

  const businessReceivableDetails = debtRows
    .filter((row: any) => row.type === 'receivable')
    .map((row: any) => ({
      customer_name: row.party_name || row.supplier_name || 'Mitra Usaha',
      total_amount: row.total_amount || 0,
      paid_amount: row.paid_amount || 0,
      remaining_amount: Math.max(0, (row.total_amount || 0) - (row.paid_amount || 0)),
      due_date: row.due_date,
      created_at: row.created_at,
      note: row.note,
    }))

  const legacyReceivableDetails = legacyReceivables.map((item: any) => ({
    customer_name: 'Piutang Pelanggan',
    total_amount: item.total_amount || 0,
    paid_amount: item.paid_amount || 0,
    remaining_amount: Math.max(0, (item.total_amount || 0) - (item.paid_amount || 0)),
    due_date: item.due_date,
    created_at: item.created_at,
    note: item.note,
  }))

  const allReceivableDetails = [...businessReceivableDetails, ...legacyReceivableDetails]

  const input: FinancialHealthInput = {
    period_start: period.periodStart,
    period_end: period.periodEnd,
    owner_name: owner.ownerName,
    store_name: businessRes.data.name,
    revenue: sales.reduce((sum, sale) => sum + (sale.final_amount || 0), 0),
    cogs: saleItems.reduce((sum, item) => sum + (item.quantity || 0) * (item.buy_price || 0), 0),
    operating_expenses: expenses.reduce((sum, expense) => sum + (expense.amount || 0), 0),
    cash_on_hand: cashOnHand,
    inventory_value: products.reduce((sum, product) =>
      sum + (Math.max(0, product.stock || 0) * (product.buy_price || 0)), 0),
    receivables: allReceivableDetails.reduce((sum, item) => sum + item.remaining_amount, 0),
    payables: payableDetails.reduce((sum, item) => sum + item.remaining_amount, 0),
    receivable_details: allReceivableDetails,
    payable_details: payableDetails,
    expense_details: expenses.map((expense: any) => ({
      description: expense.description,
      category_name: (expense.expense_categories as { name?: string } | null)?.name || 'Operasional',
      amount: expense.amount,
      expense_date: expense.expense_date,
    })),
    product_details: products.map((product) => ({
      name: product.name,
      stock: product.stock || 0,
      min_stock: product.min_stock || 5,
      buy_price: product.buy_price || 0,
      sell_price: product.sell_price || 0,
      is_low_stock: (product.stock || 0) <= (product.min_stock || 5),
    })),
  }

  return {
    input,
    pastCheckups: checkupsRes.data ?? [],
  }
}
