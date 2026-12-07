const test = require('node:test');
const assert = require('node:assert/strict');
const catalog = require('./helpers/predefined-outfits.cjs');
const { readOutfitContext, filterOutfitsByContext } = require('../outfit-context.js');
const { rankOutfits } = require('../outfit-ranking.js');
const { readOutfitFeedback } = require('../outfit-feedback.js');
const { readStylePreferences } = require('../style-preferences-store.js');

test('integration: catalog context stays within the occasion and clearing restores personalization', () => {
  const data = new Map([
    ['fitcheck:outfit-feedback:everyday-casual', 'up'],
    ['fitcheck:style-preferences', '{"styles":["classic"]}'],
  ]);
  const storage = { getItem: (key) => data.get(key) ?? null };
  const feedback = catalog.map((outfit) => ({ ...outfit, reaction: readOutfitFeedback(outfit.id, storage) }));
  const preferences = readStylePreferences(storage);
  const search = (query) => {
    const params = new URLSearchParams(query);
    const criteria = readOutfitContext(params);
    const candidates = catalog.filter(({ occasions }) => occasions.includes(params.get('occasion')));
    return rankOutfits(filterOutfitsByContext(candidates, criteria), feedback, preferences);
  };
  const ids = (results) => results.map(({ outfit }) => outfit.id);
  // Linen Weekend shares the liked white sneakers and adds the classic style, so it ranks above Weekend Outing.
  assert.deepEqual(ids(search('occasion=casual-weekend')),
    ['everyday-casual', 'linen-weekend', 'weekend-outing', 'fall-weekend-layers']);
  assert.deepEqual(ids(search('occasion=casual-weekend&weather=hot')), ['linen-weekend', 'weekend-outing']);
  assert.deepEqual(ids(search('occasion=casual-weekend&weather=cool')), ['fall-weekend-layers']);
  assert.deepEqual(ids(search('occasion=casual-weekend&weather=hot&dress-code=dressy')), []);
  assert.deepEqual(ids(search('occasion=dinner-out&weather=cool&dress-code=dressy&setting=outdoors')), []);
  assert.deepEqual(ids(search('occasion=casual-weekend&weather=&dress-code=')),
    ['everyday-casual', 'linen-weekend', 'weekend-outing', 'fall-weekend-layers']);
  assert.deepEqual(readStylePreferences(storage), preferences);
});
