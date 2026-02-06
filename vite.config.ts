import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [sveltekit()],
	optimizeDeps: {
		include: ['protobufjs/minimal']
	},
	build: {
		target: 'es2020'
	},
	server: {
		port: 1337,
		strictPort: true
	},
	preview: {
		port: 1338,
		strictPort: true
	}
});
