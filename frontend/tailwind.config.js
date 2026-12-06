/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,jsx,ts,tsx}"],
  theme: {
    extend: {
      // ── Brand Colors ──────────────────────────────────────────────────────
      colors: {
        // Primary — deep navy, professional and authoritative
        navy: {
          50:  "#eef2ff",
          100: "#e0e7ff",
          200: "#c7d2fe",
          300: "#a5b4fc",
          400: "#818cf8",
          500: "#1e3a5f",  // Primary brand navy
          600: "#1a3354",
          700: "#162b47",
          800: "#12243b",
          900: "#0e1d2f",
          950: "#080f1a",
        },
        // Charcoal — sidebar and surface backgrounds
        charcoal: {
          50:  "#f4f5f7",
          100: "#e8eaed",
          200: "#c8ccd2",
          300: "#a8adb7",
          400: "#686f7e",
          500: "#2d3142",  // Sidebar bg
          600: "#252838",
          700: "#1e202d",
          800: "#171923",
          900: "#101218",
          950: "#080911",
        },
        // Accent — gold, evokes justice/authority
        accent: {
          50:  "#fffbeb",
          100: "#fef3c7",
          200: "#fde68a",
          300: "#fcd34d",
          400: "#fbbf24",
          500: "#c8952a",  // Primary accent
          600: "#b07d20",
          700: "#92651a",
          800: "#744e14",
          900: "#5c3d0f",
          950: "#3a260a",
        },
        // Status colors
        status: {
          active:   "#10b981",
          pending:  "#f59e0b",
          closed:   "#6b7280",
          urgent:   "#ef4444",
          review:   "#3b82f6",
        },
      },

      // ── Typography ────────────────────────────────────────────────────────
      fontFamily: {
        sans: ["Inter", "system-ui", "sans-serif"],
        mono: ["JetBrains Mono", "Fira Code", "monospace"],
      },
      fontSize: {
        "2xs": ["0.625rem", { lineHeight: "1rem" }],
      },

      // ── Spacing & Sizing ──────────────────────────────────────────────────
      spacing: {
        sidebar: "16rem",   // 256px sidebar width
        navbar:  "3.75rem", // 60px top navbar height
      },

      // ── Border Radius ─────────────────────────────────────────────────────
      borderRadius: {
        xl2: "1rem",
        xl3: "1.5rem",
      },

      // ── Box Shadows ───────────────────────────────────────────────────────
      boxShadow: {
        card:    "0 2px 8px rgba(0,0,0,0.08), 0 1px 3px rgba(0,0,0,0.06)",
        "card-hover": "0 8px 24px rgba(0,0,0,0.12), 0 4px 8px rgba(0,0,0,0.08)",
        sidebar: "4px 0 16px rgba(0,0,0,0.15)",
        navbar:  "0 2px 8px rgba(0,0,0,0.08)",
      },

      // ── Animations ────────────────────────────────────────────────────────
      keyframes: {
        "fade-in": {
          "0%":   { opacity: "0", transform: "translateY(8px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        "slide-in": {
          "0%":   { opacity: "0", transform: "translateX(-8px)" },
          "100%": { opacity: "1", transform: "translateX(0)" },
        },
        "pulse-subtle": {
          "0%, 100%": { opacity: "1" },
          "50%":       { opacity: "0.7" },
        },
      },
      animation: {
        "fade-in":      "fade-in 0.3s ease-out both",
        "slide-in":     "slide-in 0.25s ease-out both",
        "pulse-subtle": "pulse-subtle 2s ease-in-out infinite",
      },
    },
  },
  plugins: [
    require("@tailwindcss/forms"),
  ],
};
