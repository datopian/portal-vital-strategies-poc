/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './pages/**/*.{js,ts,jsx,tsx}',
    './components/**/*.{js,ts,jsx,tsx}',
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['var(--font-sans)', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        display: ['var(--font-display)', 'ui-serif', 'Georgia', 'serif'],
      },
      // Vital Strategies uses SQUARE corners. Their stylesheet is overwhelmingly
      // `border-radius: 0` (some of it `!important`), with circles reserved for social
      // icons and avatars. The rounded-xl/2xl/3xl look this portal inherited from the
      // Santa Monica frontend is off-brand, so the whole named scale is collapsed to 0
      // here rather than hand-editing ~60 class usages — new components then inherit
      // the convention automatically. `rounded-full` is kept for the circle cases.
      borderRadius: {
        none: '0',
        sm: '0',
        DEFAULT: '0',
        md: '0',
        lg: '0',
        xl: '0',
        '2xl': '0',
        '3xl': '0',
        full: '9999px',
      },
      // Vital Strategies palette, lifted from the live vitalstrategies.org stylesheet.
      colors: {
        brand: {
          DEFAULT: '#131e87', // Vital Strategies indigo — primary (nav, headings, CTAs)
          dark: '#0b1667', // deeper indigo — hovers, pressed states
          green: '#ffcb37', // brand gold — secondary accent (was green)
          red: '#ff5054', // brand coral — highlights, sliders, emphasis
        },
        // Accent scale (tints of brand indigo) used by the responsiveGrid table.
        accent: {
          DEFAULT: '#131e87',
          50: '#f2f3fa',
          100: '#e1e3f4',
        },
        // PAGE / MODULE GROUNDS — their exact `.theme--*` background colours.
        //
        // How their homepage actually works: `<body class="theme--blue">` sets ONE
        // continuous ground (`.theme--blue .main { background: #121e87 }`) for the whole
        // page. Sections do not alternate. Only individual modules override it —
        // `.action-box` cream, `.featured-resources` white, `.hp__section--video-feed-
        // module` dark navy. Alternating white/cream bands was an invention and read
        // badly; these tokens exist so a module can take a real brand ground.
        ground: {
          white: '#ffffff',
          cream: '#fbf4ef', // theme--cream
          sage: '#e0e5e4', // theme--sage
          pink: '#ffc8c9', // theme--pink
          blue: '#121e87', // theme--blue — the HOMEPAGE ground (one continuous colour)
          lightblue: '#b2d6f0', // theme--light_blue
          yellow: '#ffcb37', // theme--yellow
          vitalblue: '#131e87', // theme--vitalblue
          darkerblue: '#0b1963', // theme--darkerblue
          darkblue: '#131e3c', // theme--dark_blue
          black: '#0a1021', // theme--black
          eggplant: '#260d2b', // theme--eggplant
          gray: '#1f0924', // theme--gray
        },
        // Hairline borders that sit on the cream/sage grounds. Not from a named theme —
        // these are the only invented values left, kept minimal and only for rules.
        sand: {
          100: '#fbf4ef', // aliased to theme--cream so existing bg-sand-100 stays on-brand
          200: '#f1e8e1',
          300: '#e3d8d0',
        },
        // Near-black navy ink — utility strip, footer, high-contrast panels.
        ink: {
          DEFAULT: '#0a1021', // theme--black
          light: '#131e3c', // theme--dark_blue
        },
      },
    },
  },
  plugins: [require('@tailwindcss/typography')],
}
