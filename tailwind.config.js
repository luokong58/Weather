/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          "-apple-system",
          "BlinkMacSystemFont",
          '"SF Pro Display"',
          '"SF Pro Text"',
          '"Microsoft YaHei UI"',
          '"Segoe UI Variable Display"',
          '"Segoe UI"',
          "sans-serif",
        ],
      },
      colors: {
        weather: {
          bg: "var(--color-bg)",
          surface: "var(--color-surface)",
          elevated: "var(--color-surface-elevated)",
          primary: "var(--color-text-primary)",
          secondary: "var(--color-text-secondary)",
          accent: "var(--color-accent)",
          border: "var(--color-border)",
        },
      },
      borderRadius: {
        widget: "var(--radius-widget)",
        card: "var(--radius-card)",
        pill: "var(--radius-pill)",
      },
      boxShadow: {
        glass: "var(--shadow-glass)",
        elevated: "var(--shadow-elevated)",
      },
    },
  },
  plugins: [],
};
