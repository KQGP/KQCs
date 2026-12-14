import type { Config } from 'tailwindcss';
export default {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: { ink: '#0f1e1c', paper: '#f5f6f3', brand: '#0b5d4b', 'brand-dark': '#084a3b', accent: '#b8862b', ok: '#15803d', bad: '#b42318', warn: '#b45309' },
      fontFamily: { sans: ['var(--font-latin)', 'var(--font-arabic)', 'system-ui', 'sans-serif'] },
      boxShadow: { card: '0 1px 2px rgba(15,30,28,.05), 0 4px 16px rgba(15,30,28,.04)' }
    }
  },
  plugins: []
} satisfies Config;
