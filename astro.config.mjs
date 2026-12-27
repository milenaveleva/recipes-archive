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

/**
 * Dev-server relay for kifli's OAuth token endpoint, which sends no CORS headers: the browser
 * posts the code (or refresh token) here and the dev server forwards it server-side. kifli
 * accepts sign-in redirects only to loopback addresses, so the kifli basket button works from
 * `npm run dev` alone and the static build needs no relay.
 */
const kifliTokenRelay = {
  name: 'kifli-token-relay',
  /** @param {import('vite').ViteDevServer} server */
  configureServer(server) {
    // Astro's dev server may strip the base before Vite middlewares run, so match the path with
    // or without it.
    server.middlewares.use(async (req, res, next) => {
      const path = (req.url ?? '').split('?')[0];
      if (path !== '/kifli-token' && path !== `${BASE.replace(/\/$/, '')}/kifli-token`) return next();
      if (req.method !== 'POST') {
        res.statusCode = 405;
        return res.end();
      }
      let body = '';
      for await (const chunk of req) body += chunk;
      try {
        const upstream = await fetch('https://identity.kifli.hu/oauth2/token', {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body,
        });
        res.statusCode = upstream.status;
        res.setHeader('content-type', upstream.headers.get('content-type') ?? 'application/json');
        res.end(await upstream.text());
      } catch (err) {
        res.statusCode = 502;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ error: 'kifli unreachable', error_description: String(err) }));
      }
    });
  },
};

// https://astro.build/config
export default defineConfig({
  site: SITE,
  base: BASE,
  trailingSlash: 'ignore',
  integrations: [sitemap({ filter: (page) => !page.includes('/cards/') }), react()],
  vite: {
    plugins: [tailwindcss(), kifliTokenRelay],
  },
});
