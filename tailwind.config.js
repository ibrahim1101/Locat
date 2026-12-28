/** Locat UI 3.0 — every color resolves to a CSS variable defined in src/theme/themes.css. */
const v = (name) => `rgb(var(--${name}) / <alpha-value>)`;

export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: v("canvas"),
        s1: v("surface-1"),
        s2: v("surface-2"),
        s3: v("surface-3"),
        line: v("line"),
        "line-strong": v("line-strong"),
        ink: v("ink"),
        "ink-2": v("ink-2"),
        "ink-3": v("ink-3"),
        ember: v("ember"),
        "ember-hi": v("ember-hi"),
        "ember-ink": v("ember-ink"),
        "ember-soft": v("ember-soft"),
        titanium: v("titanium"),
        ok: v("ok"),
        warn: v("warn"),
        danger: v("danger"),
        info: v("info"),
        planned: v("planned"),
      },
      fontFamily: {
        sans: ["'Manrope Variable'", "Manrope", "system-ui", "sans-serif"],
        mono: ["'JetBrains Mono'", "ui-monospace", "monospace"],
      },
      fontSize: {
        "2xs": ["0.6875rem", { lineHeight: "1rem", letterSpacing: "0.02em" }],
      },
      borderRadius: { xl: "14px", "2xl": "20px", "3xl": "28px" },
      spacing: { "safe-t": "env(safe-area-inset-top)", "safe-b": "env(safe-area-inset-bottom)" },
      boxShadow: {
        lift: "0 1px 0 rgb(var(--specular) / 0.055) inset, 0 12px 32px -12px rgb(0 0 0 / 0.65)",
        panel: "0 1px 0 rgb(var(--specular) / 0.045) inset, 0 0 0 1px rgb(var(--line) / 0.85), 0 18px 40px -24px rgb(0 0 0 / 0.8)",
        float: "0 1px 0 rgb(var(--specular) / 0.08) inset, 0 28px 80px -18px rgb(0 0 0 / 0.82), 0 0 0 1px rgb(var(--line-strong) / 0.7)",
        ember: "0 1px 0 rgb(255 255 255 / 0.25) inset, 0 10px 28px -8px rgb(var(--ember) / 0.58)",
        "ember-lg": "0 1px 0 rgb(255 255 255 / 0.28) inset, 0 16px 40px -10px rgb(var(--ember) / 0.65)",
      },
      keyframes: {
        rise: { from: { opacity: 0, transform: "translateY(10px)" }, to: { opacity: 1, transform: "none" } },
        "sheet-up": { from: { transform: "translateY(100%)" }, to: { transform: "none" } },
        fade: { from: { opacity: 0 }, to: { opacity: 1 } },
        pop: { from: { opacity: 0, transform: "scale(.965) translateY(4px)" }, to: { opacity: 1, transform: "none" } },
        pulse2: { "0%,100%": { opacity: 1 }, "50%": { opacity: 0.35 } },
        eq: { "0%,100%": { transform: "scaleY(.3)" }, "50%": { transform: "scaleY(1)" } },
        drift: { "0%,100%": { transform: "translate(0,0) scale(1)" }, "50%": { transform: "translate(18px,-14px) scale(1.06)" } },
      },
      animation: {
        rise: "rise .38s cubic-bezier(.16,1,.3,1) both",
        "sheet-up": "sheet-up .32s cubic-bezier(.16,1,.3,1) both",
        fade: "fade .2s ease-out both",
        pop: "pop .24s cubic-bezier(.16,1,.3,1) both",
        pulse2: "pulse2 1.4s ease-in-out infinite",
        eq: "eq .9s ease-in-out infinite",
        drift: "drift 14s ease-in-out infinite",
      },
    },
  },
  plugins: [],
};
