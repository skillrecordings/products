import localFont from 'next/font/local'

// Latin Inter from Google Fonts (v21), under INTER-OFL.txt. Keep this local:
// the remote font loader can fail when Google changes the CSS or asset URL.
export const inter = localFont({
  src: './inter-latin.woff2',
  display: 'swap',
  variable: '--font-sans',
  weight: '400 800',
  style: 'normal',
})
