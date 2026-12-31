import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'PinPilot AI — Universal Pinterest Automation Platform',
  description:
    'Universal, zero-cost AI-powered Pinterest marketing and automation platform with multi-provider AI adapters, MCP tool orchestration, skill chaining, WordPress and Pinterest integrations, and DAG workflow execution.',
  openGraph: {
    title: 'PinPilot AI — Universal Pinterest Automation Platform',
    description:
      'Universal, zero-cost AI-powered Pinterest marketing and automation platform with multi-provider AI adapters, MCP tool orchestration, skill chaining, and DAG workflow execution.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'PinPilot AI — Universal Pinterest Automation Platform',
    description:
      'Universal, zero-cost AI-powered Pinterest marketing and automation platform.',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&family=Plus+Jakarta+Sans:wght@500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body
        suppressHydrationWarning
        className="bg-slate-50 text-slate-900 font-sans antialiased selection:bg-rose-100 selection:text-rose-900"
      >
        {children}
      </body>
    </html>
  );
}
