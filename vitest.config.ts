import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const require = createRequire(import.meta.url);
const shimPath = resolve(process.cwd(), 'tests/worker-threads-shim.cjs');
if (existsSync(shimPath)) {
  require(shimPath);
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  test: {
    environment: 'node',
    globals: true,
    pool: 'forks',
    execArgv: existsSync(shimPath) ? [`--require=${shimPath}`] : [],
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
  },
});
