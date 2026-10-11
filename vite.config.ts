import adapter from '@sveltejs/adapter-static';
import {sveltekit} from '@sveltejs/kit/vite';
import {defineConfig} from 'vite';

export default defineConfig({
  plugins: [sveltekit({adapter: adapter({pages: 'dist', assets: 'dist'})})],
  // Bundle generated server imports so Deno can prerender with an isolated
  // dependency layout instead of relying on Node's hoisted transitive packages.
  ssr: {noExternal: true},
});
