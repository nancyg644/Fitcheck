// Build model records from data and wardrobe items; this module never reads the DOM or storage.
function getPredefinedOutfits(data, wardrobe) {
  const catalog = new Map(wardrobe.map((item) => [item.id, item]));
  return data.map((outfit) => {
    const items = outfit.itemIds.map((id) => catalog.get(id));
    return {
      ...outfit,
      itemIds: [...outfit.itemIds],
      occasions: [...outfit.occasions],
      styles: [...outfit.styles],
      colors: [...outfit.colors],
      context: Object.fromEntries(Object.entries(outfit.context).map(([field, values]) => [field, [...values]])),
      items,
      base: items.filter(({ category }) => ['tops', 'bottoms', 'dresses'].includes(category))
        .map(({ id }) => id).join('+'),
      quality: 3,
    };
  });
}

if (typeof module !== 'undefined') module.exports = { getPredefinedOutfits };
