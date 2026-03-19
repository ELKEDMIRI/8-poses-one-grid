import type { Config } from 'tailwindcss'

const config: Config = {
  content: [
    './pages/**/*.{js,ts,jsx,tsx,mdx}',
    './components/**/*.{js,ts,jsx,tsx,mdx}',
    './app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        studio: {
          black: '#080808',
          dark: '#0D0D0D',
          surface: '#141414',
          border: '#1E1E1E',
          'border-light': '#2A2520',
          muted: '#3A3530',
          secondary: '#7A7068',
          text: '#F2EDE4',
          gold: '#C9A96E',
          'gold-light': '#D4BA82',
          success: '#5A8A6A',
          error: '#8A4A4A',
        },
      },
      fontFamily: {
        mono: ['var(--font-ibm-mono)', 'monospace'],
        display: ['var(--font-cormorant)', 'serif'],
      },
      animation: {
        'spin-slow': 'spin 1.5s linear infinite',
        'fade-in': 'fadeIn 0.4s ease-out forwards',
        'scale-in': 'scaleIn 0.3s ease-out forwards',
      },
      keyframes: {
        fadeIn: {
          '0%': { opacity: '0', transform: 'translateY(4px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        scaleIn: {
          '0%': { opacity: '0', transform: 'scale(0.97)' },
          '100%': { opacity: '1', transform: 'scale(1)' },
        },
      },
    },
  },
  plugins: [],
}

export default config
