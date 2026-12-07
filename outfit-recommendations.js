const outfitBrowse = (() => {
  const generationStarted = performance.now();
  const grid = document.querySelector('.outfit-grid');
  const more = document.getElementById('show-more-outfits');
  const catalog = new Map(wardrobeCatalog.map((item) => [item.id, item]));
  const displayed = new Set();
  const outfits = getPredefinedOutfits(predefinedOutfits, wardrobeCatalog).map((outfit) => ({
    ...outfit, card: createOutfitCard(outfit, { feedbackIcons: true }),
  }));
  for (const { card } of outfits) grid.append(card);
  const registry = new Map(outfits.map((outfit) => [outfit.id, outfit]));
  const predefinedSignatures = new Set(outfits.map(({ itemIds }) => outfitSignature(itemIds)));
  const criteria = readOutfitContext(new URLSearchParams(window.location.search));
  const occasion = new URLSearchParams(window.location.search).get('occasion');
  const explanationContext = { occasion, criteria, contextFields: outfitContextFields, occasionNames };
  const initialFeedback = readFeedback();
  const likedIds = new Set(initialFeedback.filter(({ reaction }) => reaction === 'up').map(({ id }) => id));
  // The gender chosen on Home leaves out outfits with pieces from the other department.
  const gender = readGenderPreference();
  const generated = generateOutfits(wardrobeCatalog, occasion, criteria, matchOutfitContext, likedIds)
    .filter(({ itemIds, items }) => !predefinedSignatures.has(outfitSignature(itemIds)) && fitsGender(items, gender));
  const candidates = outfits.filter(({ occasions, items }) =>
    (!occasion || occasions.includes(occasion)) && fitsGender(items, gender));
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

  const preferences = readStylePreferences();
  const results = variedOutfitOrder(rankOutfits(eligible, initialFeedback, preferences));
  const invalidOccasion = Boolean(occasion && !Object.hasOwn(occasionNames, occasion));
  document.getElementById('occasion-empty').hidden = !invalidOccasion &&
    (eligible.length > 0 || criteria.length > 0 || candidates.length > 0);
  document.getElementById('context-empty').hidden = invalidOccasion || !criteria.length || eligible.length > 0;
  for (const outfit of outfits) outfit.card.hidden = true;
  globalThis.fitcheckAnalytics?.configure({ occasion: invalidOccasion ? null : occasion, invalidOccasion, filters: criteria,
    eligibleCount: results.length, durationMs: Math.round(performance.now() - generationStarted) });

  function addOutfitRationale(outfit) {
    renderOutfitRationale(outfit.card, explainOutfitRationale(outfit, explanationContext));
  }

  function mount(id) {
    const outfit = resolve(id);
    if (!outfit) return null;
    if (outfit.card) {
      addOutfitRationale(outfit);
      return outfit.card;
    }
    outfit.card = createOutfitCard(outfit);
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
      renderOutfitContext(card, explainOutfitContext(outfit, explanationContext));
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
      .forEach((result) => renderOutfitPersonalization(result.outfit.card,
        explainPersonalization(result, stylePreferenceOptions)));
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
