import type { Metadata } from 'next';
import Script from 'next/script';
import { AppProviders } from '@/components/AppProviders';
import './globals.css';

export const metadata: Metadata = {
  title: 'AGBTech Planner — Portfolio & Kanban Governance SaaS',
  description: 'Multi-tenant Portfolio Project Management Planner with Dual-Tier Kanban, Hierarchical RBAC, INR Budgeting, and Audit Trail.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="font-sans antialiased selection:bg-indigo-500/20">
        <Script
          src="https://accounts.google.com/gsi/client"
          strategy="afterInteractive"
        />
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
