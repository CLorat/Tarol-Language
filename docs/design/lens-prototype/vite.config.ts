import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
// relative paths, so the build also runs below a folder
export default defineConfig({ base: './', plugins: [svelte()], build: { chunkSizeWarningLimit: 900 } });
