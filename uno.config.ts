import { defineConfig, presetIcons, presetWind4 } from 'unocss'

export default defineConfig({
  presets: [
    presetWind4(),
    presetIcons({
      scale: 1.1,
      extraProperties: {
        'display': 'inline-block',
        'vertical-align': 'middle',
      },
    }),
  ],
  theme: {
    colors: {
      // Unified cool-neutral gray scale aligned with GitHub Primer light & dark themes.
      neutral: {
        50: '#f6f8fa',
        100: '#eef1f4',
        200: '#dfe5eb',
        300: '#cfd7df',
        400: '#959da5',
        500: '#59636e',
        600: '#424a53',
        700: '#30363d',
        800: '#21262d',
        900: '#161b22',
        950: '#0d1117',
      },
    },
  },
  shortcuts: {
    'icon-btn': 'inline-flex items-center justify-center rounded p-1.5 text-neutral-600 transition-colors hover:bg-neutral-200/70 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/70 disabled:opacity-40 disabled:pointer-events-none',
    'panel-border': 'border-neutral-200 dark:border-neutral-700/70',
  },
})
