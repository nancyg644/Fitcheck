const { predefinedOutfits } = require('../../outfit-data.js');
const { wardrobeCatalog } = require('../../wardrobe-catalog.js');
const { getPredefinedOutfits } = require('../../outfit-model.js');

module.exports = getPredefinedOutfits(predefinedOutfits, wardrobeCatalog);
