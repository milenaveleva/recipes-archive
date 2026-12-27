/**
 * The photo a card loads: a smaller version the source site itself publishes, where it has one.
 * A card is about 360 px wide; the originals run to 500 KB.
 */
export interface CardImage {
  src: string;
  /** The original, for the few photos whose smaller version does not exist. */
  fallback?: string;
}

/** Sites running WP Recipe Maker, which cuts a 500 × 500 version of every recipe photo. */
const SQUARE_CROP_HOSTS = new Set(['cookingforpeanuts.com', 'www.fodmapeveryday.com', 'desireerd.com']);

export function cardImage(url: string): CardImage {
  const { host } = new URL(url);
  if (host === 'art.whisk.com') {
    const src = url.replace(/\/upload\/[^/]*c_fill\//, '/upload/f_webp,h_540,w_720,c_fill/');
    return src === url ? { src } : { src, fallback: url };
  }
  if (SQUARE_CROP_HOSTS.has(host) && !/-\d+x\d+\.\w+$/.test(url)) {
    const src = url.replace(/(?:-scaled)?(\.(?:jpe?g|png|webp))$/i, '-500x500$1');
    return src === url ? { src } : { src, fallback: url };
  }
  return { src: url };
}
