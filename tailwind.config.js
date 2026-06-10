/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/dashboard/**/*.{js,ts,jsx,tsx,html}'],
  theme: {
    extend: {
      colors: {
        adelion: {
          50: '#f0f7ff',
          100: '#e0effe',
          200: '#b9dffd',
          300: '#7cc5fc',
          400: '#36a7f8',
          500: '#0c8ce9',
          600: '#006fc7',
          700: '#0159a1',
          800: '#064b85',
          900: '#0b3f6e',
        },
      },
    },
  },
  plugins: [],
};
