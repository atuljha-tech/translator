import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Translator — Real-Time Hindi ↔ English Meeting Translator',
  description:
    'Low-latency bidirectional Hindi and English meeting translation powered by WebRTC, Web Audio API, and Groq AI.',
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col bg-[#f8f9fa] text-[#1f1f1f] selection:bg-blue-100 selection:text-blue-900">
        {children}
      </body>
    </html>
  );
}
