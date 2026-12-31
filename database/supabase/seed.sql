-- supabase/seed.sql
-- Data Dummy: Kategori, Produk, Kategori Pengeluaran (kompatibel dengan isolasi multi-tenant 0029+)

do $$
declare
  v_business_id uuid;
begin
  select id into v_business_id from public.businesses order by created_at asc limit 1;
  if v_business_id is null then
    raise notice 'Belum ada data bisnis di public.businesses; jalankan seed akun owner terlebih dahulu.';
    return;
  end if;

  -- 1. Kategori Produk
  insert into public.categories (business_id, name, description) values
    (v_business_id, 'Minuman', 'Aneka minuman kopi, teh, dan jus'),
    (v_business_id, 'Makanan Ringan', 'Camilan, roti, dan snack'),
    (v_business_id, 'Sembako', 'Bahan pokok kebutuhan harian'),
    (v_business_id, 'Makanan Berat', 'Makanan siap santap')
  on conflict (business_id, name) do nothing;

  -- 2. Produk (Semua harga dalam rupiah integer utuh)
  insert into public.products (business_id, category_id, name, sku, barcode, buy_price, sell_price, stock, min_stock, unit, is_active) values
    (v_business_id, (select id from public.categories where business_id = v_business_id and name = 'Minuman'), 'Kopi Susu Gula Aren', 'MNM-001', '8991001001', 8000, 15000, 50, 10, 'cup', true),
    (v_business_id, (select id from public.categories where business_id = v_business_id and name = 'Minuman'), 'Es Teh Melati Manis', 'MNM-002', '8991001002', 2000, 5000, 100, 20, 'cup', true),
    (v_business_id, (select id from public.categories where business_id = v_business_id and name = 'Makanan Ringan'), 'Keripik Singkong Balado', 'SNK-001', '8992002001', 6000, 10000, 30, 8, 'bungkus', true),
    (v_business_id, (select id from public.categories where business_id = v_business_id and name = 'Makanan Ringan'), 'Roti Cokelat Keju', 'SNK-002', '8992002002', 7000, 12000, 25, 5, 'pcs', true),
    (v_business_id, (select id from public.categories where business_id = v_business_id and name = 'Sembako'), 'Beras Ramos 5kg', 'SBK-001', '8993003001', 65000, 75000, 20, 5, 'karung', true),
    (v_business_id, (select id from public.categories where business_id = v_business_id and name = 'Sembako'), 'Minyak Goreng Sawit 1L', 'SBK-002', '8993003002', 15000, 18500, 40, 10, 'pouch', true),
    (v_business_id, (select id from public.categories where business_id = v_business_id and name = 'Makanan Berat'), 'Nasi Goreng Spesial', 'MKN-001', '8994004001', 12000, 22000, 40, 5, 'porsi', true)
  on conflict (business_id, sku) do nothing;

  -- 3. Kategori Biaya Operasional
  insert into public.expense_categories (business_id, name, description) values
    (v_business_id, 'Bahan Baku & Restok', 'Pembelian bahan dan kulakan produk'),
    (v_business_id, 'Listrik & Utilitas', 'Tagihan PLN, PDAM, dan internet'),
    (v_business_id, 'Gaji & Upah Kasir', 'Insentif dan upah staf'),
    (v_business_id, 'Sewa Tempat & Kebersihan', 'Sewa kios dan iuran lingkungan')
  on conflict (business_id, name) do nothing;
end;
$$;
