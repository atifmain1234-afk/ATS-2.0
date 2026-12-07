import type { Config } from "tailwindcss";
const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: { 950: "#050505", 900: "#111111", 800: "#181818", 700: "#272727", 600: "#3a3a3a" },
        ok: "#4ade80", warn: "#facc15", bad: "#f87171", info: "#7dd3fc",
      },
      fontFamily: { mono: ["ui-monospace", "SFMono-Regular", "Menlo", "monospace"] },
    },
  },
  plugins: [],
};
export default config;
