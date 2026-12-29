// Every app Composio can connect, with its name and logo, for the Connections page. No key and no sign-in needed to look.
// apps-list.json is the copy that came with this app. Once a day it asks Composio's own site for a newer one, and keeps what it has when that fails.
// Logos come through this app, so your browser never talks to another site by itself.
import { readFileSync } from 'node:fs';

const LIST = () => process.env.COMPOSIO_CATALOG_URL || 'https://docs.composio.dev/data/toolkits-list.json';
const LOGO = () => process.env.COMPOSIO_LOGO_URL || 'https://logos.composio.dev/api/';
const DAY = 24 * 3600_000;
const SLUG = /^[a-z0-9_-]{1,80}$/;
const one = ([slug, name, kind]) => ({ slug, name, kind });
let list = JSON.parse(readFileSync(new URL('./apps-list.json', import.meta.url), 'utf8')).map(one);
let names = new Map(list.map((a) => [a.slug, a.name]));
let asked = 0;

async function newer() {
  asked = Date.now();
  try {
    const res = await fetch(LIST(), { redirect: 'error', signal: AbortSignal.timeout(20_000) });
    if (!res.ok) return;
    const text = await res.text(); if (text.length > 5_000_000) return;
    const got = JSON.parse(text).filter((x) => SLUG.test(x?.slug || '') && !x.slug.startsWith('composio') && typeof x.name === 'string' && x.name).map((x) => one([x.slug, x.name.slice(0, 80), String(x.category || '').slice(0, 60)]));
    if (got.length < list.length / 2) return; // half a list is worse than yesterday's
    list = got; names = new Map(list.map((a) => [a.slug, a.name]));
  } catch { /* the one we have still works */ }
}

export const nameOf = (slug) => names.get(slug) || null;
const PAGE = 60;
/** One page of apps, most used first. Whatever starts with your words comes before what only contains them. */
export function browse({ q = '', from = 0 } = {}) {
  if (Date.now() - asked > DAY) newer();
  const flat = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''); const want = flat(String(q).slice(0, 80));
  const start = Math.max(0, Math.floor(Number(from)) || 0);
  let hits = list;
  if (want) { const rank = (a) => (flat(a.name).startsWith(want) ? 0 : flat(a.name).includes(want) || flat(a.slug).includes(want) ? 1 : 2); hits = list.map((a) => [rank(a), a]).filter(([r]) => r < 2).sort((a, b) => a[0] - b[0]).map(([, a]) => a); }
  return { total: hits.length, apps: hits.slice(start, start + PAGE), next: start + PAGE < hits.length ? start + PAGE : null };
}

const logos = new Map();
/** The logo of one app, or null. */
export async function logoOf(slug) {
  if (!SLUG.test(slug)) return null;
  const hit = logos.get(slug); if (hit) return hit;
  try {
    const res = await fetch(LOGO() + slug, { redirect: 'error', signal: AbortSignal.timeout(10_000) });
    const type = (res.headers.get('content-type') || '').split(';')[0].trim();
    if (!res.ok || !/^image\/(svg\+xml|png|jpeg|webp|gif)$/.test(type)) return null;
    const data = Buffer.from(await res.arrayBuffer()); if (!data.length || data.length > 300_000) return null;
    if (logos.size >= 400) logos.delete(logos.keys().next().value);
    logos.set(slug, { type, data });
    return logos.get(slug);
  } catch { return null; }
}
