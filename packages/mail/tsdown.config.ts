import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: [
      'src/index.ts',
      'src/resend.ts',
      'src/ses.ts',
      'src/postmark.ts',
      'src/brevo.ts',
      'src/sendgrid.ts',
      'src/capture.ts',
      'src/testing.ts',
    ],
    neverBundle: [
      'resend',
      'postmark',
      '@aws-sdk/client-sesv2',
      '@platform-modules/record-store',
    ],
  }),
)
