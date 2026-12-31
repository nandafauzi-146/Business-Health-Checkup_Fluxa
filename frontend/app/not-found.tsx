import Link from 'next/link'

export default function NotFound() {
  return (
    <main
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px',
        background: 'var(--bg)',
        color: 'var(--ink)',
      }}
    >
      <section
        style={{
          width: '100%',
          maxWidth: '460px',
          textAlign: 'center',
          background: 'var(--panel)',
          border: '1px solid var(--line)',
          borderRadius: '18px',
          padding: '36px 28px',
          boxShadow: 'var(--shadow-soft)',
        }}
      >
        <p
          style={{
            margin: '0 0 8px',
            fontSize: '12px',
            fontWeight: 700,
            letterSpacing: '0.1em',
            color: 'var(--acc)',
            textTransform: 'uppercase',
          }}
        >
          404 · Tidak Ditemukan
        </p>
        <h1
          style={{
            margin: '0 0 10px',
            fontSize: '22px',
            fontWeight: 800,
            color: 'var(--ink)',
          }}
        >
          Halaman Tidak Tersedia
        </h1>
        <p
          style={{
            margin: '0 0 24px',
            fontSize: '14px',
            lineHeight: 1.6,
            color: 'var(--mute)',
          }}
        >
          Tautan yang Anda buka mungkin telah dipindahkan atau sudah tidak aktif.
        </p>
        <Link
          href="/"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: '42px',
            padding: '0 20px',
            borderRadius: '10px',
            background: 'var(--acc)',
            color: '#ffffff',
            fontSize: '14px',
            fontWeight: 600,
            textDecoration: 'none',
          }}
        >
          Kembali ke Beranda
        </Link>
      </section>
    </main>
  )
}
