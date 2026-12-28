// backend/scripts/seed-demo-accounts.mjs
// Script pembuatan 3 akun demo (Owner, Admin, Kasir) KHUSUS lingkungan pengembangan lokal.
// Wajib jalankan dengan ALLOW_DEMO_SEED=true dan password via env (atau di-generate acak).

import { createClient } from '@supabase/supabase-js';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

function loadEnv() {
  const envPath = path.resolve(process.cwd(), '.env.local');
  if (fs.existsSync(envPath)) {
    const lines = fs.readFileSync(envPath, 'utf8').split('\n');
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
  }
}

loadEnv();

if (process.env.NODE_ENV === 'production' || process.env.ALLOW_DEMO_SEED !== 'true') {
  console.error('Ditolak: Script seed akun demo hanya boleh dijalankan di non-produksi dengan ALLOW_DEMO_SEED=true.');
  process.exit(1);
}

const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !serviceRoleKey) {
  console.error('Error: NEXT_PUBLIC_SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY harus terisi di .env.local');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

function resolvePassword(envName) {
  return process.env[envName] || `Fluxa-${crypto.randomBytes(8).toString('hex')}!`;
}

const DEMO_ACCOUNTS = [
  { email: 'owner@demo.local', password: resolvePassword('DEMO_OWNER_PASSWORD'), role: 'owner', full_name: 'Owner Toko Fluxa', phone: '081200000001' },
  { email: 'admin@demo.local', password: resolvePassword('DEMO_ADMIN_PASSWORD'), role: 'admin', full_name: 'Admin Operasional', phone: '081200000002' },
  { email: 'kasir@demo.local', password: resolvePassword('DEMO_KASIR_PASSWORD'), role: 'kasir', full_name: 'Kasir Utama', phone: '081200000003' },
];

async function listAllUsers() {
  const all = [];
  let page = 1;
  while (true) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    all.push(...(data.users || []));
    if (!data.users || data.users.length < 200) break;
    page += 1;
  }
  return all;
}

async function seed() {
  console.log('--- Memulai Seed Akun Demo (Local Dev Only) ---');
  const existingUsers = await listAllUsers();
  const byEmail = new Map(existingUsers.map((u) => [u.email, u]));
  const nowIso = new Date().toISOString();
  const trialEndsIso = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  let sharedBusinessId = null;

  for (const acc of DEMO_ACCOUNTS) {
    const existing = byEmail.get(acc.email);
    let userId = existing?.id;

    if (existing) {
      const { error } = await supabase.auth.admin.updateUserById(existing.id, {
        password: acc.password,
        user_metadata: { role: acc.role, full_name: acc.full_name, phone: acc.phone },
      });
      if (error) throw new Error(`Gagal update user ${acc.email}: ${error.message}`);
    } else {
      const { data: created, error } = await supabase.auth.admin.createUser({
        email: acc.email,
        password: acc.password,
        email_confirm: true,
        user_metadata: { role: acc.role, full_name: acc.full_name, phone: acc.phone },
      });
      if (error || !created.user) throw new Error(`Gagal membuat user ${acc.email}: ${error?.message}`);
      userId = created.user.id;
    }

    if (acc.role === 'owner') {
      const { data: biz, error: bizErr } = await supabase
        .from('businesses')
        .upsert({ owner_id: userId, name: 'Toko Demo Fluxa' }, { onConflict: 'owner_id' })
        .select('id')
        .single();
      if (bizErr) throw new Error(`Gagal menyiapkan bisnis demo: ${bizErr.message}`);
      sharedBusinessId = biz.id;
    }

    const { error: profErr } = await supabase.from('profiles').upsert({
      id: userId,
      email: acc.email,
      role: acc.role,
      full_name: acc.full_name,
      phone: acc.phone,
      business_id: sharedBusinessId,
      approval_status: 'approved',
      approved_at: nowIso,
      reviewed_at: nowIso,
      trial_started_at: acc.role === 'owner' ? nowIso : null,
      trial_ends_at: acc.role === 'owner' ? trialEndsIso : null,
      updated_at: nowIso,
    });
    if (profErr) throw new Error(`Gagal upsert profile ${acc.email}: ${profErr.message}`);
    console.log(`  ✓ ${acc.email} (${acc.role}) siap. Password: ${acc.password}`);
  }

  console.log('--- Selesai Menyiapkan Akun Demo ---');
}

seed().catch((err) => {
  console.error('Terjadi error:', err.message || err);
  process.exit(1);
});
