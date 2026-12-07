const test = require('node:test');
const assert = require('node:assert/strict');
const { readGenderPreference, saveGenderPreference, fitsGender } = require('../gender-preference.js');
const { wardrobeCatalog } = require('../wardrobe-catalog.js');

function memoryStorage() {
  const data = new Map();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
  };
}

test('the gender choice saves, ignores unknown values, and clears for Everyone', () => {
  const storage = memoryStorage();
  assert.equal(readGenderPreference(storage), null);
  assert.equal(saveGenderPreference('male', storage), true);
  assert.equal(readGenderPreference(storage), 'male');
  assert.equal(saveGenderPreference('female', storage), true);
  assert.equal(readGenderPreference(storage), 'female');
  assert.equal(saveGenderPreference(null, storage), true);
  assert.equal(storage.data.has('fitcheck:gender'), false);
  storage.data.set('fitcheck:gender', 'unknown');
  assert.equal(readGenderPreference(storage), null);
  const blocked = {
    getItem() { throw new Error('Blocked'); },
    setItem() { throw new Error('Blocked'); },
    removeItem() { throw new Error('Blocked'); },
  };
  assert.equal(readGenderPreference(blocked), null);
  assert.equal(saveGenderPreference('male', blocked), false);
});

test('each gender keeps unisex pieces and leaves out the other department', () => {
  const piece = (id) => wardrobeCatalog.find((item) => item.id === id);
  const tuxedo = [piece('white-tuxedo-shirt'), piece('black-tuxedo-trousers'), piece('black-cap-toe-oxfords')];
  const halter = [piece('black-satin-halter-top'), piece('black-tuxedo-trousers'), piece('silver-strappy-heels')];
  const everyday = [piece('white-tshirt'), piece('blue-jeans'), piece('white-sneakers')];
  assert.deepEqual([tuxedo, halter, everyday].map((items) => fitsGender(items, 'male')), [true, false, true]);
  assert.deepEqual([tuxedo, halter, everyday].map((items) => fitsGender(items, 'female')), [false, true, true]);
  assert.deepEqual([tuxedo, halter, everyday].map((items) => fitsGender(items, null)), [true, true, true]);
  const count = (gender) => wardrobeCatalog.filter((item) => fitsGender([item], gender)).length;
  assert.deepEqual([count('male'), count('female'), count(null)], [37, 51, 60]);
});
