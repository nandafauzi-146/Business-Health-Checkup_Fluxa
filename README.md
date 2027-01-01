# Fluxa — POS & Business Health Checkup for UMKM

Fluxa adalah platform **Point of Sales (POS)** terintegrasi dengan **diagnosis kesehatan bisnis otomatis berbasis AI** untuk UMKM. Setiap transaksi kasir, pengeluaran operasional, pergerakan stok, dan hutang-piutang tercatat secara terstruktur dan otomatis diolah menjadi rapor finansial, grafik arus kas, serta rekomendasi strategis.

---

## Fitur Utama per Peran

### 1. Publik, Landing Page & Autentikasi
- **Landing Page Dinamis (CMS):** Konten hero, fitur, alur kerja, paket langganan, FAQ, dan kontak WhatsApp dapat dikelola langsung dari panel Super Admin tanpa mengubah kode.
- **Customer Service AI Widget (`/api/support-chat`):** Asisten tanya-jawab publik seputar fitur dan paket Fluxa dengan filter anti-injection dan pembatasan topik.
- **Registrasi & Login Terproteksi:** Mendukung email/password dan **Google OAuth** (`/auth/callback`), dilengkapi proteksi bot **Cloudflare Turnstile**.
  - Akun Google yang belum terdaftar saat mencoba login otomatis dibersihkan dan diarahkan ke halaman registrasi dengan pemberitahuan.
  - Dua jalur onboarding: **Trial 7 hari** (menunggu persetujuan Super Admin) atau **Berlangganan langsung** (auto-approve setelah pembayaran Midtrans terverifikasi).
- **Interactive Onboarding Spotlight Tour:** Panduan interaktif tombol per tombol saat pengguna baru pertama kali masuk ke dashboard (`/owner`, `/admin`, `/kasir`).

### 2. Kasir (`/kasir`)
- Antarmuka kasir POS responsif dengan dukungan promo/diskon aktif dan validasi stok bahan baku (termasuk konversi satuan & sub-bahan).
- Manajemen **Shift Kasir** (buka shift, kas masuk/keluar, tutup shift dengan rekonsiliasi kas).
- Riwayat transaksi pribadi (`/kasir/riwayat`) dan pengajuan refund ke Admin.

### 3. Admin (`/admin`)
- Pengelolaan **Produk**, **Kategori Produk**, **Bahan Baku & Resep**, serta **Inventaris / Stok**.
- Pengelolaan **Diskon & Promo**, **Biaya Operasional & Kategorinya**, **Hutang & Piutang**, **Hutang Supplier**, dan **Kasbon**.
- Monitoring **Shift**, **Transaksi**, serta persetujuan/penolakan **Pengajuan Refund**.
- Manajemen akun staf **Kasir** (`/admin/pengguna`).

### 4. Owner (`/owner`)
- **Dashboard Eksekutif:** Ringkasan omzet, laba, tren harian/bulanan, dan performa penjualan.
- **Cashflow & Laporan Keuangan (`/owner/cashflow`, `/owner/laporan`):** Ekspor laporan ke **CSV**, **Excel (`.xlsx`)**, dan **Cetak PDF**.
- **AI Business Health Checkup (`/owner/rapor`):** Skor kesehatan bisnis 6 dimensi, kalkulator rasio keuangan deterministik (`margin`, `current ratio`, `cash runway`), radar chart, dan narasi strategis berbasis Gemini AI.
- **FluxAI Chat Widget (`/api/chat-ai`):** Konsultasi keuangan kontekstual berbasis data bisnis milik tenant sendiri *(aktif untuk Owner dengan langganan berbayar aktif)*.
- **Aktivitas Usaha (`/owner/audit`):** Audit log terisolasi per bisnis.
- **Manajemen Pengguna & Langganan (`/owner/pengguna`, `/owner/langganan`):** Kelola Admin/Kasir serta pembayaran langganan via **Midtrans (QRIS / Virtual Account / Snap)**.

### 5. Super Admin (`/super-admin`)
- **Overview & Keuangan Platform:** Pemantauan MRR/pendapatan langganan, pengeluaran platform, saldo bersih, dan pencatatan penarikan (`withdrawals`).
- **Persetujuan Pendaftaran & Trial:** Review akun trial baru, pengaturan durasi trial dinamis, dan kontrol status aktif/ban pengguna.
- **Manajemen Paket Subscription & Payment Link:** CRUD paket berlangganan dan sinkronisasi Midtrans Payment Link.
- **CMS Landing Page & Audit Log Platform:** Kelola konten landing page dan telusuri log keamanan lintas tenant (ekspor CSV tersedia).

---

## Tech Stack

| Layer | Teknologi |
|---|---|
| **Framework & UI** | Next.js `16.4.5` (App Router, Turbopack, `proxy.ts`), React `19.2.8`, TypeScript `5`, Tailwind CSS `v4`, Lucide Icons |
| **Visualisasi & Ekspor** | Recharts, SWR, ExcelJS (ekspor `.xlsx`), QR SVG Generator internal (`frontend/lib/qr-generator.ts`) |
| **Database & Auth** | Supabase (PostgreSQL, Row Level Security, RPC `SECURITY DEFINER`, `@supabase/ssr`, Google OAuth) |
| **AI / LLM** | Google Gemini Developer API (`v1beta`, default fallback `gemini-3.5-flash-lite` → `gemini-3.5-flash` → `gemini-2.5-flash`) |
| **Pembayaran** | Midtrans (Core API QRIS/Bank Transfer VA, Snap, Payment Links, Webhook SHA-512) |
| **Keamanan** | Cloudflare Turnstile, Web Crypto API (`AES-256-GCM` & `HMAC-SHA256`), CSP & HSTS Security Headers |
| **Validasi & Email** | Zod `v4`, Resend API *(opsional untuk notifikasi email approval & pembayaran)* |
| **Hosting** | Vercel |

---

## Arsitektur 4-Pilar Modular

```text
fluxa/
├── frontend/                           # Pilar 1: Aplikasi Web Next.js (App Router)
│   ├── app/
│   │   ├── (admin)/admin/              # Portal Admin operasional toko
│   │   ├── (auth)/                     # Halaman /login & /register
│   │   ├── (kasir)/kasir/              # Portal POS Kasir, riwayat & shift
│   │   ├── (owner)/owner/              # Portal Owner, rapor AI, cashflow, laporan, langganan
│   │   ├── (owner-audit)/owner/audit/  # Halaman log aktivitas usaha per tenant
│   │   ├── (super-admin)/super-admin/  # Panel Super Admin platform
│   │   ├── api/                        # Route Handlers API (lihat tabel endpoint)
│   │   ├── auth/callback/              # OAuth callback handler (Google Login & Register)
│   │   ├── langganan/                  # Redirect kompatibilitas ke /owner/langganan
│   │   ├── payment/finish/             # Halaman status & verifikasi pembayaran Midtrans
│   │   ├── syarat-ketentuan/           # Halaman syarat & ketentuan
│   │   ├── layout.tsx                  # Root layout, font Inter, ThemeProvider, ResolvedRouteProvider
│   │   ├── page.tsx                    # Landing page publik / redirect sesuai role
│   │   ├── error.tsx & not-found.tsx   # Boundary error & 404
│   │   └── robots.ts                   # Konfigurasi robots.txt SEO
│   ├── components/                     # Komponen UI modular (admin, auth, landing, layout, legal, onboarding, owner, pos, providers, ui)
│   ├── features/                       # Modul fitur besar (subscription, super-admin)
│   ├── content/landing-default.json    # Konten default landing page (fallback CMS)
│   ├── lib/                            # Helper keamanan, pembayaran, ekspor, kriptografi & Supabase SSR
│   │   ├── email/                      # Template & pengirim email (Resend)
│   │   ├── hooks/                      # Custom hooks (SWR refund requests)
│   │   ├── supabase/                   # client.ts, server.ts, middleware.ts, super-admin.ts, batch-query.ts, types.ts
│   │   ├── url-crypto.ts               # Enkripsi/dekripsi URL bar (/s/<token>) AES-256-GCM
│   │   ├── secure-storage.ts           # Enkripsi localStorage/sessionStorage AES-256-GCM + key hash SHA-256
│   │   ├── turnstile.ts                # Verifikasi token Cloudflare Turnstile (server-side)
│   │   ├── midtrans.ts                 # Signature SHA-512, Core API, Snap & anti-SSRF QR helper
│   │   ├── midtrans-webhook-handler.ts # Handler idempotent webhook Midtrans
│   │   ├── subscription-payment-sync.ts# Sinkronisasi status pembayaran ke DB
│   │   ├── plan-payment-link.ts        # Pembuatan/sinkronisasi Payment Link paket
│   │   ├── owner-report-export.ts      # Ekspor laporan CSV, Excel (.xlsx), dan cetak PDF
│   │   ├── qr-generator.ts             # Generator QRIS SVG mandiri (ISO/IEC 18004)
│   │   ├── unit-conversion.ts          # Konversi satuan resep & stok bersama
│   │   ├── cash-reconciliation.ts      # Rekonsiliasi kas shift kasir
│   │   ├── business-health-data.ts     # Loader data finansial server-only untuk AI/rapor
│   │   ├── cms.ts                      # Loader & validator CMS landing page
│   │   ├── site-url.ts                 # Allowlist origin & proteksi host-header injection
│   │   └── user-facing-error.ts        # Masking kode error teknis/SQLSTATE ke pesan ramah pengguna
│   ├── public/Fluxa-Logo.webp          # Aset logo statis
│   ├── next.config.ts                  # Security headers (HSTS, CSP, X-Frame-Options, dll.)
│   └── proxy.ts                        # Next.js 16 session refresh & enkripsi/rewrite URL (/s/<token>)
│
├── backend/                            # Pilar 2: Service Layer & Supabase Admin Adapters
│   ├── index.ts                        # Barrel export (@backend/*)
│   ├── supabase/
│   │   ├── admin.ts                    # getSupabaseAdminClient (server-only, service role)
│   │   └── types.ts                    # Re-export backward-compat → database/types
│   └── services/
│       └── financial-context.service.ts# Agregasi konteks finansial terisolasi per business_id
│
├── intelligence/                       # Pilar 3: Mesin Diagnosis Bisnis & AI Advisor
│   ├── index.ts                        # Barrel export (@intelligence/*)
│   ├── ai/
│   │   ├── gemini.ts                   # HTTP client Gemini API (v1beta) + sanitasi input prompt
│   │   ├── client.ts                   # Wrapper AI diagnosis kesehatan bisnis
│   │   ├── chat.ts                     # FluxAI conversational assistant & context builder
│   │   ├── customer-service.ts         # CS AI publik dengan filter anti-injection & output safety
│   │   ├── prompts.ts                  # System prompt & template diagnosis eksekutif
│   │   └── normalize-text.ts           # Normalisasi output teks AI
│   └── services/business-health/
│       ├── types.ts                    # Tipe data finansial & metrik 6 dimensi
│       ├── calculator.ts               # Kalkulasi margin, current ratio, runway, skor komposit
│       └── evaluator.ts                # Rules engine diagnosis & rekomendasi aksi taktis
│
└── database/                           # Pilar 4: Skema, Migrasi SQL & Tipe Database
    ├── types/index.ts                  # Sumber kanonik tipe Database & Json (@database/types)
    └── supabase/
        └── migrations/                 # 41 file migrasi SQL terurut (0001 s/d 0041)
```

**Arah dependensi modular:**
```text
frontend  →  backend  →  intelligence
                      →  database
```
Modul `intelligence/` dan `database/` tidak boleh mengimpor dari `backend/` atau `frontend/app`.

---

## Ringkasan Keamanan

- **Isolasi Multi-Tenant (RLS & Triggers):** Seluruh tabel operasional dipisahkan menggunakan `business_id` dengan Row Level Security (RLS) dan trigger isolasi tenant di PostgreSQL.
- **Enkripsi URL Bar (`/s/<token>`):** Rute dashboard (`/owner/*`, `/admin/*`, `/kasir/*`, `/super-admin/*`), `/payment/finish`, `/langganan`, serta `/login`/`/register` ber-query parameter dienkripsi menggunakan **AES-256-GCM** (IV acak 12-byte) melalui `proxy.ts` dan direwrite secara internal dengan `Referrer-Policy: no-referrer` dan `X-Robots-Tag: noindex, nofollow`.
- **Enkripsi Browser Storage:** Data sensitif di `localStorage` dan `sessionStorage` dienkripsi menggunakan **AES-256-GCM** dengan kunci per-user hasil derivasi `HMAC-SHA256` di server (`/api/internal/storage-key`) dan nama key yang di-hash `SHA-256` (`flx_sec_*` / `flx_pref_*`). Data sensitif otomatis dibersihkan saat logout.
- **Proteksi Bot & Autentikasi:** Login dan registrasi diverifikasi sisi server menggunakan **Cloudflare Turnstile** (fail-closed di produksi jika secret key tidak tersedia atau memakai test key) dan pembatasan ukuran payload JSON.
- **Integritas Pembayaran Midtrans:** Webhook memvalidasi signature **SHA-512** (`timingSafeEqual`), memverifikasi ulang status transaksi secara server-to-server ke API Midtrans, dan menerapkan pemrosesan atomik idempoten via RPC database. Gambar QR dibatasi ke origin resmi Midtrans untuk mencegah SSRF.
- **Keamanan AI:** `GEMINI_API_KEY` hanya dipakai di server lewat header `x-goog-api-key`, output LLM dirender sebagai node React (tanpa raw HTML), dan endpoint `/api/chat-ai` serta `/api/business-health` memverifikasi langganan berbayar aktif Owner.
- **Security Headers (`frontend/next.config.ts`):** `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, dan `Content-Security-Policy`.

---

## Ringkasan Endpoint API

| Kelompok | Endpoint |
|---|---|
| **Auth & Internal** | `POST /api/auth/login`, `POST /api/auth/register`, `GET /auth/callback`, `POST /api/internal/resolve-route`, `GET /api/internal/storage-key` |
| **Admin & POS** | `/api/admin/debt-receivables`, `/api/admin/expense-categories`, `/api/admin/promotions`, `/api/admin/refund-requests`, `/api/admin/users`, `/api/pos/expense`, `/api/pos/expense-categories` |
| **Owner & AI** | `POST /api/business-health`, `POST /api/chat-ai` |
| **Subscription & Midtrans** | `/api/subscription`, `/api/subscription/plans`, `/api/subscription/charge`, `/api/subscription/status`, `/api/subscription/cancel`, `/api/subscription/qr-image`, `/api/payments/status`, `POST /api/payments/notification`, `POST /api/midtrans/webhook` |
| **Super Admin** | `/api/super-admin/overview`, `/api/super-admin/finance`, `/api/super-admin/withdrawals`, `/api/super-admin/plans`, `/api/super-admin/plans/payment-link`, `/api/super-admin/registrations`, `/api/super-admin/trials`, `/api/super-admin/users`, `/api/super-admin/settings`, `/api/super-admin/cms`, `/api/super-admin/audit-log`, `/api/super-admin/profile` |
| **Publik & Sistem** | `GET /api/cms`, `POST /api/support-chat`, `GET /api/health` |

---

## Panduan Instalasi & Konfigurasi Lokal

### 1. Prasyarat
- **Node.js** `>= 20` (disarankan Node 22/24 LTS) dan **npm**
- Project **Supabase** aktif
- Akun **Midtrans** (Sandbox/Production)
- API Key **Google Gemini** (`GEMINI_API_KEY`)
- Widget **Cloudflare Turnstile** (opsional di lokal; wajib di produksi)

### 2. Instalasi Dependensi
```bash
npm install
```

### 3. Setup Database Supabase
Terapkan seluruh file migrasi SQL di folder `database/supabase/migrations/` secara berurutan mulai dari **`0001_extensions.sql`** hingga **`0041_backend_deep_audit_hardening.sql`** menggunakan Supabase SQL Editor atau Supabase CLI.

### 4. Konfigurasi Environment Variables
Salin `.env.example` menjadi `.env.local` (dan salin/sinkronkan ke `frontend/.env.local`, karena Next.js membaca env dari direktori workspace `frontend/`):

```bash
cp .env.example .env.local
cp .env.example frontend/.env.local
```

Daftar variabel lingkungan:

| Variabel | Scope | Keterangan |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Publik + Server | URL project Supabase (`https://<id>.supabase.co`) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Publik + Server | Supabase Anon/Publishable Key |
| `SUPABASE_URL` | Server-only | URL project Supabase untuk admin client |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only | Service Role Key Supabase *(jangan pernah diekspos ke browser)* |
| `MIDTRANS_SERVER_KEY` | Server-only | Server Key Midtrans untuk Core API, Snap, dan verifikasi webhook |
| `MIDTRANS_IS_PRODUCTION` | Server-only | `true` untuk produksi, `false` untuk sandbox |
| `NEXT_PUBLIC_MIDTRANS_IS_PRODUCTION` | Publik | Harus selaras dengan `MIDTRANS_IS_PRODUCTION` |
| `NEXT_PUBLIC_MIDTRANS_CLIENT_KEY` | Publik | Client Key Midtrans untuk memuat `snap.js` |
| `GEMINI_API_KEY` | Server-only | API Key Google Gemini untuk AI Advisor, ChatAI, dan CS Widget |
| `GEMINI_MODEL` | Server-only *(opsional)* | Override model utama (default `gemini-3.5-flash-lite`) |
| `NEXT_PUBLIC_SITE_URL` | Publik + Server | Base URL produksi (mis. `https://business-health-checkup-fluxa.vercel.app`) |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Publik | Site Key Cloudflare Turnstile *(wajib key asli di produksi)* |
| `TURNSTILE_SECRET_KEY` | Server-only | Secret Key Cloudflare Turnstile *(wajib key asli di produksi)* |
| `URL_ENCRYPTION_KEY` | Server-only | Kunci 32-byte (64 karakter hex) untuk enkripsi URL bar & derivasi kunci storage |
| `RESEND_API_KEY` | Server-only *(opsional)* | API Key Resend untuk email persetujuan registrasi & bukti pembayaran |
| `RESEND_FROM_EMAIL` | Server-only *(opsional)* | Alamat pengirim email terverifikasi (mis. `Fluxa <noreply@domain.com>`) |

Buat `URL_ENCRYPTION_KEY` acak dengan perintah:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### 5. Konfigurasi Google OAuth & Cloudflare Turnstile
- **Google OAuth (Supabase Auth → URL Configuration & Providers → Google):**
  - Tambahkan Redirect URL: `http://localhost:3000/auth/callback` (lokal) dan `https://<domain-anda>/auth/callback` (produksi).
- **Cloudflare Turnstile (Dashboard → Turnstile → Add widget):**
  - Tambahkan hostname **tanpa `https://` dan tanpa `/` di akhir**, contoh: `business-health-checkup-fluxa.vercel.app` (dan `localhost` bila ingin memakai key yang sama saat development).
  - Jangan gunakan menu **Websites / Add a domain** untuk domain `*.vercel.app`.

### 6. Menjalankan Perintah
```bash
# Server development (http://localhost:3000)
npm run dev

# Pemeriksaan ESLint
npm run lint

# Build produksi Next.js
npm run build

# Menjalankan hasil build produksi
npm run start
```

---

## Panduan Deployment Produksi (Vercel)

1. Impor repositori ke **Vercel** (output build otomatis mengarah ke `.next` di root sesuai `frontend/next.config.ts`).
2. Tambahkan seluruh variabel pada tabel **Environment Variables** di atas pada **Project Settings → Environment Variables** untuk environment **Production** (pastikan `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`, dan `URL_ENCRYPTION_KEY` sudah terisi dengan kunci produksi).
3. Di **Midtrans Merchant Dashboard → Settings → Configuration → Payment Notification URL**, arahkan webhook ke:
   - `https://<domain-anda>/api/midtrans/webhook` *(atau `/api/payments/notification`)*
4. Lakukan **Redeploy** setiap kali mengubah variabel `NEXT_PUBLIC_*`.
5. Verifikasi kesehatan deployment dengan mengakses `GET https://<domain-anda>/api/health` (harus mengembalikan HTTP `200` dengan `status` dan `timestamp`).

---

## Aturan Utama Pengembangan

- **Mata Uang:** Seluruh kolom nominal uang di database dan kalkulator bisnis menggunakan tipe `integer` rupiah utuh (bukan float/desimal).
- **Integritas Transaksi:** Mutasi shift, penjualan, void, dan stok wajib melalui RPC Supabase (`open_shift`, `create_sale`, `close_shift`, `void_sale`, `adjust_stock`, `approve_sale_refund_request`, `reject_sale_refund_request`).
- **Akses Role & Tenant:** Isolasi tenant wajib dijaga melalui RLS PostgreSQL (`business_id = public.current_business_id()`) dan validasi sesi server via `supabase.auth.getUser()`.
- **Alur Aplikasi:** Pengguna diarahkan ke portal sesuai peran (`/owner`, `/admin`, `/kasir`, `/super-admin`) dengan navigasi bersama `Sidebar` & `Topbar`, serta URL bar terenkripsi (`/s/<token>`) melalui `proxy.ts`.
- **Keamanan Kredensial:** Jangan pernah menaruh kredensial nyata, `.env.local`, atau `SUPABASE_SERVICE_ROLE_KEY` di kode klien maupun repositori Git.
