// @ts-nocheck -- Node APIs (process.env, node:url) are used at config load; this project has no @types/node.
import adapter from '@sveltejs/adapter-static';
import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// VITE_LIBRARY_DIAGNOSTICS=false excludes the Diagnostics panel from the
// bundle: a pre-resolution plugin swaps its import for an empty stub, ahead
// of the $lib alias (an alias entry alone loses that race and DCE cannot
// drop the dynamic-import chunk on its own).
const diagnosticsExcluded = process.env.VITE_LIBRARY_DIAGNOSTICS === 'false';
const diagnosticsStub = fileURLToPath(
	new URL('./src/lib/components/DiagnosticsPanelStub.svelte', import.meta.url)
);

export default defineConfig({
	resolve: {
		alias: {
			JSZip: 'jszip'
		}
	},
	plugins: [
		...(diagnosticsExcluded
			? [
					{
						name: 'exclude-diagnostics-panel',
						enforce: 'pre' as const,
						resolveId(id: string) {
							if (/DiagnosticsPanel\.svelte$/.test(id)) return diagnosticsStub;
						}
					}
				]
			: []),
		tailwindcss(),
		sveltekit({
			compilerOptions: {
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			adapter: adapter({
				pages: '../static',
				assets: '../static',
				fallback: 'index.html',
				precompress: false,
				strict: true
			})
		})
	],
	server: {
		proxy: {
			'/api': 'http://localhost:3000'
		}
	}
});
