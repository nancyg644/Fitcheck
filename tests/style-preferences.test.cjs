const test = require('node:test');
const assert = require('node:assert/strict');
const catalog = require('./helpers/predefined-outfits.cjs');
const { readStylePreferences, saveStylePreferences } = require('../style-preferences-store.js');
const { readOutfitFeedback } = require('../outfit-feedback.js');
const { readSavedOutfits } = require('../saved-outfits-store.js');
const { readWearHistory } = require('../wear-history-store.js');
const { rankOutfits } = require('../outfit-ranking.js');

test('integration: stored profile ranks the tagged occasion catalog and reset preserves other features', () => {
  const id = 'smart-casual';
  const wear = { outfitId: id, date: '2026-11-23' };
  const data = new Map([
    ['fitcheck:saved-outfits', JSON.stringify([id])],
    ['fitcheck:wear-history', JSON.stringify([wear])],
  ]);
  const storage = {
    getItem(key) { return data.get(key) ?? null; },
    setItem(key, value) { data.set(key, value); },
    removeItem(key) { data.delete(key); },
  };
  const work = catalog.filter(({ occasions }) => occasions.includes('work'));
  const ranked = () => rankOutfits(work, catalog.map((outfit) => ({
    ...outfit, reaction: readOutfitFeedback(outfit.id, storage),
  })), readStylePreferences(storage)).map(({ outfit }) => outfit.id);
  assert.deepEqual(ranked(), [id, 'office-polish', 'boardroom-blue']);
  assert.equal(saveStylePreferences({ styles: ['minimalist'], colors: ['neutrals'], priority: 'balanced' }, storage), true);
  // Office Polish matches all three choices, Boardroom Blue matches neutrals and balanced, Smart Casual only balanced.
  assert.deepEqual(ranked(), ['office-polish', 'boardroom-blue', id]);
  data.set(`fitcheck:outfit-feedback:${id}`, 'up');
  assert.deepEqual(ranked(), [id, 'office-polish', 'boardroom-blue']);
  assert.equal(saveStylePreferences(null, storage), true);
  assert.equal(readOutfitFeedback(id, storage), 'up');
  const known = new Set(catalog.map((outfit) => outfit.id));
  assert.deepEqual([...readSavedOutfits(known, storage)], [id]);
  assert.deepEqual(readWearHistory(known, storage).map(({ outfitId, date }) => ({ outfitId, date })), [wear]);
});
