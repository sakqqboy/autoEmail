import { existsSync } from 'node:fs'
import { defineConfig } from 'vitest/config'

// The local database's connection strings live in .env.local, written by
// `npm run db:init`. CI or another machine can set them in the environment instead.
if (existsSync('.env.local')) process.loadEnvFile('.env.local')

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Every integration file resets the same test database, so they run one at a time.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000
  }
})
