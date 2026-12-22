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
  {
    files: ['package.json'],
    rules: {
      // electron-builder validates dependencies["electron-updater"] directly with semver and rejects `catalog:` specifiers
      'pnpm/json-enforce-catalog': [
        'error',
        {
          ignores: ['@types/vscode', 'electron-updater'],
        },
      ],
    },
  },
)
