const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { readOutfitFeedback, clearOutfitFeedback } = require('../outfit-feedback.js');
const { rankOutfits } = require('../outfit-ranking.js');
const catalog = require('./helpers/predefined-outfits.cjs');

const root = path.join(__dirname, '..');
const script = fs.readFileSync(path.join(root, 'outfit-feedback.js'), 'utf8');
const cards = fs.readFileSync(path.join(root, 'outfit-cards.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'outfits.html'), 'utf8');
const key = (id) => `fitcheck:outfit-feedback:${id}`;

// Minimal DOM nodes let the production card renderer and feedback binding run together.
function element(tag) {
  return {
    tag, dataset: {}, attributes: {}, children: [],
    append(...children) { this.children.push(...children); },
    setAttribute(name, value) { this.attributes[name] = value; },
    getAttribute(name) { return this.attributes[name] ?? null; },
    addEventListener(event, handler) { assert.equal(event, 'click'); this.click = handler; },
    querySelectorAll(selector) {
      assert.equal(selector, '[data-reaction]');
      return this.children.filter((child) => child.dataset.reaction);
    },
  };
}

function loadPage(saved = new Map(), storageBlocked = false) {
  const localStorage = {
    getItem(id) { if (storageBlocked) throw Error('Blocked'); return saved.get(id) ?? null; },
    setItem(id, value) { if (storageBlocked) throw Error('Blocked'); saved.set(id, value); },
    removeItem(id) { if (storageBlocked) throw Error('Blocked'); saved.delete(id); },
  };
  const rendered = vm.runInNewContext(script + '\n' + cards +
    '\ncatalog.map((outfit) => createOutfitCard(outfit, { feedbackIcons: true }));', {
    document: { createElement: element, querySelectorAll: () => [] }, localStorage, catalog,
  });
  return Array.from(rendered, (card) => {
    const group = card.children.find((child) => child.className === 'outfit-feedback');
    group.buttons = group.querySelectorAll('[data-reaction]');
    return group;
  });
}

function states(group) { return group.buttons.map((button) => button.getAttribute('aria-pressed')); }

test('integration: Like, switch to Dislike, and restore saved selection on page initialization', () => {
  const saved = new Map();
  const group = loadPage(saved)[0];
  group.buttons[0].click();
  assert.deepEqual(states(group), ['true', 'false']);
  assert.equal(saved.get(key('everyday-casual')), 'up');
  group.buttons[1].click();
  assert.deepEqual(states(group), ['false', 'true']);
  assert.equal(saved.get(key('everyday-casual')), 'down');
  assert.deepEqual(states(loadPage(saved)[0]), ['false', 'true']);
});

test('every existing outfit has two labeled, initially unselected buttons', () => {
  const groups = loadPage();
  assert.equal(groups.length, catalog.length);
  assert.equal(new Set(groups.map((group) => group.dataset.outfitId)).size, groups.length);
  assert.match(html, /<script src="outfit-feedback.js"><\/script>/);
  assert.match(html, /<script src="outfit-cards.js"><\/script>/);
  groups.forEach((group) => {
    assert.deepEqual(group.buttons.map((button) => button.dataset.reaction), ['up', 'down']);
    assert.deepEqual(states(group), ['false', 'false']);
    group.buttons.forEach((button) => {
      assert.equal(button.type, 'button');
      assert.match(button.getAttribute('aria-label'), /^Thumbs (up|down) for .+$/);
      assert.equal(button.getAttribute('aria-pressed'), 'false');
      assert.equal(button.children[0].getAttribute('aria-hidden'), 'true');
      assert.equal(button.children[0].textContent, button.dataset.reaction === 'up' ? '👍' : '👎');
    });
  });
});

for (const [index, reaction] of ['up', 'down'].entries()) {
  test(`${reaction}: select, restore after refresh, and click again to remove`, () => {
    const saved = new Map();
    let group = loadPage(saved)[0];
    group.buttons[index].click();
    assert.equal(saved.get(key('everyday-casual')), reaction);
    assert.equal(group.buttons[index].getAttribute('aria-pressed'), 'true');
    group = loadPage(saved)[0];
    assert.equal(group.buttons[index].getAttribute('aria-pressed'), 'true');
    group.buttons[index].click();
    assert.deepEqual(states(group), ['false', 'false']);
    assert.equal(saved.has(key('everyday-casual')), false);
    assert.deepEqual(states(loadPage(saved)[0]), ['false', 'false']);
  });
}

test('switching reactions replaces the previous selection in both directions', () => {
  const saved = new Map();
  const group = loadPage(saved)[0];
  group.buttons[0].click();
  group.buttons[1].click();
  assert.deepEqual(states(group), ['false', 'true']);
  assert.equal(saved.get(key('everyday-casual')), 'down');
  group.buttons[0].click();
  assert.deepEqual(states(group), ['true', 'false']);
  assert.equal(saved.get(key('everyday-casual')), 'up');
});

test('outfits keep independent feedback through changes and refreshes', () => {
  const saved = new Map();
  const groups = loadPage(saved);
  groups[0].buttons[0].click();
  groups[1].buttons[1].click();
  groups[2].buttons[0].click();
  groups[0].buttons[0].click();
  const restored = loadPage(saved);
  assert.deepEqual(restored.slice(0, 3).map(states), [['false', 'false'], ['false', 'true'], ['true', 'false']]);
  restored.slice(3).forEach((group) => assert.deepEqual(states(group), ['false', 'false']));
});

test('unexpected saved values are ignored', () => {
  assert.deepEqual(states(loadPage(new Map([[key('everyday-casual'), 'invalid']]))[0]), ['false', 'false']);
});

test('buttons still select, switch, and clear when storage is unavailable', () => {
  const group = loadPage(new Map(), true)[0];
  group.buttons[0].click();
  assert.deepEqual(states(group), ['true', 'false']);
  group.buttons[1].click();
  assert.deepEqual(states(group), ['false', 'true']);
  group.buttons[1].click();
  assert.deepEqual(states(group), ['false', 'false']);
});

test('integration: saved reactions rank eligible outfits and reset clears only feedback', () => {
  const saved = new Map([['fitcheck:unrelated', 'keep'], [key('retired'), 'invalid']]);
  const storage = {
    get length() { return saved.size; },
    key(index) { return [...saved.keys()][index] ?? null; },
    getItem(id) { return saved.get(id) ?? null; },
    removeItem(id) { saved.delete(id); },
  };
  const candidates = catalog.filter(({ occasions }) => occasions.includes('work'));
  const ranked = () => rankOutfits(candidates, catalog.map((outfit) => ({
    ...outfit, reaction: readOutfitFeedback(outfit.id, storage),
  }))).map(({ outfit, score }) => [outfit.id, score]);

  const everyday = loadPage(saved)[0];
  everyday.buttons[0].click();
  assert.deepEqual(ranked(), [['smart-casual', 1], ['office-polish', 0], ['boardroom-blue', 0]]);
  everyday.buttons[1].click();
  assert.deepEqual(ranked(), [['office-polish', 0], ['boardroom-blue', 0], ['smart-casual', -1]]);
  assert.equal(clearOutfitFeedback(storage), true);
  assert.deepEqual([...saved], [['fitcheck:unrelated', 'keep']]);
  assert.deepEqual(ranked(), [['smart-casual', 0], ['office-polish', 0], ['boardroom-blue', 0]]);
});

test('unavailable storage returns neutral feedback and reports failed reset', () => {
  const blocked = {
    getItem() { throw new Error('Blocked'); },
    get length() { throw new Error('Blocked'); },
  };
  assert.equal(readOutfitFeedback('everyday-casual', blocked), null);
  assert.equal(clearOutfitFeedback(blocked), false);
});
