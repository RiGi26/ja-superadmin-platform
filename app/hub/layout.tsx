import { Plus_Jakarta_Sans } from 'next/font/google'
import type { Metadata, Viewport } from 'next'

const jakarta = Plus_Jakarta_Sans({ subsets: ['latin'], variable: '--hub-font' })

export const metadata: Metadata = {
  title: 'Customer Hub | Webzoka',
  description: 'Kelola sistem, paket, dan tagihan Webzoka dari satu tempat.',
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#09090B',
}

export default function HubLayout({ children }: { children: React.ReactNode }) {
  return <div lang="id" className={jakarta.variable}>{children}</div>
}
