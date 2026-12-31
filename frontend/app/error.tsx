'use client'

import Link from 'next/link'
import { useEffect } from 'react'

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error('Application error boundary caught:', {
      name: error.name,
      digest: error.digest ?? null,
    })
  }, [error])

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
        role="alert"
        aria-live="assertive"
        style={{
          width: '100%',
          maxWidth: '480px',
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
            color: 'var(--bad)',
            textTransform: 'uppercase',
          }}
        >
          Kendala Sistem
        </p>
        <h1
          style={{
            margin: '0 0 10px',
            fontSize: '22px',
            fontWeight: 800,
            color: 'var(--ink)',
          }}
        >
          Halaman Mengalami Gangguan Sementara
        </h1>
        <p
          style={{
            margin: '0 0 24px',
            fontSize: '14px',
            lineHeight: 1.6,
            color: 'var(--mute)',
          }}
        >
          Mohon maaf, terjadi kesalahan tak terduga saat memuat halaman ini. Silakan coba muat ulang atau kembali ke beranda.
        </p>
        <div style={{ display: 'flex', gap: '10px', justifyContent: 'center', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => reset()}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              minHeight: '42px',
              padding: '0 20px',
              borderRadius: '10px',
              border: '1px solid var(--acc)',
              background: 'var(--acc)',
              color: '#ffffff',
              fontSize: '14px',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Coba Muat Ulang
          </button>
          <Link
            href="/"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              minHeight: '42px',
              padding: '0 20px',
              borderRadius: '10px',
              border: '1px solid var(--line)',
              background: 'var(--bg)',
              color: 'var(--ink)',
              fontSize: '14px',
              fontWeight: 600,
              textDecoration: 'none',
            }}
          >
            Kembali ke Beranda
          </Link>
        </div>
      </section>
    </main>
  )
}
