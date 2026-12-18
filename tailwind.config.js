/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: '#15211b',
        sage: '#6d806f',
        cream: '#f5f7f2',
      },
    },
  },
  plugins: [],
}
