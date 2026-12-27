/** The home page's search and filter index, fetched on the first search or filter (SearchFilter.astro). */
import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import { visibleRecipes } from '../lib/recipe';
import { buildSearchIndex } from '../lib/search-build';

export const GET: APIRoute = async () =>
  new Response(JSON.stringify(buildSearchIndex(visibleRecipes(await getCollection('recipes')))), {
    headers: { 'Content-Type': 'application/json' },
  });
