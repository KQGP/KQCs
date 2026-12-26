import type { Config } from 'tailwindcss';
export default {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: { ink: '#1b1840', paper: '#f5f4fd', brand: 'rgb(var(--brand) / <alpha-value>)', 'brand-dark': 'color-mix(in srgb, rgb(var(--brand)) 80%, black)', accent: '#ffb627', ok: '#15803d', bad: '#c0264b', warn: '#b45309' },
      borderRadius: { lg: '0.75rem', xl: '1rem', '2xl': '1.5rem' },
      fontFamily: { sans: ['var(--font-ui)', 'system-ui', 'sans-serif'] },
      boxShadow: { card: '0 10px 30px -18px rgb(var(--brand) / .35)' }
    }
  },
  plugins: []
} satisfies Config;
