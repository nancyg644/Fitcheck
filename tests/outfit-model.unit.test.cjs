const test = require('node:test');
const assert = require('node:assert/strict');
const { predefinedOutfits } = require('../outfit-data.js');
const { wardrobeCatalog } = require('../wardrobe-catalog.js');
const { getPredefinedOutfits } = require('../outfit-model.js');

test('predefined outfits resolve stable IDs, pieces, and tags without HTML or browser storage', () => {
  const outfits = getPredefinedOutfits(predefinedOutfits, wardrobeCatalog);
  assert.deepEqual(outfits.map(({ id }) => id), [
    'everyday-casual', 'smart-casual', 'weekend-outing', 'office-polish',
    'satin-after-dark', 'burgundy-evening', 'silver-spotlight', 'boardroom-blue',
    'black-tie-ready', 'turtleneck-date-night', 'linen-weekend', 'fall-weekend-layers',
  ]);
  for (const outfit of outfits) {
    assert.equal(Object.hasOwn(outfit, 'card'), false);
    assert.deepEqual(outfit.items.map(({ id }) => id), outfit.itemIds);
    assert.ok(outfit.items.every((item) => wardrobeCatalog.includes(item)));
    assert.ok(outfit.description.length > 0);
    assert.ok(outfit.occasions.length > 0);
  }
  const casual = outfits[0];
  assert.equal(casual.base, 'white-tshirt+blue-jeans');
  assert.deepEqual(casual.context.weather, ['warm']);
  assert.deepEqual(casual.styles, ['classic', 'minimalist', 'casual']);
  assert.equal(casual.quality, 3);
});

test('model records can change without mutating the predefined data or a later model read', () => {
  const original = structuredClone(predefinedOutfits);
  const [outfit] = getPredefinedOutfits(predefinedOutfits, wardrobeCatalog);
  outfit.name = 'Changed';
  for (const field of ['itemIds', 'occasions', 'styles', 'colors']) outfit[field].push('changed');
  for (const values of Object.values(outfit.context)) values.push('changed');
  assert.deepEqual(predefinedOutfits, original);
  assert.equal(getPredefinedOutfits(predefinedOutfits, wardrobeCatalog)[0].name, 'Everyday Casual');
});
