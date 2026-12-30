// The owner's logo: kept as one clean picture, with its colors read out of it, so the whole app can match.
import { createHash } from 'node:crypto';
import { getKv, setKv, q } from './db.js';
import { colorsIn } from './logo-colors.js';

export const MAX_LOGO = 8 * 1024 * 1024;
const bad = (text) => Object.assign(new Error(text), { status: 400 });

/** Checks the file and makes it a PNG. A drawing (SVG) becomes a picture too, so nothing in it can ever run. */
export async function readLogo(buffer) {
  if (!buffer?.length) throw bad('That file is empty.');
  const sharp = (await import('sharp')).default; const open = () => sharp(buffer, { limitInputPixels: 50_000_000, density: 300 });
  const kind = (await open().metadata().catch(() => null))?.format;
  if (!['png', 'jpeg', 'webp', 'svg', 'gif'].includes(kind)) throw bad('Your logo has to be a PNG, JPG, WebP or SVG file.');
  // Only empty or white space around it is cut off. A solid color around it belongs to the brand.
  const first = await open().rotate().resize({ width: 32, height: 32, fit: 'fill', kernel: 'nearest' }).ensureAlpha().raw().toBuffer().catch(() => null);
  const space = first && (first[3] < 10 || Math.min(first[0], first[1], first[2]) > 240);
  const small = { width: 512, height: 512, fit: 'inside' };
  const { data: png, info } = await (space ? open().rotate().trim() : open().rotate()).resize(small).png().toBuffer({ resolveWithObject: true })
    .catch(() => open().rotate().resize(small).png().toBuffer({ resolveWithObject: true })).catch(() => { throw bad('That picture could not be opened. Try it as a PNG.'); });
  const dots = await sharp(png).resize({ width: 320, height: 320, fit: 'inside', kernel: 'nearest' }).ensureAlpha().raw().toBuffer(); const seen = colorsIn(dots);
  const darkEdge = dots[3] > 200 && Math.max(dots[0], dots[1], dots[2]) < 60;
  return { png, colors: seen.colors, wide: info.width / info.height > 1.9, plate: darkEdge || (seen.seeThrough > 0.02 && seen.light > 0.72) ? 'dark' : 'light' }; // white letters on nothing need something dark behind them
}

export async function saveLogo(userId, buffer) {
  const l = await readLogo(buffer); await setKv(userId, 'logo', { png: l.png.toString('base64') });
  return { logo: createHash('sha256').update(l.png).digest('hex').slice(0, 12), logoColors: l.colors, logoWide: l.wide, logoPlate: l.plate };
}
export const NO_LOGO = { logo: '', logoColors: [], logoWide: false, logoPlate: 'light' };
export const removeLogo = (userId) => q(`DELETE FROM kv WHERE user_id = $1 AND key = 'logo'`, [userId]);
export const savedLogo = async (userId) => { const l = await getKv(userId, 'logo'); return l?.png ? Buffer.from(l.png, 'base64') : null; };
/** The same logo as an icon for a phone's home screen. */
export const logoIcon = (png, plate) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="${plate === 'dark' ? '#0a0a0b' : '#ffffff'}"/><image x="56" y="56" width="400" height="400" href="data:image/png;base64,${png.toString('base64')}"/></svg>`;
