import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist', 'src-tauri']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommendedTypeChecked,
      // eslint-plugin-react-hooks ≥7.1 folds React Compiler rules into
      // `recommended`, set-state-in-effect and purity among them; every
      // rule in the set is on (ruled 2026-11-30).
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
    },
  },
  {
    // invoke rejects with the command's own value, never an Error.
    // rejected() is that delivery, so the rule that wants an Error is off
    // for this file alone (rule 252).
    files: ['src/test/tauri.ts'],
    rules: {
      '@typescript-eslint/prefer-promise-reject-errors': 'off',
    },
  },
])
