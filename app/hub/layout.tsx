import { Libre_Franklin, Source_Sans_3 } from 'next/font/google'
import type { Metadata, Viewport } from 'next'

const libreFranklin = Libre_Franklin({
  subsets: ['latin'],
  variable: '--hub-heading-font',
  display: 'swap',
})
const sourceSans = Source_Sans_3({
  subsets: ['latin'],
  variable: '--hub-font',
  display: 'swap',
})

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
  return (
    <div lang="id" className={`${libreFranklin.variable} ${sourceSans.variable}`}>
      {children}
    </div>
  )
}
