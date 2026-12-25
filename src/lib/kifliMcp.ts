/**
 * Browser client for kifli.hu's official MCP server (https://mcp.kifli.hu/mcp), the interface
 * kifli publishes for assistants: sign-in is kifli's own OAuth page (authorization code + PKCE,
 * public client), and tools are called as JSON-RPC over streamable HTTP.
 *
 * kifli's login server accepts only loopback redirect URIs for self-registered apps, so sign-in
 * works from the site running locally (`npm run dev` at localhost:4321 or 127.0.0.1:4321). Its
 * token endpoint sends no CORS headers, so the code-for-token exchange goes through the dev
 * server's `/kifli-token` relay (astro.config.mjs). Tokens stay in this browser's localStorage.
 */
import { withBase } from './url';

const MCP_URL = 'https://mcp.kifli.hu/mcp';
const AUTHORIZE_URL = 'https://identity.kifli.hu/oauth2/authorize';
/** Public client registered with identity.kifli.hu for the local redirect URIs below. */
const CLIENT_ID = 'uUFD169oFeNV0eGWau29dgpfqfzUqC09LOKrjR2KyeI';
const SCOPE = 'openid offline_access email roles';
const LOCAL_ORIGINS = ['http://localhost:4321', 'http://127.0.0.1:4321'];
const REGISTERED_BASE = '/recipes-archive/';
const STORE = 'kifli-auth';
const PENDING = 'kifli-auth-pending';

interface Tokens {
  access_token: string;
  refresh_token?: string;
  /** Epoch ms. */
  expires_at: number;
}

/** Whether this page can sign in to kifli (its origin and base path are registered). */
export function canConnect(): boolean {
  return typeof location !== 'undefined' && LOCAL_ORIGINS.includes(location.origin) && withBase('/') === REGISTERED_BASE;
}

const redirectUri = () => `${location.origin}${withBase('/kifli/callback/')}`;

function load(): Tokens | null {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? 'null');
  } catch {
    return null;
  }
}

export function isConnected(): boolean {
  return load() != null;
}

export function disconnect() {
  localStorage.removeItem(STORE);
}

const b64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

/** Send the browser to kifli's sign-in page; the callback page returns it to `returnTo`. */
export async function connect(returnTo: string) {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  sessionStorage.setItem(PENDING, JSON.stringify({ verifier, state, returnTo }));
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: redirectUri(),
    scope: SCOPE,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    resource: MCP_URL,
  });
  location.assign(`${AUTHORIZE_URL}?${q}`);
}

async function tokenRequest(body: Record<string, string>): Promise<Tokens> {
  const res = await fetch(withBase('/kifli-token'), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, ...body }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) throw new Error(j.error_description || j.error || `kifli sign-in failed (${res.status})`);
  const tokens: Tokens = { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
  localStorage.setItem(STORE, JSON.stringify(tokens));
  return tokens;
}

/** Finish sign-in on the callback page; returns where to go next. */
export async function completeConnect(params: URLSearchParams): Promise<string> {
  const pending = JSON.parse(sessionStorage.getItem(PENDING) ?? 'null');
  sessionStorage.removeItem(PENDING);
  if (params.get('error')) throw new Error(params.get('error_description') || params.get('error')!);
  if (!pending || params.get('state') !== pending.state) throw new Error('Sign-in state did not match; start again from the recipe.');
  await tokenRequest({ grant_type: 'authorization_code', code: params.get('code') ?? '', redirect_uri: redirectUri(), code_verifier: pending.verifier, resource: MCP_URL });
  return pending.returnTo || withBase('/');
}

async function accessToken(): Promise<string> {
  const t = load();
  if (!t) throw new Error('Not connected to kifli.');
  if (t.expires_at - 60_000 > Date.now()) return t.access_token;
  if (!t.refresh_token) {
    disconnect();
    throw new Error('The kifli sign-in expired; connect again.');
  }
  try {
    return (await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh_token, resource: MCP_URL })).access_token;
  } catch (e) {
    disconnect();
    throw e;
  }
}

let session: { id: string | null; token: string } | null = null;
let rpcId = 0;

/** One JSON-RPC exchange; the reply may come as JSON or as a server-sent event stream. */
async function rpc(method: string, params: unknown, notify = false): Promise<any> {
  const token = await accessToken();
  const headers: Record<string, string> = {
    authorization: `Bearer ${token}`,
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  };
  if (session?.id) headers['mcp-session-id'] = session.id;
  const body = notify ? { jsonrpc: '2.0', method, params } : { jsonrpc: '2.0', id: ++rpcId, method, params };
  const res = await fetch(MCP_URL, { method: 'POST', headers, body: JSON.stringify(body) });
  if (res.status === 401) {
    disconnect();
    throw new Error('kifli refused the sign-in; connect again.');
  }
  if (!res.ok && !(notify && res.status === 202)) throw new Error(`kifli MCP error ${res.status}`);
  if (method === 'initialize') session = { id: res.headers.get('mcp-session-id'), token };
  if (notify) return null;
  const text = await res.text();
  const payload = (res.headers.get('content-type') ?? '').includes('text/event-stream')
    ? text
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => JSON.parse(l.slice(5)))
        .find((m) => m.id === body.id)
    : JSON.parse(text);
  if (!payload) throw new Error('kifli MCP sent no reply.');
  if (payload.error) throw new Error(payload.error.message || 'kifli MCP error');
  return payload.result;
}

async function ensureSession() {
  if (session && session.token === load()?.access_token) return;
  session = null;
  try {
    await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'recipes-archive', version: '1' } });
    await rpc('notifications/initialized', {}, true);
  } catch (e) {
    // A half-open session is never reused: the next call starts over.
    session = null;
    throw e;
  }
}

/** Call one kifli tool and return its parsed JSON result. */
export async function callTool<T = any>(name: string, args: Record<string, unknown>): Promise<T> {
  await ensureSession();
  const result = await rpc('tools/call', { name, arguments: args });
  if (result?.isError) throw new Error(result.content?.[0]?.text || `${name} failed`);
  if (result?.structuredContent) return result.structuredContent as T;
  const text = result?.content?.find((c: { type: string }) => c.type === 'text')?.text ?? 'null';
  return JSON.parse(text) as T;
}

const CONTEXT = 'Fill the basket with the ingredients of a recipe the user chose.';

export interface Favourite {
  productId: number;
  productName: string;
  inStock: boolean;
}

/** The kifli tool results wrap their data as { result: { success, data } }. */
const data = <T>(r: any): T => (r?.result?.data ?? r?.data ?? r?.result ?? r) as T;

export async function getFavourites(): Promise<Favourite[]> {
  return data<Favourite[]>(await callTool('get_all_user_favorites', { context: CONTEXT }));
}

/** productId → kifli's pack label (`textualAmount`, e.g. "500 g", "kb. 120 g"). */
export async function getPackLabels(ids: number[]): Promise<Record<string, string | null>> {
  if (!ids.length) return {};
  const r = data<Record<string, { textualAmount?: string | null }>>(
    await callTool('get_product_details', { context: CONTEXT, product_ids: ids, include_description: false }),
  );
  return Object.fromEntries(Object.entries(r ?? {}).map(([id, p]) => [id, p?.textualAmount ?? null]));
}

export async function addToCart(items: { productId: number; quantity: number }[]) {
  return callTool('add_items_to_cart', { context: CONTEXT, items });
}
