import tsParser from '@typescript-eslint/parser'
import noRawDesignLiterals from './eslint-rules/no-raw-design-literals.js'

export default [
  {
    files: ['src/**/*.tsx'],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
        ecmaFeatures: { jsx: true },
      },
    },
    plugins: {
      'no-raw-design-literals': {
        rules: {
          'no-raw-design-literals': noRawDesignLiterals,
        },
      },
    },
    rules: {
      'no-raw-design-literals/no-raw-design-literals': 'error',
    },
  },
]
