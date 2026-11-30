import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(tsdownBase({ entry: ['src/index.ts'], neverBundle: ['react','react-dom','@platform-modules/affiliate','@platform-modules/ledger', '@platform-modules/util'] }))
