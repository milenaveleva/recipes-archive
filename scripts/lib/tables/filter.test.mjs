import { describe, it, expect } from 'vitest';
import { isSaltedName } from './filter.mjs';

const salted = (name, nameNative) => isSaltedName({ name, nameNative });

describe('isSaltedName (the salted-food rule of the table filter)', () => {
  it('drops a name that says salt was added', () => {
    for (const n of [
      'Peanuts, all types, dry-roasted, with salt',
      'Nuts, almond butter, plain, with salt added',
      'Tomato and vegetable juice (mixed), salt added',
      'Tomato, paste, with added salt',
      'Mixed nuts w/ salt',
      'Nut, cashew nut, salt',
      'Cod, salted',
    ]) expect(salted(n), n).toBe(true);
  });

  it('reads the native name for salted', () => {
    expect(salted('Tomato juice, pure juice, 3 g salt/L', 'Jus de tomate, pur jus, salé à 3 g/L')).toBe(true);
    expect(salted('Nut, peanut', 'Pähkinä, maapähkinä, suolattu')).toBe(true);
    expect(salted('Pop-corn, without oil, unsalted', 'Pop-corn ou maïs éclaté, sans huile, non salé')).toBe(false);
    expect(salted('Nut mix, without salt', 'Pähkinäsekoitus, suolaton')).toBe(false);
    expect(salted('Fish, salmon, chinook (spring), smoked', 'Poisson, saumon, quinnat, fumé et salé')).toBe(false);
  });

  it('drops salt-pickled and salt-pressed produce, salt-brined gherkins, goto-natto and kippered fish', () => {
    for (const [n, native] of [
      ['Cucumber, salt-pickled', 'きゅうり 漬物 塩漬'],
      ['Daikon, pickled, takuan, salt-pressed', '（だいこん類） 漬物 たくあん漬 塩押しだいこん漬'],
      ['Umeboshi (dried pickled ume), salt-pickled', 'うめ 梅干し 塩漬'],
      ['Gherkin pickled in salt and sugar brine', 'Gurka inlagd'],
      ['Gherkins pickled in salt brine drained', 'Saltgurka u. lag'],
      ['Natto, goto-natto (with rice koji and salt)', 'だいず ［納豆類］ 五斗納豆'],
      ['Fish, herring, Atlantic, kippered', 'Poisson, hareng, atlantique, fumé et salé'],
      ['Fish, salmon, king, chinook, kippered, canned (Alaska Native)', undefined],
    ]) expect(salted(n, native), n).toBe(true);
  });

  it('keeps smoked fish, gravlax and olives in brine', () => {
    for (const [n, native] of [
      ['Fish, salmon, chinook, smoked, (lox), regular', undefined],
      ['Trout, smoked, farmed', 'Truite, élevage, fumée'],
      ['Salmon, Atlantic, farmed, gravlax-cured', 'Laks, atlantisk, opdræt, gravad'],
      ['Olive, green, pickled in brine', 'オリーブ 塩漬 グリーンオリーブ'],
      ['Olives, black, salt-cured, in oil', 'Oliven, sorte, saltede, i olie'],
    ]) expect(salted(n, native), n).toBe(false);
  });

  it('keeps salt-free names, salt itself and merely salty foods', () => {
    for (const n of [
      'Peanuts, all types, dry-roasted, without salt',
      'Butter, plain, no added salt',
      'Bulgur, soaked in water, no added fat or salt',
      'Cashew nuts roasted w/o salt',
      'Sauce, soy, commercial, reduced salt',
      'Cod, salted, dried, desalted, raw',
      'Salt, table, iodised',
      'Salt, black (kala namak)',
      'Miso, rice, red, salty (aka)',
      'Capers, canned',
    ]) expect(salted(n), n).toBe(false);
  });
});
