import { describe, expect, it } from 'vitest';
import { cardImage } from './cardImage';

describe('cardImage', () => {
  it('takes the 500 px crop of a WP Recipe Maker site, with the original as fallback', () => {
    const url = 'https://desireerd.com/wp-content/uploads/2024/09/Muffins-3126.jpg';
    expect(cardImage(url)).toEqual({ src: 'https://desireerd.com/wp-content/uploads/2024/09/Muffins-3126-500x500.jpg', fallback: url });
  });
  it('drops the "-scaled" suffix, which the crops do not carry', () => {
    expect(cardImage('https://www.fodmapeveryday.com/a/Sauce-1-scaled.jpg').src).toBe('https://www.fodmapeveryday.com/a/Sauce-1-500x500.jpg');
  });
  it('keeps a photo that is already a sized version', () => {
    const url = 'https://www.fodmapeveryday.com/a/Sauce-735x490.jpg';
    expect(cardImage(url)).toEqual({ src: url });
  });
  it('asks the Samsung Food image server for a card-sized WebP', () => {
    const url = 'https://art.whisk.com/image/upload/fl_progressive,h_600,w_800,c_fill/v1/recipe/x.jpg';
    expect(cardImage(url)).toEqual({ src: 'https://art.whisk.com/image/upload/f_webp,h_540,w_720,c_fill/v1/recipe/x.jpg', fallback: url });
  });
  it('leaves every other site alone', () => {
    const url = 'https://cdn.kifli.hu/images/meals/large/x.jpg';
    expect(cardImage(url)).toEqual({ src: url });
  });
});
