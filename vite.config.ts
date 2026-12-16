import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';
import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { reviewPlugin } from './scripts/reviews.ts';
import { galleryDisplayPlugin } from './scripts/gallery-display.ts';

export default defineConfig({
  server: {
    watch: {
      // Imports switch the small source manifest atomically. The original scans,
      // generated thumbnails, QA recordings and build output do not need HMR.
      ignored: [
        '**/var/**',
        '**/static/previews/nba-local/**',
        '**/build/**',
        '**/test-results/**',
        '**/.wrangler/**',
      ],
    },
  },
  plugins: [
    galleryDisplayPlugin(),
    reviewPlugin(),
    sveltekit({
      ...(process.env.CARDLAB_PUBLIC_ASSETS
        ? { files: { assets: process.env.CARDLAB_PUBLIC_ASSETS } }
        : {}),
      adapter: adapter({ pages: 'build', assets: 'build', strict: true }),
      preprocess: vitePreprocess(),
    }),
  ],
  test: {
    include: ['tests/domain/**/*.test.ts', 'tests/unit/**/*.test.ts'],
    environment: 'node',
    coverage: { include: ['src/lib/domain/**', 'src/lib/storage/**'] },
  },
});
