import 'server-only'

import type { createClient } from '@/lib/supabase/server'
import { chunkArray, fetchAllRows } from '@/lib/supabase/batch-query'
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

function isMissingStatusColumnError(error: { message?: string } | null | undefined): boolean {
  return Boolean(error && /expenses\.status|column .*status.* does not exist/i.test(error.message || ''))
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

  let expenses: Array<{
    amount: number
    description: string
    expense_date: string
    expense_categories?: { name?: string } | { name?: string }[] | null
  }> = []

  const [
    businessRes,
    salesRes,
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
    fetchAllRows<{ id: string; final_amount: number | null; shift_id: string | null }>(
      (from, to) =>
        supabase
          .from('sales')
          .select('id, final_amount, shift_id')
          .eq('business_id', owner.businessId)
          .eq('status', 'completed')
          .gte('created_at', startTimestamp)
          .lt('created_at', endTimestamp)
          .order('created_at', { ascending: false })
          .range(from, to),
      { pageSize: 1000, maxRows: 50_000 },
    ),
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
      .order('closed_at', { ascending: false, nullsFirst: false })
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

  // Load expenses with pagination + fallback if expenses.status (migration 0030) is missing
  let expensesRes = await fetchAllRows<{
    amount: number
    description: string
    expense_date: string
    expense_categories?: { name?: string } | { name?: string }[] | null
  }>(
    (from, to) =>
      supabase
        .from('expenses')
        .select('amount, description, expense_date, status, expense_categories (name)')
        .eq('business_id', owner.businessId)
        .neq('status', 'rejected')
        .gte('expense_date', period.periodStart)
        .lt('expense_date', endExclusive)
        .order('expense_date', { ascending: false })
        .range(from, to),
    { pageSize: 1000, maxRows: 50_000 },
  )
  if (isMissingStatusColumnError(expensesRes.error as { message?: string } | null)) {
    expensesRes = await fetchAllRows(
      (from, to) =>
        supabase
          .from('expenses')
          .select('amount, description, expense_date, expense_categories (name)')
          .eq('business_id', owner.businessId)
          .gte('expense_date', period.periodStart)
          .lt('expense_date', endExclusive)
          .order('expense_date', { ascending: false })
          .range(from, to),
      { pageSize: 1000, maxRows: 50_000 },
    )
  }
  if (expensesRes.error) {
    throw new Error(`Gagal memuat data pengeluaran: ${String((expensesRes.error as { message?: string })?.message ?? expensesRes.error)}`)
  }
  expenses = expensesRes.data

  const queryError = [
    businessRes.error,
    salesRes.error as { message?: string } | null,
    receivablesRes.error,
    supplierPayablesRes.error,
    productsRes.error,
    openShiftsRes.error,
    lastClosedShiftRes.error,
    checkupsRes.error,
  ].find(Boolean)
  if (queryError) throw new Error(`Gagal memuat data diagnosis: ${queryError.message}`)
  if (!businessRes.data) throw new Error('Bisnis Owner tidak ditemukan.')

  const sales = salesRes.data
  const saleIds = sales.map((sale) => sale.id)
  const saleItems: { quantity: number; buy_price: number }[] = []

  for (const batch of chunkArray(saleIds, 100)) {
    const batchRes = await fetchAllRows<{ quantity: number; buy_price: number }>(
      (from, to) =>
        supabase
          .from('sale_items')
          .select('quantity, buy_price')
          .eq('business_id', owner.businessId)
          .in('sale_id', batch)
          .order('id', { ascending: true })
          .range(from, to),
      { pageSize: 1000, maxRows: 50_000 },
    )
    if (batchRes.error) {
      throw new Error(`Gagal memuat rincian HPP: ${String((batchRes.error as { message?: string })?.message ?? batchRes.error)}`)
    }
    saleItems.push(...batchRes.data)
  }

  const legacyReceivables = receivablesRes.data ?? []
  const debtRows = supplierPayablesRes.data ?? []
  const products = productsRes.data ?? []
  const openShifts = openShiftsRes.data ?? []
  const openShiftIds = openShifts.map((shift) => shift.id)

  let cashOnHand = 0
  if (openShiftIds.length > 0) {
    let cashSales = 0
    let shiftCashExpenses = 0

    for (const shiftBatch of chunkArray(openShiftIds, 100)) {
      const cashSalesRes = await fetchAllRows<{ final_amount: number | null }>(
        (from, to) =>
          supabase
            .from('sales')
            .select('final_amount')
            .eq('business_id', owner.businessId)
            .in('shift_id', shiftBatch)
            .eq('payment_method', 'cash')
            .eq('status', 'completed')
            .order('created_at', { ascending: false })
            .range(from, to),
        { pageSize: 1000, maxRows: 50_000 },
      )
      if (cashSalesRes.error) {
        throw new Error(`Gagal memuat saldo kas shift: ${String((cashSalesRes.error as { message?: string })?.message ?? cashSalesRes.error)}`)
      }
      cashSales += cashSalesRes.data.reduce((sum, sale) => sum + (sale.final_amount || 0), 0)

      let shiftExpRes = await fetchAllRows<{ amount: number | null }>(
        (from, to) =>
          supabase
            .from('expenses')
            .select('amount')
            .eq('business_id', owner.businessId)
            .in('shift_id', shiftBatch)
            .eq('cash_impact', true)
            .neq('status', 'rejected')
            .order('created_at', { ascending: false })
            .range(from, to),
        { pageSize: 1000, maxRows: 50_000 },
      )
      if (isMissingStatusColumnError(shiftExpRes.error as { message?: string } | null)) {
        shiftExpRes = await fetchAllRows<{ amount: number | null }>(
          (from, to) =>
            supabase
              .from('expenses')
              .select('amount')
              .eq('business_id', owner.businessId)
              .in('shift_id', shiftBatch)
              .eq('cash_impact', true)
              .order('created_at', { ascending: false })
              .range(from, to),
          { pageSize: 1000, maxRows: 50_000 },
        )
      }
      if (shiftExpRes.error) {
        throw new Error(`Gagal memuat pengeluaran kas shift: ${String((shiftExpRes.error as { message?: string })?.message ?? shiftExpRes.error)}`)
      }
      shiftCashExpenses += shiftExpRes.data.reduce((sum, exp) => sum + (exp.amount || 0), 0)
    }

    const initialCash = openShifts.reduce((sum, shift) => sum + (shift.initial_cash || 0), 0)
    cashOnHand = Math.max(0, initialCash + cashSales - shiftCashExpenses)
  } else {
    const latestClosed = lastClosedShiftRes.data?.[0]
    cashOnHand = Math.max(0, latestClosed?.final_cash || 0)
  }

  const payableDetails = debtRows
    .filter((row) => (row.type || 'payable') === 'payable')
    .map((row) => ({
      customer_name: row.party_name || row.supplier_name || 'Supplier',
      total_amount: row.total_amount || 0,
      paid_amount: row.paid_amount || 0,
      remaining_amount: Math.max(0, (row.total_amount || 0) - (row.paid_amount || 0)),
      due_date: row.due_date,
      created_at: row.created_at,
      note: row.note,
    }))

  const businessReceivableDetails = debtRows
    .filter((row) => row.type === 'receivable')
    .map((row) => ({
      customer_name: row.party_name || row.supplier_name || 'Mitra Usaha',
      total_amount: row.total_amount || 0,
      paid_amount: row.paid_amount || 0,
      remaining_amount: Math.max(0, (row.total_amount || 0) - (row.paid_amount || 0)),
      due_date: row.due_date,
      created_at: row.created_at,
      note: row.note,
    }))

  const legacyReceivableDetails = legacyReceivables.map((item) => ({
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
    expense_details: expenses.map((expense) => {
      const cat = Array.isArray(expense.expense_categories)
        ? expense.expense_categories[0]
        : expense.expense_categories
      return {
        description: expense.description,
        category_name: cat?.name || 'Operasional',
        amount: expense.amount,
        expense_date: expense.expense_date,
      }
    }),
    product_details: products.map((product) => {
      const minStock = product.min_stock ?? 5
      return {
        name: product.name,
        stock: product.stock || 0,
        min_stock: minStock,
        buy_price: product.buy_price || 0,
        sell_price: product.sell_price || 0,
        is_low_stock: (product.stock || 0) <= minStock,
      }
    }),
  }

  return {
    input,
    pastCheckups: checkupsRes.data ?? [],
  }
}
