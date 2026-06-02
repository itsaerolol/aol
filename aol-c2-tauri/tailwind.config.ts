import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        c2: {
          bg:       "#080808",
          panel:    "#0c0c0c",
          border:   "#181818",
          "sp-top": "#14532d",
          "fa-top": "#1e3a5f",
          "c2-top": "#3f2a0a",
          "mem-top":"#2d1f4a",
        },
      },
      fontFamily: {
        mono: ['"Courier New"', "Courier", "monospace"],
      },
    },
  },
  plugins: [],
};

export default config;
