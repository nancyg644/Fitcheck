const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { wardrobeCatalog } = require('../wardrobe-catalog.js');
const {
  compatibilityRules, brokenCompatibilityRules, isCompatible, isTrailReadyBottom,
} = require('../outfit-compatibility.js');

const catalog = new Map(wardrobeCatalog.map((item) => [item.id, item]));
const pieces = (ids) => ids.map((id) => {
  assert.ok(catalog.has(id), `unknown wardrobe piece ${id}`);
  return catalog.get(id);
});
const dressy = { weather: ['warm'], 'dress-code': ['dressy'], setting: ['indoors'], activity: ['seated'] };
const casualOutdoors = { weather: ['hot'], 'dress-code': ['casual'], setting: ['outdoors'], activity: ['walking'] };

// Each rule has at least one appropriate and one inappropriate combination.
const cases = [
  { rule: 'compatible-departments', stage: ['pairing', 'footwear', 'core', 'accessory'],
    ok: ['white-tuxedo-shirt', 'black-tuxedo-trousers', 'black-cap-toe-oxfords'],
    bad: ['white-tuxedo-shirt', 'black-tuxedo-trousers', 'silver-strappy-heels'] },
  { rule: 'coordinated-palette', stage: 'pairing',
    ok: ['pink-blouse', 'charcoal-pleated-trousers'], bad: ['pink-blouse', 'olive-cargo-pants'] },
  { rule: 'shared-dress-code', stage: 'pairing',
    ok: ['white-poplin-shirt', 'camel-chinos'], bad: ['black-satin-halter-top', 'blue-jeans'] },
  { rule: 'formal-dress-needs-heels', stage: 'footwear',
    ok: ['emerald-velvet-evening-gown', 'black-pointed-toe-pumps'],
    bad: ['burgundy-satin-cocktail-dress', 'blush-ballet-flats'] },
  { rule: 'no-double-denim', stage: 'core',
    ok: ['white-tshirt', 'blue-jeans', 'white-sneakers'], bad: ['blue-chambray-shirt', 'blue-jeans', 'white-sneakers'] },
  { rule: 'balanced-proportions', stage: 'core',
    ok: ['charcoal-hoodie', 'black-leggings', 'black-running-shoes'],
    bad: ['cream-cable-knit-sweater', 'sand-linen-trousers', 'white-sneakers'] },
  { rule: 'activewear-needs-casual-top', stage: 'core',
    ok: ['white-tshirt', 'black-leggings', 'black-running-shoes'],
    bad: ['silver-sequin-top', 'black-leggings', 'black-running-shoes'] },
  { rule: 'activewear-needs-sport-shoes', stage: 'core',
    ok: ['charcoal-hoodie', 'black-leggings', 'navy-canvas-sneakers'],
    bad: ['charcoal-hoodie', 'black-leggings', 'black-leather-loafers'] },
  { rule: 'running-shoes-stay-sporty', stage: 'core',
    ok: ['charcoal-hoodie', 'blue-jeans', 'black-running-shoes'],
    bad: ['white-poplin-shirt', 'camel-chinos', 'black-running-shoes'] },
  { rule: 'trail-shoes-need-trail-ready-bottoms', stage: 'core',
    ok: ['white-tshirt', 'olive-cargo-pants', 'taupe-hiking-boots'],
    bad: ['white-tshirt', 'blue-jeans', 'taupe-hiking-boots'] },
  { rule: 'layer-not-over-bulky-top', stage: 'core',
    ok: ['white-poplin-shirt', 'camel-chinos', 'white-sneakers', 'denim-jacket'],
    bad: ['cream-cable-knit-sweater', 'camel-chinos', 'white-sneakers', 'denim-jacket'] },
  { rule: 'no-denim-layer-over-denim', stage: 'core',
    ok: ['white-tshirt', 'camel-chinos', 'white-sneakers', 'denim-jacket'],
    bad: ['white-tshirt', 'blue-jeans', 'white-sneakers', 'denim-jacket'] },
  { rule: 'skip-styling-dependent-accessories', stage: 'accessory', extra: { context: casualOutdoors },
    ok: ['white-tshirt', 'camel-chinos', 'white-sneakers', 'cognac-crossbody-bag'],
    bad: ['white-tshirt', 'camel-chinos', 'white-sneakers', 'tan-leather-belt'] },
  { rule: 'dressy-outfits-get-dressy-accessories', stage: 'accessory', extra: { context: dressy },
    ok: ['black-satin-halter-top', 'black-tuxedo-trousers', 'silver-strappy-heels', 'gold-hoop-earrings'],
    bad: ['black-satin-halter-top', 'black-tuxedo-trousers', 'silver-strappy-heels', 'cognac-crossbody-bag'] },
  { rule: 'accessory-fits-outfit-context', stage: 'accessory', extra: { context: dressy },
    ok: ['black-satin-halter-top', 'black-tuxedo-trousers', 'silver-strappy-heels', 'silver-evening-clutch'],
    bad: ['black-satin-halter-top', 'black-tuxedo-trousers', 'silver-strappy-heels', 'olive-baseball-cap'] },
  { rule: 'sun-accessories-when-outdoors', stage: 'suggestion', extra: { outdoorsRequested: true },
    badExtra: { outdoorsRequested: false },
    ok: ['white-tshirt', 'light-wash-denim-shorts', 'white-sneakers', 'tortoiseshell-sunglasses'],
    bad: ['white-tshirt', 'light-wash-denim-shorts', 'white-sneakers', 'tortoiseshell-sunglasses'] },
];

test('every compatibility rule is named, documented, assigned a stage, and tested', () => {
  const names = compatibilityRules.map(({ name }) => name);
  assert.equal(new Set(names).size, names.length, 'rule names must be unique');
  for (const rule of compatibilityRules) {
    assert.match(rule.name, /^[a-z]+(-[a-z]+)*$/);
    assert.ok(rule.description.length > 20, `${rule.name} needs a description`);
    assert.ok(rule.stages.length > 0, `${rule.name} needs a stage`);
    assert.equal(typeof rule.check, 'function');
  }
  assert.deepEqual([...new Set(cases.map(({ rule }) => rule))].sort(), [...names].sort());
});

for (const { rule, stage, ok, bad, extra, badExtra } of cases) {
  test(`${rule}: accepts an appropriate combination and rejects an inappropriate one`, () => {
    assert.equal(brokenCompatibilityRules(stage, pieces(ok), extra).includes(rule), false,
      `${ok.join(' + ')} should pass ${rule}`);
    assert.ok(brokenCompatibilityRules(stage, pieces(bad), badExtra || extra).includes(rule),
      `${bad.join(' + ')} should break ${rule}`);
  });
}

test('appropriate core outfits pass every rule at once', () => {
  assert.ok(isCompatible('core', pieces(['white-poplin-shirt', 'camel-chinos', 'black-leather-loafers'])));
  assert.ok(isCompatible('core', pieces(['emerald-velvet-evening-gown', 'black-pointed-toe-pumps'])));
  assert.ok(isCompatible('core', pieces(['charcoal-hoodie', 'black-leggings', 'taupe-hiking-boots'])));
  assert.ok(isCompatible('core', pieces([
    'white-tshirt', 'olive-cargo-pants', 'brown-suede-chelsea-boots',
  ])));
  assert.ok(brokenCompatibilityRules('core', pieces([
    'white-tshirt', 'blue-jeans', 'white-sneakers', 'navy-wool-blazer',
  ])).includes('no-denim-layer-over-denim'));
});

test('a combination that breaks several rules reports each by name', () => {
  assert.deepEqual(
    brokenCompatibilityRules('core', pieces(['blue-chambray-shirt', 'blue-jeans', 'taupe-hiking-boots', 'denim-jacket'])),
    ['no-double-denim', 'trail-shoes-need-trail-ready-bottoms', 'no-denim-layer-over-denim'],
  );
});

test('rules judge attributes, so new catalog pieces work without code changes', () => {
  const khakiHikingPants = { id: 'khaki-hiking-pants', category: 'bottoms', color: 'sand', shape: 'straight',
    places: ['mountains'], dressCodes: ['casual'] };
  assert.equal(isTrailReadyBottom(khakiHikingPants), true);
  assert.equal(isTrailReadyBottom({ ...khakiHikingPants, places: ['city'] }), false);
  assert.equal(isTrailReadyBottom({ ...khakiHikingPants, color: 'denim' }), false);
  const source = fs.readFileSync(path.join(__dirname, '..', 'outfit-compatibility.js'), 'utf8');
  for (const { id } of wardrobeCatalog) assert.equal(source.includes(`'${id}'`), false, `rule hard-codes ${id}`);
});
