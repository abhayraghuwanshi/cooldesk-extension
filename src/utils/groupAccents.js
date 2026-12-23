/**
 * Heading colours for a workspace's link groups ("Cloudflare", "owner · GitHub"),
 * so each group can be found by colour before its label is read.
 *
 * Same lightness and chroma throughout, so no group looks more important than
 * another; only the hue changes. `light` is the twin for the white theme.
 * Blue is left out: it belongs to the plain "Links" row.
 * Ordered so neighbours differ strongly, since clashes move to the next one.
 */
export const GROUP_ACCENTS = [
  { accent: 'oklch(0.79 0.125 50)', light: 'oklch(0.47 0.115 50)' },   // orange
  { accent: 'oklch(0.79 0.125 160)', light: 'oklch(0.47 0.105 160)' }, // green
  { accent: 'oklch(0.79 0.125 325)', light: 'oklch(0.47 0.13 325)' },  // orchid
  { accent: 'oklch(0.79 0.125 125)', light: 'oklch(0.47 0.115 125)' }, // lime
  { accent: 'oklch(0.79 0.11 290)', light: 'oklch(0.47 0.13 290)' },   // lavender
  { accent: 'oklch(0.79 0.125 90)', light: 'oklch(0.47 0.1 90)' },     // gold
  { accent: 'oklch(0.79 0.11 200)', light: 'oklch(0.47 0.085 200)' },  // cyan
  { accent: 'oklch(0.79 0.125 10)', light: 'oklch(0.47 0.13 10)' },    // rose
];

function hash(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
  return h >>> 0;
}

/**
 * Map of group key -> { accent, light }. The colour comes from the key, not the
 * position, so re-sorting links by use doesn't recolour the headings. No two
 * groups share a colour until all of them are taken.
 */
export function assignGroupAccents(keys) {
  const n = GROUP_ACCENTS.length;
  const out = new Map();
  let used = new Set();
  [...new Set(keys)].sort().forEach((key) => {
    if (used.size === n) used = new Set();
    let i = hash(key) % n;
    while (used.has(i)) i = (i + 1) % n;
    used.add(i);
    out.set(key, GROUP_ACCENTS[i]);
  });
  return out;
}
