// Pure explanation rules. Callers supply model results and labels, without DOM or storage access.
function explainPersonalization({ score, liked, matches }, options) {
  if (!(score > 0)) return null;
  const list = new Intl.ListFormat('en');
  const reasons = [];
  if (matches.styles.length) {
    const styles = matches.styles.map((style) => options.styles[style].toLowerCase());
    reasons.push(`${list.format(styles)} styles`);
  }
  for (const color of matches.colors) {
    reasons.push(color === 'neutrals' ? 'neutral colors' : options.colors[color].toLowerCase());
  }
  if (matches.priority) reasons.push(`${matches.priority} outfits`);
  return reasons.length
    ? `Matches your preferences for ${list.format(reasons)}.`
    : liked ? 'You liked this outfit.' : 'Shares pieces with outfits you liked.';
}

function contextPhrase({ field, value }, contextFields) {
  const option = contextFields[field].options[value].toLowerCase();
  switch (field) {
    case 'weather': return `${option} weather`;
    case 'dress-code': return `a ${option} dress code`;
    case 'setting':
      if (value === 'both') return 'indoor and outdoor settings';
      return value === 'indoors' ? 'an indoor setting' : 'an outdoor setting';
    default: return value === 'seated' ? 'mostly seated plans' : 'plans with lots of walking';
  }
}

function explainOutfitContext(outfit, { occasion, criteria, contextFields, occasionNames }) {
  if (!criteria.length) return '';
  const list = new Intl.ListFormat('en');
  const matches = `Matches ${list.format(criteria.map((criterion) => contextPhrase(criterion, contextFields)))}.`;
  const occasionNote = outfit.generated && occasion ? `Suitable for ${occasionNames[occasion]}.` : '';
  return [occasionNote, matches].filter(Boolean).join(' ');
}

function explainOutfitRationale({ items, occasions, context }, { occasion, criteria, contextFields, occasionNames }) {
  const forOccasion = occasions.includes(occasion) ? occasion : occasions[0];
  const preferredCode = criteria.find(({ field }) => field === 'dress-code')?.value;
  const codes = context['dress-code'];
  const usualCode = { work: 'smart-casual', 'casual-weekend': 'casual', party: 'dressy' }[forOccasion];
  const dressCode = [preferredCode, usualCode, ...codes].find((code) => codes.includes(code));
  const codeLabel = contextFields['dress-code'].options[dressCode]?.toLowerCase();
  const clothing = items.find(({ category }) => category === 'dresses') ??
    items.find(({ category }) => category === 'outerwear') ??
    items.find(({ category }) => category === 'tops');
  const shoes = items.find(({ category }) => category === 'shoes');
  const pieces = new Intl.ListFormat('en').format([clothing, shoes].filter(Boolean).map(({ name }) => name));
  const reasons = {
    work: 'keep the outfit polished for a day at work',
    'dinner-out': 'give the outfit a put-together finish for a meal out',
    'date-night': 'give the outfit a coordinated finish for an evening together',
    'casual-weekend': 'make an easy combination for relaxed plans',
    party: 'give the outfit a coordinated finish for a celebration',
  };
  const purpose = reasons[forOccasion] ?? 'make a coordinated combination';
  const dressNote = codeLabel && preferredCode !== dressCode ? ` with a ${codeLabel} dress code` : '';
  const label = forOccasion ? `Why this works for ${occasionNames[forOccasion]}` : 'Why this works';
  return `${label}: ${pieces} ${purpose}${dressNote}.`;
}

if (typeof module !== 'undefined') {
  module.exports = { explainPersonalization, explainOutfitContext, explainOutfitRationale };
}
