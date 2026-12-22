// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';

// Served at https://milenaveleva.github.io/recipes-archive/ by default (a GitHub Pages project
// site). A host that serves the site at its root (Cloudflare Pages) sets SITE_URL and BASE_PATH=/.
// Every internal link/asset goes through src/lib/url.ts:withBase, so `base` is the only switch.
const SITE = process.env.SITE_URL || 'https://milenaveleva.github.io';
const BASE = process.env.BASE_PATH || '/recipes-archive';

// https://astro.build/config
export default defineConfig({
  site: SITE,
  base: BASE,
  trailingSlash: 'ignore',
  integrations: [sitemap(), react()],
  vite: {
    plugins: [tailwindcss()],
  },
});
