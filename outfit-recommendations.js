const outfitBrowse = (() => {
  const generationStarted = performance.now();
  const grid = document.querySelector('.outfit-grid');
  const more = document.getElementById('show-more-outfits');
  const catalog = new Map(wardrobeCatalog.map((item) => [item.id, item]));
  const displayed = new Set();
  const outfits = [...grid.querySelectorAll('.outfit-card')].map((card) => ({
    card,
    id: card.querySelector('.outfit-feedback').dataset.outfitId,
    name: card.querySelector('h3').textContent,
    occasions: card.dataset.occasions.split(' '),
    itemIds: [...card.querySelectorAll('[data-item-id]')].map((item) => item.dataset.itemId),
    styles: (card.dataset.styles ?? '').split(' '),
    colors: (card.dataset.colors ?? '').split(' '),
    priority: card.dataset.priority,
    context: Object.fromEntries(Object.keys(outfitContextFields).map((field) =>
      [field, (card.getAttribute(`data-${field}`) ?? '').split(' ')])),
  }));
  for (const outfit of outfits) {
    outfit.items = outfit.itemIds.map((id) => catalog.get(id));
    outfit.base = outfit.items.filter(({ category }) => ['tops', 'bottoms', 'dresses'].includes(category))
      .map(({ id }) => id).join('+');
    outfit.quality = 3;
  }
  const registry = new Map(outfits.map((outfit) => [outfit.id, outfit]));
  const predefinedSignatures = new Set(outfits.map(({ itemIds }) => outfitSignature(itemIds)));
  const criteria = readOutfitContext(new URLSearchParams(window.location.search));
  const occasion = new URLSearchParams(window.location.search).get('occasion');
  const initialFeedback = readFeedback();
  const likedIds = new Set(initialFeedback.filter(({ reaction }) => reaction === 'up').map(({ id }) => id));
  // The gender chosen on Home leaves out outfits with pieces from the other department.
  const gender = readGenderPreference();
  const generated = generateOutfits(wardrobeCatalog, occasion, criteria, matchOutfitContext, likedIds)
    .filter(({ itemIds, items }) => !predefinedSignatures.has(outfitSignature(itemIds)) && fitsGender(items, gender));
  const candidates = outfits.filter(({ card, items }) => !card.hidden && fitsGender(items, gender));
  const genderNote = document.getElementById('gender-note');
  if (gender) {
    const change = document.createElement('a');
    change.href = 'index.html';
    change.textContent = 'Change';
    genderNote.append(`Showing ${genderOptions[gender].toLowerCase()} and unisex outfits. `, change);
    genderNote.hidden = false;
  }
  const eligible = [...filterOutfitsByContext(candidates, criteria), ...generated.map((outfit) => ({
    ...outfit, generated: true,
  }))];
  for (const outfit of eligible) registry.set(outfit.id, outfit);

  function resolve(id) {
    if (typeof id !== 'string') return null;
    return registry.get(id) ?? resolveGeneratedOutfit(id, catalog);
  }

  function readFeedback() {
    const feedback = new Map();
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key?.startsWith(outfitFeedbackPrefix)) continue;
        const id = key.slice(outfitFeedbackPrefix.length);
        const outfit = resolve(id);
        if (outfit) feedback.set(id, { id, itemIds: outfit.itemIds, reaction: readOutfitFeedback(id) });
      }
    } catch {
      // Mounted buttons still carry reactions when storage is unavailable.
    }
    for (const { card, id, itemIds } of registry.values()) {
      if (!card) continue;
      const reaction = card.querySelector('[data-reaction][aria-pressed="true"]')?.dataset.reaction;
      feedback.set(id, { id, itemIds, reaction });
    }
    return [...feedback.values()];
  }

  const list = new Intl.ListFormat('en');
  const preferences = readStylePreferences();
  const results = variedOutfitOrder(rankOutfits(eligible, initialFeedback, preferences));
  const invalidOccasion = Boolean(occasion && !Object.hasOwn(occasionNames, occasion));
  document.getElementById('occasion-empty').hidden = !invalidOccasion &&
    (eligible.length > 0 || criteria.length > 0 || candidates.length > 0);
  document.getElementById('context-empty').hidden = invalidOccasion || !criteria.length || eligible.length > 0;
  for (const outfit of outfits) outfit.card.hidden = true;
  globalThis.fitcheckAnalytics?.configure({ occasion: invalidOccasion ? null : occasion, invalidOccasion, filters: criteria,
    eligibleCount: results.length, durationMs: Math.round(performance.now() - generationStarted) });

  function contextPhrase({ field, value }) {
    const option = outfitContextFields[field].options[value].toLowerCase();
    switch (field) {
      case 'weather': return `${option} weather`;
      case 'dress-code': return `a ${option} dress code`;
      case 'setting':
        if (value === 'both') return 'indoor and outdoor settings';
        return value === 'indoors' ? 'an indoor setting' : 'an outdoor setting';
      default: return value === 'seated' ? 'mostly seated plans' : 'plans with lots of walking';
    }
  }

  function renderPersonalization({ outfit: { card }, score, liked, matches }) {
    card.querySelector('.recommendation-label')?.remove();
    card.querySelector('.recommendation-explanation')?.remove();
    if (score > 0) {
      const label = document.createElement('p');
      label.className = 'recommendation-label';
      label.textContent = 'Recommended for you';
      const explanation = document.createElement('p');
      explanation.className = 'recommendation-explanation';
      const reasons = [];
      if (matches.styles.length) {
        const styles = matches.styles.map((style) => stylePreferenceOptions.styles[style].toLowerCase());
        reasons.push(`${list.format(styles)} styles`);
      }
      for (const color of matches.colors) {
        reasons.push(color === 'neutrals' ? 'neutral colors' : stylePreferenceOptions.colors[color].toLowerCase());
      }
      if (matches.priority) reasons.push(`${matches.priority} outfits`);
      explanation.textContent = reasons.length
        ? `Matches your preferences for ${list.format(reasons)}.`
        : liked ? 'You liked this outfit.' : 'Shares pieces with outfits you liked.';
      card.querySelector('h3').before(label, explanation);
    }
  }

  function addOutfitRationale(outfit) {
    const { card, items, occasions, context } = outfit;
    if (card.querySelector('.outfit-rationale')) return;
    const forOccasion = occasions.includes(occasion) ? occasion : occasions[0];
    const preferredCode = criteria.find(({ field }) => field === 'dress-code')?.value;
    const codes = context['dress-code'];
    const usualCode = { work: 'smart-casual', 'casual-weekend': 'casual', party: 'dressy' }[forOccasion];
    const dressCode = [preferredCode, usualCode, ...codes].find((code) => codes.includes(code));
    const codeLabel = outfitContextFields['dress-code'].options[dressCode]?.toLowerCase();
    const clothing = items.find(({ category }) => category === 'dresses') ??
      items.find(({ category }) => category === 'outerwear') ??
      items.find(({ category }) => category === 'tops');
    const shoes = items.find(({ category }) => category === 'shoes');
    const pieces = list.format([clothing, shoes].filter(Boolean).map(({ name }) => name));
    const reasons = {
      work: 'keep the outfit polished for a day at work',
      'dinner-out': 'give the outfit a put-together finish for a meal out',
      'date-night': 'give the outfit a coordinated finish for an evening together',
      'casual-weekend': 'make an easy combination for relaxed plans',
      party: 'give the outfit a coordinated finish for a celebration',
    };
    const rationale = document.createElement('p');
    rationale.className = 'outfit-rationale';
    const purpose = reasons[forOccasion] ?? 'make a coordinated combination';
    const dressNote = codeLabel && preferredCode !== dressCode ? ` with a ${codeLabel} dress code` : '';
    const label = forOccasion ? `Why this works for ${occasionNames[forOccasion]}` : 'Why this works';
    rationale.textContent = `${label}: ${pieces} ${purpose}${dressNote}.`;
    card.querySelector('.outfit-description').after(rationale);
  }

  function mount(id) {
    const outfit = resolve(id);
    if (!outfit) return null;
    if (outfit.card) {
      addOutfitRationale(outfit);
      return outfit.card;
    }
    outfit.card = createGeneratedOutfitCard(outfit);
    addOutfitRationale(outfit);
    outfit.card.hidden = true;
    registry.set(id, outfit);
    grid.append(outfit.card);
    grid.dispatchEvent(new CustomEvent('fitcheck:card-added', { detail: outfit }));
    return outfit.card;
  }

  function showMore() {
    const moveFocus = document.activeElement === more;
    const next = results.slice(displayed.size, displayed.size + 6);
    for (const result of next) {
      const { outfit } = result;
      displayed.add(outfit.id);
      const card = mount(outfit.id);
      if (typeof appendRecommendationChoice !== 'undefined') appendRecommendationChoice(card, outfit);
      card.hidden = false;
      if (criteria.length) {
        const explanation = document.createElement('p');
        explanation.className = 'context-explanation';
        const matches = criteria.length ? `Matches ${list.format(criteria.map(contextPhrase))}.` : '';
        const occasionNote = outfit.generated && occasion ? `Suitable for ${occasionNames[occasion]}.` : '';
        explanation.textContent = [occasionNote, matches].filter(Boolean).join(' ');
        if (explanation.textContent) card.querySelector('h3').after(explanation);
      }
      grid.append(card);
    }
    refreshPersonalization();
    refreshMore();
    trackRecommendations();
    if (next.length && moveFocus) {
      next[0].outfit.card.querySelector('h3').tabIndex = -1;
      next[0].outfit.card.querySelector('h3').focus();
    }
  }

  function refreshMore(showRecommendations = true) {
    more.hidden = !showRecommendations || displayed.size >= results.length;
  }

  function trackRecommendations() {
    globalThis.fitcheckAnalytics?.display([...displayed]);
  }

  more.addEventListener('click', () => {
    globalThis.fitcheckAnalytics?.showMore();
    showMore();
  });
  showMore();

  function refreshPersonalization() {
    // Recheck explanations for the current cards without changing order or context visibility.
    rankOutfits(eligible.filter(({ id }) => displayed.has(id)), readFeedback(), preferences)
      .forEach(renderPersonalization);
  }

  grid.addEventListener('click', (event) => {
    if (event.target.closest('[data-reaction]')) refreshPersonalization();
  });
  window.addEventListener('storage', ({ key }) => {
    if (key === null || key.startsWith(outfitFeedbackPrefix)) refreshPersonalization();
  });

  document.getElementById('reset-recommendations').addEventListener('click', () => {
    if (!window.confirm('Clear all saved outfit Likes and Dislikes in this browser?')) return;
    if (clearOutfitFeedback()) {
      window.location.reload();
    } else {
      document.getElementById('recommendation-status').textContent =
        'Could not clear all feedback. Check browser storage settings and try again.';
    }
  });

  // A restored history entry can still contain reactions from an earlier visit.
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) window.location.reload();
  });
  return { resolve, mount, displayed, refreshMore, trackRecommendations };
})();
