const test = require('node:test');
const assert = require('node:assert/strict');
const { explainPersonalization, explainOutfitContext, explainOutfitRationale } = require('../outfit-explanations.js');
const { outfitContextFields, readOutfitContext } = require('../outfit-context.js');
const { rankOutfits } = require('../outfit-ranking.js');
const outfits = require('./helpers/predefined-outfits.cjs');

const styleOptions = {
  styles: { classic: 'Classic', minimalist: 'Minimalist' },
  colors: { neutrals: 'Neutrals', 'earth-tones': 'Earth tones' },
};
const occasionNames = {
  work: 'Work', 'dinner-out': 'Dinner Out', 'date-night': 'Date Night',
  'casual-weekend': 'Casual Weekend', party: 'Party',
};
const context = (query = '') => {
  const params = new URLSearchParams(query);
  return { occasion: params.get('occasion'), criteria: readOutfitContext(params),
    contextFields: outfitContextFields, occasionNames };
};
const ranked = (preferences = {}, feedback = []) => rankOutfits(outfits, feedback, preferences);

test('personalization explains only positive scores and distinguishes direct from shared Likes', () => {
  assert.equal(explainPersonalization(ranked()[0], styleOptions), null);
  const liked = { ...outfits[0], reaction: 'up' };
  const results = ranked({}, [liked]);
  assert.equal(explainPersonalization(results.find(({ outfit }) => outfit.id === liked.id), styleOptions),
    'You liked this outfit.');
  assert.equal(explainPersonalization(results.find(({ outfit }) => outfit.id === 'weekend-outing'), styleOptions),
    'Shares pieces with outfits you liked.');
  const [disliked] = rankOutfits([outfits[0]], [{ ...liked, reaction: 'down' }]);
  assert.equal(explainPersonalization(disliked, styleOptions), null);
});

test('matching styles, colors, and priority supply the explanation before feedback fallbacks', () => {
  const preferences = { styles: ['classic', 'minimalist'], colors: ['neutrals'], priority: 'comfort-first' };
  const result = ranked(preferences, [{ ...outfits[0], reaction: 'up' }])[0];
  const before = structuredClone(result);
  assert.equal(explainPersonalization(result, styleOptions),
    'Matches your preferences for classic and minimalist styles, neutral colors, and comfort-first outfits.');
  assert.deepEqual(result, before);
  assert.equal(explainPersonalization({ score: 1, matches: { styles: [], colors: ['earth-tones'], priority: null } },
    styleOptions), 'Matches your preferences for earth tones.');
});

test('context explanations cover each weather, dress code, setting, and activity choice', () => {
  for (const [query, phrase] of [
    ['weather=hot', 'hot weather'], ['weather=warm', 'warm weather'],
    ['weather=cool', 'cool weather'], ['weather=cold', 'cold weather'],
    ['dress-code=casual', 'a casual dress code'], ['dress-code=smart-casual', 'a smart casual dress code'],
    ['dress-code=dressy', 'a dressy dress code'], ['setting=indoors', 'an indoor setting'],
    ['setting=outdoors', 'an outdoor setting'], ['setting=both', 'indoor and outdoor settings'],
    ['activity=walking', 'plans with lots of walking'], ['activity=seated', 'mostly seated plans'],
  ]) {
    assert.equal(explainOutfitContext(outfits[0], context(query)), `Matches ${phrase}.`);
  }
  assert.equal(explainOutfitContext({ generated: true }, context()), '');
  assert.equal(explainOutfitContext({ generated: true }, context('occasion=work&weather=cool&activity=seated')),
    'Suitable for Work. Matches cool weather and mostly seated plans.');
});

test('rationales use the requested occasion and named pieces, with a supported dress code', () => {
  const satin = outfits.find(({ id }) => id === 'satin-after-dark');
  assert.equal(explainOutfitRationale(satin, context('occasion=date-night')),
    'Why this works for Date Night: Black Satin Halter Top and Blush Ballet Flats give the outfit a coordinated finish for an evening together with a dressy dress code.');
  assert.equal(explainOutfitRationale(satin, context()),
    'Why this works for Dinner Out: Black Satin Halter Top and Blush Ballet Flats give the outfit a put-together finish for a meal out with a dressy dress code.');
  const boardroom = outfits.find(({ id }) => id === 'boardroom-blue');
  assert.equal(explainOutfitRationale(boardroom, context('occasion=work')),
    'Why this works for Work: Navy Wool Blazer and Black Cap-Toe Oxfords keep the outfit polished for a day at work with a smart casual dress code.');
});

test('an explicit dress code appears in the context explanation without repeating in the rationale', () => {
  const outfit = outfits.find(({ id }) => id === 'burgundy-evening');
  const selected = context('occasion=party&dress-code=dressy&setting=indoors');
  const before = structuredClone({ outfit, selected });
  assert.equal(explainOutfitContext(outfit, selected), 'Matches a dressy dress code and an indoor setting.');
  assert.equal(explainOutfitRationale(outfit, selected),
    'Why this works for Party: Burgundy Satin Cocktail Dress and Silver Strappy Heels give the outfit a coordinated finish for a celebration.');
  assert.deepEqual({ outfit, selected }, before);
});
