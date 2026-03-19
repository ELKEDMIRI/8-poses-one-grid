import type { Metadata } from 'next'
import { Cormorant_Garamond, IBM_Plex_Mono } from 'next/font/google'
import './globals.css'

const cormorant = Cormorant_Garamond({
  subsets: ['latin'],
  weight: ['300', '400', '500', '600'],
  style: ['normal', 'italic'],
  variable: '--font-cormorant',
})

const ibmMono = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-ibm-mono',
})

export const metadata: Metadata = {
  title: 'Pose Grid — Editorial Generator',
  description: 'Generate 8 premium editorial poses from a single reference photo using Gemini AI',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${cormorant.variable} ${ibmMono.variable}`}>
      <body style={{ fontFamily: 'var(--font-ibm-mono)', overflow: 'hidden' }}>{children}</body>
    </html>
  )
}
