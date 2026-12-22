// @ts-check
import antfu from '@antfu/eslint-config'

export default antfu(
  {
    type: 'app',
    vue: true,
    unocss: true,
    pnpm: true,
    antislop: true,
    ignores: [
      'out/**',
      'dist/**',
      'release/**',
      '**/*.html',
      '**/*.css',
    ],
  },
)
