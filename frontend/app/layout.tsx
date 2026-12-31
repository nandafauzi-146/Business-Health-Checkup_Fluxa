import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { ThemeProvider } from "@/components/layout/ThemeProvider";
import DynamicTitle from "@/components/layout/DynamicTitle";
import { PRODUCTION_SITE_URL } from "@/lib/site-url";
import Script from "next/script";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
});

export const metadata: Metadata = {
  metadataBase: new URL(PRODUCTION_SITE_URL),
  title: "Fluxa | Kasir & Analisis Kesehatan Bisnis",
  description: "Sistem kasir (POS) terintegrasi dengan analisis kesehatan bisnis berbasis AI untuk UMKM. Setiap transaksi otomatis membentuk rapor finansial yang terarah.",
  icons: {
    icon: "/Fluxa-Logo.webp",
    apple: "/Fluxa-Logo.webp",
  },
  openGraph: {
    title: "Fluxa | Kasir & Analisis Kesehatan Bisnis",
    description: "Sistem kasir (POS) terintegrasi dengan analisis kesehatan bisnis berbasis AI untuk UMKM. Setiap transaksi otomatis membentuk rapor finansial yang terarah.",
    type: "website",
    locale: "id_ID",
    siteName: "Fluxa",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="id" className={inter.variable} suppressHydrationWarning>
      <body suppressHydrationWarning>
        <Script
          id="fluxa-theme-init"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{
            __html: `try {
              var accountId = localStorage.getItem('fluxa-theme-active-user');
              var preference = accountId ? localStorage.getItem('fluxa-theme:' + accountId) : null;
              if (!preference) preference = localStorage.getItem('fluxa-theme');
              if (preference !== 'light' && preference !== 'dark') preference = 'dark';
              var dark = preference === 'dark';
              document.documentElement.dataset.themePreference = preference;
              document.documentElement.dataset.theme = dark ? 'dark' : 'light';
              document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
            } catch (_) {
              document.documentElement.dataset.themePreference = 'dark';
              document.documentElement.dataset.theme = 'dark';
              document.documentElement.style.colorScheme = 'dark';
            }`,
          }}
        />
        <ThemeProvider>
          <DynamicTitle />
          {children}
        </ThemeProvider>
      </body>
    </html>
  );
}
