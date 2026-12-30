// Reads the brand colors out of a picture.
const hex = (rgb) => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`.toUpperCase();

/** The colors that make up most of a picture, most common first. White, black and gray don't count. */
export function colorsIn(data, share = 0.03) {
  const groups = new Map(); let colorful = 0; let solid = 0; let light = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]]; solid++; light += (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    if (Math.max(r, g, b) - Math.min(r, g, b) < 36) continue;
    colorful++; const key = (r >> 4) * 256 + (g >> 4) * 16 + (b >> 4); const x = groups.get(key) || [0, 0, 0, 0];
    x[0] += r; x[1] += g; x[2] += b; x[3]++; groups.set(key, x);
  }
  const found = [];
  // The soft edge of a letter is its color mixed with black or white. That is not a second brand color.
  const alike = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0) / (Math.hypot(...a) * Math.hypot(...b) || 1); const rest = (c) => c.map((v) => 255 - v);
  const vivid = (c) => Math.max(...c) - Math.min(...c);
  const edgeOf = (f, c, n) => n < f.n * 0.4 && (alike(f.c, c) > 0.985 || alike(rest(f.c), rest(c)) > 0.985);
  for (const [r, g, b, n] of [...groups.values()].sort((a, z) => z[3] - a[3])) {
    if (n < colorful * share) break;
    const c = [r / n, g / n, b / n];
    const home = found.find((f) => Math.hypot(...f.c.map((v, i) => v - c[i])) <= 80 || edgeOf(f, c, n));
    if (!home) { if (found.length < 5) found.push({ c, n, show: c }); }
    else if (n > home.n * 0.2 && vivid(c) > vivid(home.show) + 12) home.show = c; // of the light and the shadow side of one color, the bright one is the brand
  }
  return { colors: found.map((f) => hex(f.show)), light: solid ? light / solid : 0, seeThrough: 1 - solid / (data.length / 4) };
}
