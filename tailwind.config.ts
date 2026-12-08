import type { Config } from "tailwindcss";

// Semantic colour tokens (defined as RGB channels in app/globals.css) so opacity modifiers like border-ok/40 work.
const v = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: v("canvas"), surface: v("surface"), sunken: v("sunken"),
        line: v("line"), "line-strong": v("line-strong"),
        fg: v("fg"), "fg-2": v("fg-2"), muted: v("muted"), subtle: v("subtle"),
        accent: { DEFAULT: v("accent"), hover: v("accent-hover"), soft: v("accent-soft") },
        ok: v("ok"), warn: v("warn"), bad: v("bad"), info: v("info"),
        // Legacy names kept as aliases so nothing renders unstyled.
        ink: { 950: v("canvas"), 900: v("surface"), 800: v("sunken"), 700: v("line"), 600: v("line-strong") },
      },
      fontFamily: {
        sans: ["var(--font-geist-sans)", "ui-sans-serif", "system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"],
        mono: ["var(--font-geist-mono)", "ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
      fontSize: { "2xs": ["11px", "16px"] },
      boxShadow: { card: "0 1px 2px rgb(28 28 31 / 0.04)", pop: "0 8px 24px rgb(28 28 31 / 0.10)" },
    },
  },
  plugins: [],
};
export default config;
