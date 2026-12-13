import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig({
  ...tsdownBase({
    entry: [
      'src/index.ts',
      'src/evaluation.ts',
      'src/vercel-evaluation.ts',
      'src/systemone-evaluation.ts',
      'src/openai-compat.ts',
      'src/anthropic.ts',
      'src/google.ts',
      'src/mock.ts',
      'src/pricing.ts',
      'src/redact.ts',
    ],
    neverBundle: ['@google/genai'],
  }),
  // Keep the published Google adapter within its native transport bundle budget.
  minify: { mangle: { keepNames: true } },
})
