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
    expect(salted('Fish, herring, Atlantic, kippered', 'Poisson, hareng, atlantique, fumé et salé')).toBe(false);
  });

  it('keeps salt-free names, salt itself, salt-pickled and merely salty foods', () => {
    for (const n of [
      'Peanuts, all types, dry-roasted, without salt',
      'Butter, plain, no added salt',
      'Bulgur, soaked in water, no added fat or salt',
      'Cashew nuts roasted w/o salt',
      'Sauce, soy, commercial, reduced salt',
      'Cod, salted, dried, desalted, raw',
      'Salt, table, iodised',
      'Salt, black (kala namak)',
      'Cucumber, salt-pickled',
      'Fish, herring, Atlantic, kippered',
      'Miso, rice, red, salty (aka)',
      'Capers, canned',
    ]) expect(salted(n), n).toBe(false);
  });
});
