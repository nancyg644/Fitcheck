// Named, reusable compatibility rules for generated outfits.
// Rules read item attributes (category, color, shape, places, tags) rather than
// specific wardrobe IDs, so new catalog pieces are judged without code changes.
//
// Each rule runs at one or more stages of outfit generation:
//   pairing    - a top and bottom, before footwear is chosen
//   footwear   - the garment base plus shoes
//   core       - base, shoes, and an optional outerwear layer
//   accessory  - a core outfit plus one accessory (also used for liked variants)
//   suggestion - extra checks before FitCheck adds an accessory on its own
// A rule returns true when the combination is acceptable.

const paletteGroups = {
  neutrals: ['white', 'ivory', 'cream', 'black', 'charcoal', 'navy', 'denim', 'sand', 'taupe'],
  earth: ['olive', 'sage', 'camel', 'cognac', 'brown'],
  rosy: ['burgundy', 'pink', 'blush'],
};
const formalDressShapes = ['gown', 'cocktail'];
const casualTopShapesForActivewear = ['bulky', 'regular', 'fitted'];
const activewearShoeShapes = ['active', 'trail', 'clean-sneaker'];
const flowingBottomShapes = ['wide', 'fluid'];
const stylingDependentAccessoryShapes = ['belt', 'scarf', 'silk'];
const dressyAccessoryShapes = ['jewelry', 'clutch'];

function coordinatedColors(items) {
  const accents = [...new Set(items.map(({ color }) => color)
    .filter((color) => !paletteGroups.neutrals.includes(color)))];
  return accents.length <= 1 ||
    accents.every((color) => paletteGroups.earth.includes(color)) ||
    accents.every((color) => paletteGroups.rosy.includes(color));
}

function mixesDepartments(items) {
  const departments = new Set(items.map(({ department }) => department));
  return departments.has('mens') && departments.has('womens');
}

function sharedDressCodes(items) {
  return items[0].dressCodes.filter((code) => items.every((item) => item.dressCodes.includes(code)));
}

// Trail footwear needs a bottom built for movement or rugged outdoor wear.
function isTrailReadyBottom(bottom) {
  return Boolean(bottom) && (bottom.shape === 'active' ||
    (bottom.places.includes('mountains') && bottom.color !== 'denim'));
}

// Splits a list of wardrobe items into named slots that rules can read.
function outfitParts(items, extra = {}) {
  const slot = (category) => items.find((item) => item.category === category);
  const parts = {
    items, top: slot('tops'), bottom: slot('bottoms'), dress: slot('dresses'),
    shoes: slot('shoes'), layer: slot('outerwear'), accessory: slot('accessories'), ...extra,
  };
  parts.body = [parts.top, parts.bottom, parts.dress].filter(Boolean);
  return parts;
}

const compatibilityRules = [
  {
    name: 'compatible-departments',
    stages: ['pairing', 'footwear', 'core', 'accessory'],
    description: 'Unisex pieces pair with any department; menswear and womenswear do not mix.',
    check: ({ items }) => !mixesDepartments(items),
  },
  {
    name: 'coordinated-palette',
    stages: ['pairing', 'footwear', 'core', 'accessory'],
    description: 'Neutrals go with anything; at most one accent color, unless all accents are earth tones or all are rosy tones.',
    check: ({ items }) => coordinatedColors(items),
  },
  {
    name: 'shared-dress-code',
    stages: ['pairing', 'footwear', 'core'],
    description: 'Every piece must share at least one dress code (casual, smart-casual, or dressy).',
    check: ({ items }) => sharedDressCodes(items).length > 0,
  },
  {
    name: 'formal-dress-needs-heels',
    stages: ['footwear', 'core'],
    description: 'Cocktail dresses and evening gowns are only paired with heels.',
    check: ({ dress, shoes }) => !formalDressShapes.includes(dress?.shape) || shoes?.shape === 'heel',
  },
  {
    name: 'no-double-denim',
    stages: ['core'],
    description: 'A denim top and denim bottom are not worn together.',
    check: ({ top, bottom }) => !(top?.color === 'denim' && bottom?.color === 'denim'),
  },
  {
    name: 'balanced-proportions',
    stages: ['core'],
    description: 'A bulky top is not paired with wide or fluid bottoms.',
    check: ({ top, bottom }) => !(top?.shape === 'bulky' && flowingBottomShapes.includes(bottom?.shape)),
  },
  {
    name: 'activewear-needs-casual-top',
    stages: ['core'],
    description: 'Activewear bottoms pair only with bulky, regular, or fitted tops.',
    check: ({ top, bottom }) => bottom?.shape !== 'active' || casualTopShapesForActivewear.includes(top?.shape),
  },
  {
    name: 'activewear-needs-sport-shoes',
    stages: ['core'],
    description: 'Activewear bottoms need running, trail, or clean sneakers.',
    check: ({ bottom, shoes }) => bottom?.shape !== 'active' || activewearShoeShapes.includes(shoes?.shape),
  },
  {
    name: 'running-shoes-stay-sporty',
    stages: ['core'],
    description: 'Running shoes only go with activewear bottoms or a bulky casual top.',
    check: ({ top, bottom, shoes }) => shoes?.shape !== 'active' ||
      bottom?.shape === 'active' || top?.shape === 'bulky',
  },
  {
    name: 'trail-shoes-need-trail-ready-bottoms',
    stages: ['core'],
    description: 'Hiking boots need activewear or non-denim bottoms made for the mountains.',
    check: ({ bottom, shoes }) => shoes?.shape !== 'trail' || isTrailReadyBottom(bottom),
  },
  {
    name: 'layer-not-over-bulky-top',
    stages: ['core'],
    description: 'A light outer layer is not added over a bulky top.',
    check: ({ top, layer }) => !layer || top?.shape !== 'bulky',
  },
  {
    name: 'no-denim-layer-over-denim',
    stages: ['core'],
    description: 'A top or bottom made of denim is kept as the outermost garment in a generated outfit.',
    check: ({ top, bottom, layer }) => !layer || (top?.color !== 'denim' && bottom?.color !== 'denim'),
  },
  {
    name: 'skip-styling-dependent-accessories',
    stages: ['accessory'],
    description: 'Belts and scarves depend on how they are styled, so they are never added automatically.',
    check: ({ accessory }) => !accessory || !stylingDependentAccessoryShapes.includes(accessory.shape),
  },
  {
    name: 'dressy-outfits-get-dressy-accessories',
    stages: ['accessory'],
    description: 'Dressy outfits only take jewelry or a clutch.',
    check: ({ accessory, context }) => !accessory || !context?.['dress-code'].includes('dressy') ||
      dressyAccessoryShapes.includes(accessory.shape),
  },
  {
    name: 'accessory-fits-outfit-context',
    stages: ['accessory'],
    description: 'The accessory must suit every weather, dress code, setting, and activity of the outfit.',
    check: ({ accessory, context }) => !accessory || !context ||
      Object.entries(context).every(([field, values]) => {
        const tags = field === 'dress-code' ? accessory.dressCodes : accessory[field];
        return values.every((value) => tags.includes(value));
      }),
  },
  {
    name: 'sun-accessories-when-outdoors',
    stages: ['suggestion'],
    description: 'Caps, totes, and sunglasses are only suggested when the user asks for outdoor outfits.',
    check: ({ accessory, outdoorsRequested }) => accessory?.shape !== 'sun' || Boolean(outdoorsRequested),
  },
];

const rulesByStage = new Map();
for (const rule of compatibilityRules) {
  for (const stage of rule.stages) {
    if (!rulesByStage.has(stage)) rulesByStage.set(stage, []);
    rulesByStage.get(stage).push(rule);
  }
}

function rulesForStages(stages) {
  if (!Array.isArray(stages)) return rulesByStage.get(stages) ?? [];
  return compatibilityRules.filter(({ stages: ruleStages }) =>
    ruleStages.some((stage) => stages.includes(stage)));
}

// Returns the names of the rules a combination breaks at the given stages.
function brokenCompatibilityRules(stages, items, extra) {
  const parts = outfitParts(items, extra);
  return rulesForStages(stages)
    .filter(({ check }) => !check(parts))
    .map(({ name }) => name);
}

function isCompatible(stages, items, extra) {
  const parts = outfitParts(items, extra);
  return rulesForStages(stages).every(({ check }) => check(parts));
}

if (typeof module !== 'undefined') {
  module.exports = {
    compatibilityRules, brokenCompatibilityRules, isCompatible, coordinatedColors,
    sharedDressCodes, isTrailReadyBottom, outfitParts, mixesDepartments,
  };
}
