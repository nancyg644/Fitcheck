const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

async function openFitCheck(t, options) {
  // Serve the production files at a real HTTP origin for browser localStorage.
  const root = path.resolve(__dirname, '..');
  const server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    const file = path.resolve(root, `.${decodeURIComponent(pathname)}`);
    if (!file.startsWith(root + path.sep)) {
      res.writeHead(403).end();
      return;
    }
    try {
      const body = await fs.readFile(file);
      const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.jpg': 'image/jpeg' };
      res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  let browser;
  t.after(async () => {
    try {
      await browser?.close();
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' });
  const context = await browser.newContext(options);
  const page = await context.newPage();
  // External fonts are irrelevant to feedback; keep the test independent of Google.
  await context.route('https://fonts.googleapis.com/**', (route) => route.abort());
  await context.route('https://fonts.gstatic.com/**', (route) => route.abort());
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return { page, errors, base: `http://127.0.0.1:${server.address().port}` };
}

// The legacy-only fixture preserves exact assertions for the original seven outfits, so it
// hides generated outfits and the menswear cards. Both are exercised without this fixture below.
async function openLegacyFitCheck(t, options) {
  const fitCheck = await openFitCheck(t, options);
  await fitCheck.page.route('**/outfit-generator.js', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()) + '\ngenerateOutfits = () => [];' });
  });
  await fitCheck.page.route((url) => url.pathname === '/outfits.html', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/<!-- Menswear outfits -->[\s\S]*<!-- End menswear outfits -->/, '');
    await route.fulfill({ response, body });
  });
  return fitCheck;
}

async function logWear(page, outfit, date) {
  await page.getByRole('button', { name: `Log wear for ${outfit}`, exact: true }).click();
  if (date) await page.getByLabel('Date worn').fill(date);
  await page.getByRole('button', { name: 'Save wear', exact: true }).click();
}

test('system: real Like/Dislike buttons remain mutually exclusive and survive refresh', async (t) => {
  const { page, errors, base } = await openLegacyFitCheck(t);
  await page.goto(`${base}/outfits.html?occasion=casual-weekend`);
  const group = page.getByRole('group', { name: 'Feedback for Everyday Casual', exact: true });
  const like = group.getByRole('button', { name: 'Thumbs up for Everyday Casual', exact: true });
  const dislike = group.getByRole('button', { name: 'Thumbs down for Everyday Casual', exact: true });
  async function checkSelection(up, down) {
    assert.equal(await like.getAttribute('aria-pressed'), up);
    assert.equal(await dislike.getAttribute('aria-pressed'), down);
    // The pressed state must also produce a visible distinction through real CSS.
    const colors = await Promise.all([like, dislike].map((button) =>
      button.evaluate((element) => getComputedStyle(element).backgroundColor)));
    assert.notEqual(colors[0], colors[1]);
  }
  await like.click();
  await checkSelection('true', 'false');
  await dislike.click();
  await checkSelection('false', 'true');
  await page.reload();
  await checkSelection('false', 'true');
  assert.deepEqual(errors, []);
});

test('system: all five Home cards navigate to the matching outfits on mobile', async (t) => {
  const { page, errors, base } = await openLegacyFitCheck(t, { viewport: { width: 320, height: 700 } });
  const occasions = [
    ['Work', 'work', ['Smart Casual', 'Office Polish']],
    ['Dinner Out', 'dinner-out', ['Smart Casual', 'Satin After Dark']],
    ['Date Night', 'date-night', ['Satin After Dark', 'Burgundy Evening']],
    ['Casual Weekend', 'casual-weekend', ['Everyday Casual', 'Weekend Outing']],
    ['Party', 'party', ['Burgundy Evening', 'Silver Spotlight']],
  ];

  for (const [name, slug, titles] of occasions) {
    await page.goto(`${base}/index.html`);
    await page.locator('.occasion-grid').getByRole('link', { name: new RegExp(`^${name}`) }).click();
    await page.waitForURL(`${base}/outfits.html?occasion=${slug}`, { waitUntil: 'load' });
    assert.equal(await page.getByRole('heading', { level: 1 }).innerText(), `${name} outfit ideas`);
    assert.equal(await page.getByRole('link', { name, exact: true }).getAttribute('aria-current'), 'page');
    assert.deepEqual(await page.locator('.outfit-card:visible h3').allTextContents(), titles);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  }

  const partyLike = page.getByRole('button', { name: 'Thumbs up for Burgundy Evening' });
  await partyLike.click();
  await page.getByRole('link', { name: 'Date Night', exact: true }).click();
  await page.waitForURL(`${base}/outfits.html?occasion=date-night`, { waitUntil: 'load' });
  assert.deepEqual(await page.locator('.outfit-card:visible h3').allTextContents(), ['Burgundy Evening', 'Satin After Dark']);
  assert.equal(await partyLike.getAttribute('aria-pressed'), 'true');
  await page.getByRole('link', { name: 'Any occasion', exact: true }).click();
  await page.waitForURL(`${base}/outfits.html`, { waitUntil: 'load' });
  assert.equal(await page.locator('.outfit-card:visible').count(), 6);
  await page.getByRole('button', { name: 'Show more outfits' }).click();
  assert.equal(await page.locator('.outfit-card:visible').count(), 7);
  assert.equal(await partyLike.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(errors, []);
});

test('system: feedback personalizes eligible outfits on refresh and can be reset', async (t) => {
  const { page, errors, base } = await openLegacyFitCheck(t);
  const titles = () => page.locator('.outfit-card:visible h3').allTextContents();
  const recommended = () => page.locator('.outfit-card:visible').filter({
    has: page.getByText('Recommended for you', { exact: true }),
  }).locator('h3').allTextContents();
  const weekend = `${base}/outfits.html?occasion=casual-weekend`;
  await page.goto(weekend);
  await page.evaluate(() => localStorage.setItem('fitcheck:unrelated', 'keep'));
  assert.deepEqual(await recommended(), []);
  const dislike = page.getByRole('button', { name: 'Thumbs down for Everyday Casual' });
  const like = page.getByRole('button', { name: 'Thumbs up for Everyday Casual' });

  await dislike.click();
  assert.deepEqual(await titles(), ['Everyday Casual', 'Weekend Outing']);
  await page.reload();
  assert.deepEqual(await titles(), ['Weekend Outing', 'Everyday Casual']);
  assert.equal(await dislike.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await recommended(), []);

  await like.click();
  assert.deepEqual(await titles(), ['Weekend Outing', 'Everyday Casual']);
  await page.reload();
  assert.deepEqual(await titles(), ['Everyday Casual', 'Weekend Outing']);
  assert.deepEqual(await recommended(), ['Everyday Casual', 'Weekend Outing']);
  assert.equal(await like.getAttribute('aria-pressed'), 'true');

  await Promise.all([
    page.waitForURL(`${base}/outfits.html?occasion=work`, { waitUntil: 'load' }),
    page.getByRole('link', { name: 'Work', exact: true }).click(),
  ]);
  assert.deepEqual(await titles(), ['Smart Casual', 'Office Polish']);
  assert.deepEqual(await recommended(), ['Smart Casual']);
  const reset = page.getByRole('button', { name: 'Reset recommendation preferences' });
  page.once('dialog', (dialog) => dialog.dismiss());
  await reset.click();
  assert.deepEqual(await recommended(), ['Smart Casual']);

  page.once('dialog', (dialog) => dialog.accept());
  await Promise.all([page.waitForEvent('load'), reset.click()]);
  assert.equal(page.url(), `${base}/outfits.html?occasion=work`);
  assert.deepEqual(await recommended(), []);
  assert.equal(await page.evaluate(() => localStorage.getItem('fitcheck:unrelated')), 'keep');
  await page.goto(weekend);
  assert.equal(await like.getAttribute('aria-pressed'), 'false');
  assert.equal(await dislike.getAttribute('aria-pressed'), 'false');
  assert.deepEqual(await titles(), ['Everyday Casual', 'Weekend Outing']);
  assert.deepEqual(errors, []);
});

test('system: unknown and empty occasions offer a path back to outfits', async (t) => {
  const { page, errors, base } = await openLegacyFitCheck(t);
  await page.goto(`${base}/outfits.html?occasion=unknown`);
  assert.equal(await page.getByRole('heading', { level: 1 }).innerText(), 'Occasion unavailable');
  assert.equal(await page.locator('.outfit-card:visible').count(), 0);
  assert.equal(await page.getByText('No outfits match this occasion.', { exact: false }).isVisible(), true);

  // Keep Party selectable but simulate a catalog with no Party recommendations.
  await page.route('**/outfits.html?occasion=party', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/data-occasions="([^"]*)"/g, (_, tags) =>
      `data-occasions="${tags.split(' ').filter((tag) => tag !== 'party').join(' ')}"`);
    await route.fulfill({ response, body });
  });
  await page.getByRole('link', { name: 'Party', exact: true }).click();
  await page.waitForURL(`${base}/outfits.html?occasion=party`, { waitUntil: 'load' });
  assert.equal(await page.getByRole('heading', { level: 1 }).innerText(), 'Party outfit ideas');
  assert.equal(await page.locator('.outfit-card:visible').count(), 0);
  assert.equal(await page.getByText('No outfits match this occasion.', { exact: false }).isVisible(), true);
  await page.getByRole('link', { name: 'Any occasion', exact: true }).click();
  await page.waitForURL(`${base}/outfits.html`, { waitUntil: 'load' });
  assert.equal(await page.locator('.outfit-card:visible').count(), 6);
  await page.getByRole('button', { name: 'Show more outfits' }).click();
  assert.equal(await page.locator('.outfit-card:visible').count(), 7);
  assert.deepEqual(errors, []);
});

test('system: bookmarks persist across occasions and restore the personalized view', async (t) => {
  const { page, errors, base } = await openLegacyFitCheck(t, { viewport: { width: 320, height: 700 } });
  const titles = () => page.locator('.outfit-card:visible h3').allTextContents();
  const savedView = (count) => page.getByRole('link', { name: `Saved (${count})`, exact: true });
  const save = (name) => page.getByRole('button', { name: `Save ${name}`, exact: true });
  const casual = `${base}/outfits.html?occasion=casual-weekend`;
  const work = `${base}/outfits.html?occasion=work`;
  await page.goto(casual);
  await savedView(0).click();
  await page.getByText('Your favorite looks, all in one place. Save outfits you love to revisit them later.', { exact: true }).waitFor();
  assert.deepEqual(await titles(), []);
  await page.getByRole('button', { name: 'Explore outfits' }).click();
  await page.getByRole('heading', { name: 'Casual Weekend outfit ideas' }).waitFor();
  await save('Everyday Casual').click();
  assert.equal(await save('Everyday Casual').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.getByRole('button', { name: 'Thumbs up for Everyday Casual' }).getAttribute('aria-pressed'), 'false');
  assert.equal(await savedView(1).isVisible(), true);

  await page.goto(work);
  await save('Office Polish').click();
  const dislike = page.getByRole('button', { name: 'Thumbs down for Smart Casual' });
  await dislike.click();
  await page.reload();
  assert.deepEqual(await titles(), ['Office Polish', 'Smart Casual']);

  await savedView(2).click();
  await page.getByRole('heading', { name: 'Saved outfits', exact: true }).waitFor();
  assert.equal(await page.getByRole('navigation', { name: 'Filter outfits by occasion' }).isVisible(), false);
  assert.deepEqual((await titles()).sort(), ['Everyday Casual', 'Office Polish']);
  await page.reload();
  assert.deepEqual((await titles()).sort(), ['Everyday Casual', 'Office Polish']);
  assert.equal(await save('Everyday Casual').getAttribute('aria-pressed'), 'true');
  await save('Everyday Casual').click();
  assert.deepEqual(await titles(), ['Office Polish']);
  assert.equal(await savedView(1).isVisible(), true);
  await page.getByRole('link', { name: 'All Outfits', exact: true }).click();
  await page.getByRole('heading', { name: 'Work outfit ideas' }).waitFor();
  assert.deepEqual(await titles(), ['Office Polish', 'Smart Casual']);
  assert.equal(await dislike.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.getByRole('link', { name: 'Work', exact: true }).getAttribute('aria-current'), 'page');

  await savedView(1).click();
  await page.getByRole('heading', { name: 'Saved outfits', exact: true }).waitFor();
  await save('Office Polish').click();
  const explore = page.getByRole('button', { name: 'Explore outfits' });
  assert.equal(await explore.isVisible(), true);
  assert.equal(await explore.evaluate((button) => button === document.activeElement), true);
  await page.goto(`${work}#saved`);
  assert.equal(await savedView(0).isVisible(), true);
  assert.deepEqual(await titles(), []);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  assert.deepEqual(errors, []);
});

test('system: blocked storage keeps bookmarks usable for the current visit', async (t) => {
  const { page, errors, base } = await openLegacyFitCheck(t);
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() { throw new DOMException('Blocked', 'SecurityError'); },
    });
  });
  await page.goto(`${base}/outfits.html`);
  await page.getByRole('button', { name: 'Save Everyday Casual' }).click();
  assert.match(await page.locator('#saved-outfits-status').innerText(), /Browser storage is unavailable/);
  await page.getByRole('link', { name: 'Saved (1)' }).click();
  await page.getByRole('heading', { name: 'Saved outfits', exact: true }).waitFor();
  assert.deepEqual(await page.locator('.outfit-card:visible h3').allTextContents(), ['Everyday Casual']);
  await page.reload();
  assert.equal(await page.getByRole('button', { name: 'Explore outfits' }).isVisible(), true);
  assert.deepEqual(errors, []);
});

test('system: wear logging follows local dates and preserves bookmarks and recommendations', async (t) => {
  const { page, errors, base } = await openLegacyFitCheck(t, {
    locale: 'en-US', timezoneId: 'America/New_York', viewport: { width: 320, height: 700 },
  });
  const casual = `${base}/outfits.html?occasion=casual-weekend`;
  const work = `${base}/outfits.html?occasion=work`;
  const history = page.getByRole('link', { name: 'Wear History', exact: true });
  const all = page.getByRole('link', { name: 'All Outfits', exact: true });
  const rows = page.locator('#wear-history-list li');
  const summary = page.locator('.outfit-card').filter({
    has: page.getByRole('heading', { name: 'Everyday Casual', exact: true, level: 3 }),
  }).locator('.wear-summary');
  const log = page.getByRole('button', { name: 'Log wear for Everyday Casual', exact: true });

  // UTC is already November 23, but it is still November 22 in New York.
  await page.clock.setFixedTime(new Date('2026-11-23T04:30:00Z'));
  await page.goto(casual);
  await history.click();
  await page.getByText('No outfits worn yet. Log an outfit to start your wear history.').waitFor();
  await page.getByRole('button', { name: 'Explore outfits' }).click();
  await page.getByRole('heading', { name: 'Casual Weekend outfit ideas' }).waitFor();
  await page.getByRole('button', { name: 'Save Everyday Casual' }).click();
  await page.getByRole('button', { name: 'Thumbs down for Everyday Casual' }).click();
  await log.press('Enter');
  const date = page.getByLabel('Date worn');
  assert.equal(await date.evaluate((input) => document.activeElement === input), true);
  await page.keyboard.press('Escape');
  assert.equal(await page.getByRole('dialog').isVisible(), false);
  assert.equal(await log.evaluate((button) => document.activeElement === button), true);
  await log.press('Enter');
  assert.equal(await date.inputValue(), '2026-11-22');
  assert.equal(await date.getAttribute('max'), '2026-11-22');
  await date.fill('2026-11-23');
  await page.getByRole('button', { name: 'Save wear' }).click();
  assert.match(await page.locator('#wear-date-error').innerText(), /today or earlier/);
  await date.fill('');
  await page.getByRole('button', { name: 'Save wear' }).click();
  assert.match(await page.locator('#wear-date-error').innerText(), /valid date/);
  await date.fill('2026-11-22');
  await page.getByRole('button', { name: 'Save wear' }).evaluate((button) => { button.click(); button.click(); });
  assert.equal(await summary.innerText(), 'Worn 1 time · Last worn Nov 22, 2026');
  await page.reload();
  assert.equal(await log.isVisible(), true);
  assert.deepEqual(await page.locator('.outfit-grid .outfit-card:visible h3').allTextContents(),
    ['Weekend Outing', 'Everyday Casual']);

  await page.clock.setFixedTime(new Date('2026-11-23T05:30:00Z'));
  await page.reload();
  await logWear(page, 'Everyday Casual');
  assert.equal(await summary.innerText(), 'Worn 2 times · Last worn Nov 23, 2026');
  await page.goto(work);
  await logWear(page, 'Office Polish');
  await history.click();
  await page.getByRole('heading', { name: 'Wear History', exact: true }).waitFor();
  assert.deepEqual((await rows.locator('h2').allTextContents()).sort(), ['Everyday Casual', 'Everyday Casual', 'Office Polish']);
  assert.deepEqual(await rows.locator('time').evaluateAll((dates) => dates.map((date) => date.dateTime)),
    ['2026-11-23', '2026-11-23', '2026-11-22']);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  await page.reload();
  assert.equal(await rows.count(), 3);
  await all.click();
  await page.getByRole('heading', { name: 'Work outfit ideas' }).waitFor();
  assert.equal(await page.getByRole('link', { name: 'Work', exact: true }).getAttribute('aria-current'), 'page');

  await page.getByRole('link', { name: 'Saved (1)', exact: true }).click();
  await page.getByRole('heading', { name: 'Saved outfits', exact: true }).waitFor();
  await page.getByRole('button', { name: 'View wears for Everyday Casual' }).click();
  await page.getByRole('heading', { name: 'Wear History', exact: true }).waitFor();
  assert.equal(await rows.count(), 2);
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Delete wear for Everyday Casual on Nov 23, 2026' }).click();
  await page.getByRole('link', { name: 'Saved (1)', exact: true }).click();
  await page.getByRole('heading', { name: 'Saved outfits', exact: true }).waitFor();
  assert.equal(await log.isVisible(), true);
  assert.equal(await summary.innerText(), 'Worn 1 time · Last worn Nov 22, 2026');
  assert.equal(await page.getByRole('button', { name: 'Save Everyday Casual' }).getAttribute('aria-pressed'), 'true');
  assert.equal(await page.getByRole('button', { name: 'Thumbs down for Everyday Casual' }).getAttribute('aria-pressed'), 'true');
  await history.click();
  await page.getByRole('heading', { name: 'Wear History', exact: true }).waitFor();
  await page.reload();
  assert.deepEqual(await rows.locator('time').evaluateAll((dates) => dates.map((date) => date.dateTime)),
    ['2026-11-23', '2026-11-22']);
  assert.deepEqual(errors, []);
});

test('system: blocked storage supports wear logging and deletion for the visit', async (t) => {
  const { page, errors, base } = await openLegacyFitCheck(t);
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() { throw new DOMException('Blocked', 'SecurityError'); },
    });
  });
  await page.goto(`${base}/outfits.html`);
  await logWear(page, 'Everyday Casual');
  assert.match(await page.locator('#wear-history-status').innerText(), /Browser storage is unavailable/);
  await page.getByRole('link', { name: 'Wear History', exact: true }).click();
  await page.getByRole('heading', { name: 'Wear History', exact: true }).waitFor();
  assert.deepEqual(await page.locator('#wear-history-list h2').allTextContents(), ['Everyday Casual']);
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: /Delete wear for Everyday Casual/ }).click();
  await page.getByText('No outfits worn yet. Log an outfit to start your wear history.').waitFor();
  assert.deepEqual(errors, []);
});

test('system: past and same-day wear entries stay independent through edits and refresh', async (t) => {
  const { page, errors, base } = await openLegacyFitCheck(t, { locale: 'en-US', timezoneId: 'America/New_York' });
  await page.clock.setFixedTime(new Date('2026-11-23T15:00:00Z'));
  await page.goto(`${base}/outfits.html?occasion=casual-weekend`);
  await page.evaluate(() => {
    localStorage.setItem('fitcheck:wear-history', JSON.stringify([
      { outfitId: 'everyday-casual', date: '2026-11-10' },
    ]));
    localStorage.setItem('fitcheck:wear-history:2026-11-15:everyday-casual', '100');
  });
  await page.reload();
  await logWear(page, 'Everyday Casual', '2026-11-15');
  await logWear(page, 'Everyday Casual', '2026-11-23');
  assert.equal(await page.getByText('Worn 4 times · Last worn Nov 23, 2026', { exact: true }).isVisible(), true);
  await page.getByRole('button', { name: 'View wears for Everyday Casual', exact: true }).click();
  await page.getByRole('heading', { name: 'Wear History', exact: true }).waitFor();
  assert.equal(await page.getByLabel('Outfit', { exact: true }).inputValue(), 'everyday-casual');
  const rows = page.locator('#wear-history-list li');
  const dates = () => rows.locator('time').evaluateAll((nodes) => nodes.map((node) => node.dateTime));
  assert.deepEqual(await dates(), ['2026-11-23', '2026-11-15', '2026-11-15', '2026-11-10']);
  const ids = await rows.evaluateAll((nodes) => nodes.map((node) => node.dataset.wearId));
  assert.equal(new Set(ids).size, 4);
  await page.getByRole('button', { name: 'Edit date for Everyday Casual on Nov 10, 2026', exact: true }).click();
  await page.getByLabel('Date worn').fill('2026-11-18');
  await page.getByRole('button', { name: 'Save wear' }).click();
  assert.deepEqual(await dates(), ['2026-11-23', '2026-11-18', '2026-11-15', '2026-11-15']);
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Delete wear for Everyday Casual on Nov 15, 2026', exact: true }).first().click();
  await page.reload();
  assert.deepEqual(await dates(), ['2026-11-23', '2026-11-18', '2026-11-15']);
  assert.deepEqual(errors, []);
});

test('system: profile links, multiple choices, ranking explanations, and isolated reset', async (t) => {
  const { page, base, errors } = await openLegacyFitCheck(t, { viewport: { width: 320, height: 700 } });
  const profile = `${base}/profile.html`;
  const work = `${base}/outfits.html?occasion=work`;
  const profileLink = page.getByRole('link', { name: 'Style profile', exact: true });
  const titles = () => page.locator('.outfit-grid .outfit-card:visible h3').allTextContents();
  for (const file of ['index.html', 'outfits.html', 'wardrobe.html', 'cost-per-wear.html']) {
    await page.goto(`${base}/${file}`);
    await profileLink.click();
    await page.waitForURL(profile, { waitUntil: 'load' });
    assert.equal(await page.getByRole('heading', { name: 'Your style profile' }).isVisible(), true);
  }
  assert.equal(await profileLink.getAttribute('aria-current'), 'page');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  assert.equal(await page.getByRole('checkbox').count(), 11);
  assert.equal(await page.getByRole('radio').count(), 3);
  const preferences = ['Minimalist', 'Bold', 'Neutrals', 'Pastels'];
  for (const name of preferences) await page.getByRole('checkbox', { name, exact: true }).check();
  await page.getByRole('radio', { name: 'Comfort first', exact: true }).check();
  await page.getByRole('radio', { name: 'Balanced', exact: true }).check();
  assert.equal(await page.getByRole('radio', { name: 'Comfort first', exact: true }).isChecked(), false);
  await page.getByRole('button', { name: 'Save My Preferences', exact: true }).click();
  assert.equal(await page.getByRole('status').innerText(), 'Style preferences saved.');
  await page.reload();
  for (const name of preferences) assert.equal(await page.getByRole('checkbox', { name, exact: true }).isChecked(), true);
  assert.equal(await page.getByRole('radio', { name: 'Balanced', exact: true }).isChecked(), true);

  await page.goto(work);
  assert.deepEqual(await titles(), ['Office Polish', 'Smart Casual']);
  assert.equal(await page.getByText('Matches your preferences for minimalist styles, neutral colors, and balanced outfits.', { exact: true }).isVisible(), true);
  assert.equal(await page.getByText('Matches your preferences for pastels and balanced outfits.', { exact: true }).isVisible(), true);
  await page.getByRole('button', { name: 'Thumbs up for Smart Casual', exact: true }).click();
  await page.getByRole('button', { name: 'Save Office Polish', exact: true }).click();
  await logWear(page, 'Office Polish');
  await page.reload();
  assert.deepEqual(await titles(), ['Smart Casual', 'Office Polish']);

  await profileLink.click();
  await page.waitForURL(profile, { waitUntil: 'load' });
  await page.getByRole('button', { name: 'Reset Preferences', exact: true }).click();
  assert.equal(await page.getByRole('status').innerText(), 'Style preferences reset.');
  await page.reload();
  assert.equal(await page.locator('#style-profile input:checked').count(), 0);
  await page.goto(work);
  assert.deepEqual(await titles(), ['Smart Casual', 'Office Polish']);
  assert.equal(await page.getByText('You liked this outfit.', { exact: true }).isVisible(), true);
  assert.equal(await page.getByText(/Matches your preferences/).count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Thumbs up for Smart Casual', exact: true }).getAttribute('aria-pressed'), 'true');
  assert.equal(await page.getByRole('link', { name: 'Saved (1)', exact: true }).isVisible(), true);
  await page.getByRole('link', { name: 'Wear History', exact: true }).click();
  await page.getByRole('heading', { name: 'Wear History', exact: true }).waitFor();
  assert.deepEqual(await page.locator('#wear-history-list h2').allTextContents(), ['Office Polish']);
  assert.deepEqual(errors, []);
});

test('system: a blocked style profile leaves outfit recommendations available', async (t) => {
  const { page, base, errors } = await openLegacyFitCheck(t);
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() { throw new DOMException('Blocked', 'SecurityError'); },
    });
  });
  await page.goto(`${base}/profile.html`);
  await page.getByRole('checkbox', { name: 'Classic', exact: true }).check();
  await page.getByRole('button', { name: 'Save My Preferences', exact: true }).click();
  assert.match(await page.getByRole('status').innerText(), /could not be saved/);
  await page.goto(`${base}/outfits.html?occasion=work`);
  assert.deepEqual(await page.locator('.outfit-grid .outfit-card:visible h3').allTextContents(), ['Smart Casual', 'Office Polish']);
  assert.equal(await page.getByText('Recommended for you', { exact: true }).count(), 0);
  assert.deepEqual(errors, []);
});

test('system: strict contextual filters exclude partial matches and preserve the other views', async (t) => {
  const { page, base, errors } = await openLegacyFitCheck(t, { viewport: { width: 320, height: 700 } });
  const weekend = `${base}/outfits.html?occasion=casual-weekend`;
  const refine = page.locator('#refine-outfit');
  const titles = () => page.locator('.outfit-grid .outfit-card:visible h3').allTextContents();
  const noResults = page.getByText('No outfits match all your selected filters. Try adjusting your preferences to see more options.', { exact: true });
  const apply = async (url) => {
    await page.getByRole('button', { name: 'Apply context' }).click();
    await page.waitForURL(url, { waitUntil: 'load' });
  };
  await page.goto(weekend);
  const profile = JSON.stringify({ styles: ['classic'], colors: ['neutrals'], priority: 'comfort-first' });
  await page.evaluate((profile) => localStorage.setItem('fitcheck:style-preferences', profile), profile);
  await page.getByRole('button', { name: 'Thumbs up for Everyday Casual' }).click();
  await page.getByRole('button', { name: 'Save Everyday Casual' }).click();
  await logWear(page, 'Everyday Casual');
  await page.reload();
  assert.deepEqual(await titles(), ['Everyday Casual', 'Weekend Outing']);
  assert.equal(await refine.getAttribute('open'), null);
  await page.getByText('Refine your outfit', { exact: true }).click();
  await page.getByLabel('Weather').selectOption('hot');
  await apply(`${weekend}&weather=hot`);
  assert.deepEqual(await titles(), ['Weekend Outing']);
  assert.equal(await page.getByText('Matches hot weather.', { exact: true }).isVisible(), true);
  assert.equal(await noResults.isVisible(), false);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);

  await page.getByLabel('Dress code').selectOption('dressy');
  await page.getByLabel('Setting').selectOption('both');
  await page.getByLabel('Activity level').selectOption('walking');
  await apply(`${weekend}&weather=hot&dress-code=dressy&setting=both&activity=walking`);
  assert.deepEqual(await titles(), []);
  assert.equal(await noResults.isVisible(), true);

  await page.getByRole('link', { name: 'Saved (1)', exact: true }).click();
  await page.getByRole('heading', { name: 'Saved outfits', exact: true }).waitFor();
  assert.deepEqual(await titles(), ['Everyday Casual']);
  assert.equal(await refine.isVisible(), false);
  assert.equal(await noResults.isVisible(), false);
  await page.getByRole('link', { name: 'Wear History', exact: true }).click();
  await page.getByRole('heading', { name: 'Wear History', exact: true }).waitFor();
  assert.deepEqual(await page.locator('#wear-history-list h2').allTextContents(), ['Everyday Casual']);
  await page.getByRole('link', { name: 'All Outfits', exact: true }).click();
  await page.getByRole('heading', { name: 'Casual Weekend outfit ideas', exact: true }).waitFor();
  assert.deepEqual(await titles(), []);
  assert.equal(await page.getByLabel('Dress code').inputValue(), 'dressy');

  await page.getByLabel('Dress code').selectOption({ label: 'No preference' });
  await apply(`${weekend}&weather=hot&setting=both&activity=walking`);
  assert.deepEqual(await titles(), ['Weekend Outing']);
  assert.equal(await page.getByText(/Matches hot weather.*indoor and outdoor settings.*lots of walking/).isVisible(), true);
  assert.equal(await noResults.isVisible(), false);
  await page.getByLabel('Weather').selectOption('warm');
  await apply(`${weekend}&weather=warm&setting=both&activity=walking`);
  assert.deepEqual(await titles(), ['Everyday Casual', 'Weekend Outing']);
  await page.getByRole('link', { name: 'Reset context', exact: true }).click();
  await page.waitForURL(weekend, { waitUntil: 'load' });
  assert.deepEqual(await titles(), ['Everyday Casual', 'Weekend Outing']);
  assert.equal(await refine.getAttribute('open'), null);
  assert.equal(await page.getByRole('button', { name: 'Thumbs up for Everyday Casual' }).getAttribute('aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => localStorage.getItem('fitcheck:style-preferences')), profile);
  assert.deepEqual(errors, []);
});

test('system: invalid context is ignored and an unknown occasion stays empty', async (t) => {
  const { page, base, errors } = await openLegacyFitCheck(t);
  await page.goto(`${base}/outfits.html?occasion=work&weather=freezing&activity=unknown`);
  assert.deepEqual(await page.locator('.outfit-grid .outfit-card:visible h3').allTextContents(), ['Smart Casual', 'Office Polish']);
  assert.equal(await page.locator('.context-explanation').count(), 0);
  await page.goto(`${base}/outfits.html?occasion=unknown&weather=warm`);
  assert.equal(await page.locator('#occasion-empty').isVisible(), true);
  assert.equal(await page.locator('#context-empty').isVisible(), false);
  assert.equal(await page.locator('.outfit-grid .outfit-card:visible').count(), 0);

  await page.goto(`${base}/cost-per-wear.html`);
  await page.getByLabel('Purchase price ($)').fill('20');
  await page.getByLabel('Number of times worn').fill('4');
  await page.getByRole('button', { name: 'Calculate', exact: true }).click();
  assert.equal(await page.locator('#result-amount').innerText(), '$5.00');
  assert.deepEqual(errors, []);
});

test('system: two tabs preserve independent bookmarks and wears and reflect removals', async (t) => {
  const { page: first, base, errors } = await openLegacyFitCheck(t);
  const second = await first.context().newPage();
  second.on('pageerror', (error) => errors.push(error.message));
  const url = `${base}/outfits.html`;
  await Promise.all([first.goto(url), second.goto(url)]);
  const button = (page, name) => page.getByRole('button', { name, exact: true });
  const link = (page, name) => page.getByRole('link', { name, exact: true });
  await Promise.all([
    button(first, 'Save Everyday Casual').click(),
    button(second, 'Save Office Polish').click(),
  ]);
  for (const page of [first, second]) await link(page, 'Saved (2)').waitFor();
  await Promise.all([
    logWear(first, 'Everyday Casual'),
    logWear(second, 'Everyday Casual'),
  ]);
  await logWear(second, 'Office Polish');
  await link(second, 'Wear History').click();
  await second.getByRole('heading', { name: 'Wear History', exact: true }).waitFor();
  assert.deepEqual((await second.locator('#wear-history-list h2').allTextContents()).sort(),
    ['Everyday Casual', 'Everyday Casual', 'Office Polish']);

  await button(first, 'Save Everyday Casual').click();
  await button(first, 'View wears for Everyday Casual').click();
  await first.getByRole('heading', { name: 'Wear History', exact: true }).waitFor();
  first.once('dialog', (dialog) => dialog.accept());
  await first.getByRole('button', { name: /Delete wear for Everyday Casual/ }).first().click();
  await link(second, 'Saved (1)').waitFor();
  await second.waitForFunction(() => document.querySelectorAll('#wear-history-list li').length === 2);
  assert.deepEqual((await second.locator('#wear-history-list h2').allTextContents()).sort(), ['Everyday Casual', 'Office Polish']);
  await second.reload();
  assert.deepEqual((await second.locator('#wear-history-list h2').allTextContents()).sort(), ['Everyday Casual', 'Office Polish']);
  await link(second, 'Saved (1)').click();
  await second.getByRole('heading', { name: 'Saved outfits', exact: true }).waitFor();
  assert.deepEqual(await second.locator('.outfit-grid .outfit-card:visible h3').allTextContents(), ['Office Polish']);
  assert.deepEqual(errors, []);
});

test('system: feedback explanations follow switches and clears without rearranging cards', async (t) => {
  const { page, base } = await openLegacyFitCheck(t);
  await page.goto(`${base}/outfits.html?occasion=casual-weekend`);
  const card = (name) => page.locator('.outfit-grid .outfit-card').filter({
    has: page.getByRole('heading', { name, exact: true }),
  });
  const titles = () => page.locator('.outfit-grid .outfit-card:visible h3').allTextContents();
  const like = page.getByRole('button', { name: 'Thumbs up for Weekend Outing', exact: true });
  const dislike = page.getByRole('button', { name: 'Thumbs down for Weekend Outing', exact: true });
  await like.click();
  await page.reload();
  const original = await titles();
  assert.deepEqual(original, ['Weekend Outing', 'Everyday Casual']);
  assert.equal(await card('Weekend Outing').getByText('You liked this outfit.', { exact: true }).isVisible(), true);
  assert.equal(await card('Everyday Casual').getByText('Shares pieces with outfits you liked.', { exact: true }).isVisible(), true);
  await dislike.click();
  assert.equal(await page.locator('.recommendation-explanation').count(), 0);
  assert.deepEqual(await titles(), original);
  await like.click();
  assert.equal(await page.getByText('You liked this outfit.', { exact: true }).isVisible(), true);
  await like.click();
  assert.equal(await page.locator('.recommendation-explanation').count(), 0);
  assert.deepEqual(await titles(), original);
});

test('system: sticky navigation leaves keyboard focus visible at 320 pixels', async (t) => {
  const { page, base } = await openFitCheck(t, { viewport: { width: 320, height: 700 } });
  const cases = [
    ['/index.html', ['.occasion-grid a']],
    ['/outfits.html?occasion=casual-weekend&weather=hot', ['#refine-outfit summary', '#refine-outfit select', '#refine-outfit button']],
    ['/cost-per-wear.html', ['#purchase-price', '#times-worn', '#cost-form button']],
  ];
  for (const [path, selectors] of cases) {
    await page.goto(base + path);
    const targets = selectors.join(',');
    const total = await page.locator(targets).count();
    let checked = 0;
    for (let step = 0; step < 100 && checked < total; step++) {
      await page.keyboard.press('Tab');
      const bounds = await page.evaluate(async (targets) => {
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const focused = document.activeElement;
        if (!focused.matches(targets)) return null;
        const rect = focused.getBoundingClientRect();
        return {
          name: focused.name || focused.textContent.trim(),
          top: rect.top, bottom: rect.bottom, navTop: document.querySelector('.bottom-nav').getBoundingClientRect().top,
          outline: getComputedStyle(focused).outlineStyle,
        };
      }, targets);
      if (!bounds) continue;
      checked++;
      assert.ok(bounds.top >= -1 && bounds.bottom < bounds.navTop, `${path}: ${JSON.stringify(bounds)}`);
      assert.notEqual(bounds.outline, 'none', `${path}: ${bounds.name} has no outline`);
    }
    assert.equal(checked, total, path);
  }
});

test('system: Wardrobe combines category, season and destination and clears an empty result', async (t) => {
  const { page, base } = await openFitCheck(t);
  await page.goto(`${base}/index.html`);
  assert.equal(await page.locator('main .intro').innerText(),
    'Discover outfit ideas for any occasion using the clothes you already own.');
  assert.equal(await page.locator('main .occasion-card').count(), 5);
  assert.equal(await page.locator('main a[href="wardrobe.html"], main a[href="cost-per-wear.html"]').count(), 0);
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await nav.getByRole('link', { name: 'Cost per Wear', exact: true }).click();
  await page.waitForURL(`${base}/cost-per-wear.html`, { waitUntil: 'load' });
  await page.goBack();
  await nav.getByRole('link', { name: /Wardrobe/ }).click();
  await page.waitForURL(`${base}/wardrobe.html`, { waitUntil: 'load' });
  const total = await page.locator('.clothing-card').count();
  const visible = page.locator('.clothing-card:visible');
  await page.locator('[data-filter="shoes"]').click();
  await page.locator('#season-filter').selectOption('winter');
  await page.locator('#place-filter').selectOption('mountains');
  assert.deepEqual(await visible.locator('h3').allTextContents(), ['Taupe Hiking Boots']);
  await page.locator('#place-filter').selectOption('beach');
  assert.equal(await visible.count(), 0);
  assert.equal(await page.locator('#empty-state').isVisible(), true);
  await page.locator('#empty-state [data-clear-filters]').click();
  assert.equal(await visible.count(), total);
  assert.equal(await page.locator('[data-filter="all"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#season-filter').inputValue(), '');
  assert.equal(await page.locator('#place-filter').inputValue(), '');
});

test('system: generated outfits respect strict filters and Show more reveals six without repeats', async (t) => {
  const { page, base, errors } = await openFitCheck(t, { viewport: { width: 320, height: 700 } });
  const outfits = `${base}/outfits.html`;
  const ids = () => page.locator('.outfit-grid .outfit-card:visible .outfit-feedback')
    .evaluateAll((groups) => groups.map((group) => group.dataset.outfitId));
  for (const occasion of ['work', 'dinner-out', 'date-night', 'casual-weekend', 'party']) {
    await page.goto(`${outfits}?occasion=${occasion}`);
    const first = await ids();
    assert.equal(first.length, 6, occasion);
    assert.ok(first.some((id) => id.startsWith('gen-v1:')), occasion);
    const bases = await page.evaluate((ids) => ids.map((id) => outfitBrowse.resolve(id).base), first);
    assert.equal(new Set(bases).size, first.length, occasion);
    const rationales = await page.locator('.outfit-grid .outfit-card:visible').evaluateAll((cards) =>
      cards.map((card) => ({
        rationale: card.querySelector('.outfit-rationale')?.textContent,
        items: [...card.querySelectorAll('.outfit-images img')].map((image) => image.alt),
      })));
    const label = await page.locator('.occasion-filters [aria-current="page"]').innerText();
    for (const { rationale, items } of rationales) {
      assert.ok(rationale?.startsWith(`Why this works for ${label}:`), rationale);
      assert.ok(items.some((item) => rationale.includes(item)), rationale);
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  }
  const query = 'occasion=casual-weekend&weather=cool&dress-code=casual&setting=both&activity=walking';
  await page.goto(`${outfits}?${query}`);
  const first = await ids();
  assert.equal(first.length, 6);
  const more = page.getByRole('button', { name: 'Show more outfits', exact: true });
  await more.click();
  const expanded = await ids();
  assert.equal(expanded.length, 12);
  assert.deepEqual(expanded.slice(0, 6), first);
  assert.equal(page.url(), `${outfits}?${query}`);
  assert.ok(await page.evaluate((ids) => {
    const criteria = readOutfitContext(new URLSearchParams(location.search));
    return ids.every((id) => {
      const outfit = outfitBrowse.resolve(id);
      // Curated cards keep their occasions on the card; generated outfits carry them directly.
      const occasions = outfit.occasions ?? outfit.card.dataset.occasions.split(' ');
      return occasions.includes('casual-weekend') &&
        matchOutfitContext(outfit.context, criteria).missed.length === 0;
    });
  }, expanded));
  for (let i = 0; i < 20 && await more.isVisible(); i++) await more.click();
  assert.equal(await more.isVisible(), false);
  const all = await ids();
  assert.equal(new Set(all).size, all.length);
  await page.reload();
  assert.deepEqual(await ids(), first);
  await page.goto(`${outfits}?occasion=dinner-out&weather=hot&dress-code=dressy&setting=outdoors`);
  assert.deepEqual(await ids(), []);
  assert.equal(await page.locator('#context-empty').isVisible(), true);
  assert.equal(await more.isVisible(), false);
  assert.deepEqual(errors, []);
});

test('system: outfit controls work with the keyboard and feedback help also opens by touch', async (t) => {
  const { page, base, errors } = await openFitCheck(t, {
    viewport: { width: 320, height: 700 }, hasTouch: true,
  });
  await page.goto(`${base}/outfits.html?occasion=work`);
  const refine = page.locator('#refine-outfit summary');
  await refine.focus();
  await page.keyboard.press('Enter');
  assert.ok(await page.getByRole('button', { name: 'Apply context' }).isVisible());
  await page.keyboard.press('Space');
  assert.equal(await page.getByRole('button', { name: 'Apply context' }).isVisible(), false);

  const help = page.locator('#feedback-help summary');
  const instructions = page.locator('#feedback-help p');
  await help.focus();
  await page.keyboard.press('Enter');
  assert.ok(await instructions.isVisible());
  assert.match(await instructions.innerText(), /Like helps rank similar outfits higher.*Dislike helps rank similar outfits lower.*remove it/);
  await page.keyboard.press('Space');
  assert.equal(await instructions.isVisible(), false);
  await help.tap();
  assert.ok(await instructions.isVisible());
  await help.tap();
  assert.equal(await instructions.isVisible(), false);

  const more = page.getByRole('button', { name: 'Show more outfits' });
  assert.ok(await more.evaluate((button) =>
    button.previousElementSibling.matches('.outfit-grid')));
  await more.focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('.outfit-grid .outfit-card:visible').count(), 12);
  assert.ok(await page.locator('.outfit-grid .outfit-card:visible').nth(6).locator('h3')
    .evaluate((heading) => heading === document.activeElement));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  assert.deepEqual(errors, []);
});

test('system: every occasion shows menswear looks without mixing in womenswear pieces', async (t) => {
  const { page, base, errors } = await openFitCheck(t, { viewport: { width: 320, height: 700 } });
  const more = page.getByRole('button', { name: 'Show more outfits', exact: true });
  const shown = () => page.locator('.outfit-grid .outfit-card:visible .outfit-feedback').evaluateAll((groups) =>
    groups.map((group) => {
      const departments = outfitBrowse.resolve(group.dataset.outfitId).items.map(({ department }) => department);
      return { title: group.closest('.outfit-card').querySelector('h3').textContent, departments };
    }));
  const curated = {
    work: ['Boardroom Blue'], 'dinner-out': ['Turtleneck Date Night'], 'date-night': ['Turtleneck Date Night'],
    'casual-weekend': ['Linen Weekend', 'Fall Weekend Layers'], party: ['Black Tie Ready'],
  };
  for (const [occasion, titles] of Object.entries(curated)) {
    await page.goto(`${base}/outfits.html?occasion=${occasion}`);
    const first = await shown();
    assert.ok(first.some(({ departments }) => departments.includes('mens')), occasion);
    for (let i = 0; i < 30 && await more.isVisible(); i++) await more.click();
    const all = await shown();
    for (const title of titles) assert.ok(all.some((outfit) => outfit.title === title), `${occasion}: ${title}`);
    for (const { title, departments } of all) {
      assert.equal(departments.includes('mens') && departments.includes('womens'), false, `${occasion}: ${title}`);
    }
  }

  await page.goto(`${base}/outfits.html?occasion=party&weather=cool&dress-code=dressy`);
  assert.ok((await shown()).some(({ title }) => title === 'Black Tie Ready'));
  const sizes = await page.evaluate(() => Promise.all(wardrobeCatalog.filter(({ department }) => department === 'mens')
    .map(async ({ image }) => {
      const { width, height } = await createImageBitmap(await (await fetch(image)).blob());
      return `${width}x${height}`;
    })));
  assert.deepEqual(sizes, Array(9).fill('463x479'));

  await page.goto(`${base}/wardrobe.html`);
  await page.locator('#season-filter').selectOption('summer');
  await page.locator('#place-filter').selectOption('beach');
  const visible = await page.locator('.clothing-card:visible h3').allTextContents();
  assert.ok(visible.includes('Sage Linen Camp Shirt') && visible.includes('Khaki Chino Shorts'));
  assert.deepEqual(errors, []);
});

test('system: the Home gender choice filters Outfit Ideas and Wardrobe and keeps bookmarks', async (t) => {
  const { page, base, errors } = await openFitCheck(t, { viewport: { width: 320, height: 700 } });
  const radio = (name) => page.getByRole('radio', { name, exact: true });
  const more = page.getByRole('button', { name: 'Show more outfits', exact: true });
  const note = page.locator('#gender-note');
  const browse = async (occasion) => {
    await page.goto(`${base}/outfits.html?occasion=${occasion}`);
    for (let i = 0; i < 30 && await more.isVisible(); i++) await more.click();
    return page.locator('.outfit-grid .outfit-card:visible .outfit-feedback').evaluateAll((groups) => groups.map((group) => ({
      title: group.closest('.outfit-card').querySelector('h3').textContent,
      departments: outfitBrowse.resolve(group.dataset.outfitId).items.map(({ department }) => department),
    })));
  };
  const choose = async (name) => {
    await page.goto(`${base}/index.html`);
    await radio(name).check();
  };

  await page.goto(`${base}/index.html`);
  assert.equal(await radio('Everyone').isChecked(), true);
  await choose('Female');
  assert.equal(await page.locator('#gender-status').innerText(),
    'Outfit Ideas and Wardrobe now show female and unisex pieces.');
  let party = await browse('party');
  assert.ok(party.some(({ title }) => title === 'Burgundy Evening'));
  assert.equal(party.some(({ title }) => title === 'Black Tie Ready'), false);
  assert.ok(party.every(({ departments }) => !departments.includes('mens')));
  assert.equal(await note.innerText(), 'Showing female and unisex outfits. Change');
  await page.getByRole('button', { name: 'Save Burgundy Evening', exact: true }).click();
  await page.goto(`${base}/wardrobe.html`);
  assert.equal(await page.locator('#filter-summary').innerText(), 'Showing all 51 pieces.');

  await choose('Male');
  await page.reload();
  assert.equal(await radio('Male').isChecked(), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  party = await browse('party');
  assert.ok(party.some(({ title }) => title === 'Black Tie Ready'));
  assert.ok(party.every(({ departments }) => !departments.includes('womens')));
  assert.equal(await note.innerText(), 'Showing male and unisex outfits. Change');
  await page.getByRole('link', { name: 'Saved (1)', exact: true }).click();
  await page.getByRole('heading', { name: 'Saved outfits', exact: true }).waitFor();
  assert.deepEqual(await page.locator('.outfit-grid .outfit-card:visible h3').allTextContents(), ['Burgundy Evening']);
  assert.equal(await note.isVisible(), false);
  await page.goto(`${base}/wardrobe.html`);
  assert.equal(await page.locator('#filter-summary').innerText(), 'Showing all 37 pieces.');
  await page.locator('[data-filter="dresses"]').click();
  assert.equal(await page.locator('.clothing-card:visible').count(), 0);

  await choose('Everyone');
  assert.equal(await page.evaluate(() => localStorage.getItem('fitcheck:gender')), null);
  party = await browse('party');
  assert.ok(['Black Tie Ready', 'Burgundy Evening'].every((title) => party.some((outfit) => outfit.title === title)));
  assert.equal(await note.isVisible(), false);

  const blocked = await page.context().newPage();
  blocked.on('pageerror', (error) => errors.push(error.message));
  await blocked.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Blocked', 'SecurityError'); } });
  });
  await blocked.goto(`${base}/index.html`);
  await blocked.getByRole('radio', { name: 'Male', exact: true }).check();
  assert.match(await blocked.locator('#gender-status').innerText(), /could not be saved/);
  assert.deepEqual(errors, []);
});

test('system: generated saves, feedback, and dated wears survive an unrelated search and sync across tabs', async (t) => {
  const { page, base, errors } = await openFitCheck(t);
  const second = await page.context().newPage();
  second.on('pageerror', (error) => errors.push(error.message));
  await second.goto(`${base}/outfits.html?occasion=party&weather=cold#saved`);
  await page.goto(`${base}/outfits.html?occasion=casual-weekend&weather=cool`);
  const outfit = page.locator('.outfit-grid .outfit-card:visible').filter({
    has: page.locator('[data-outfit-id^="gen-v1:"]'),
  }).first();
  const name = await outfit.locator('h3').innerText();
  const id = await outfit.locator('.outfit-feedback').getAttribute('data-outfit-id');
  const like = outfit.getByRole('button', { name: `Thumbs up for ${name}`, exact: true });
  await like.click();
  assert.equal(await like.getAttribute('aria-pressed'), 'true');
  await outfit.getByRole('button', { name: `Save ${name}`, exact: true }).click();
  await second.getByRole('heading', { name, exact: true }).waitFor();
  assert.equal(await second.locator(`[data-outfit-id="${id}"]`).count(), 1);
  assert.equal(await second.getByRole('button', { name: `Thumbs up for ${name}`, exact: true }).getAttribute('aria-pressed'), 'true');
  await logWear(page, name, '2024-11-10');
  await logWear(page, name, '2024-11-10');
  await second.getByRole('link', { name: 'Wear History', exact: true }).click();
  await second.getByRole('heading', { name: 'Wear History', exact: true }).waitFor();
  assert.deepEqual(await second.locator('#wear-history-list h2').allTextContents(), [name, name]);
  await second.reload();
  assert.deepEqual(await second.locator('#wear-history-list time').evaluateAll((nodes) => nodes.map((node) => node.dateTime)),
    ['2024-11-10', '2024-11-10']);
  await second.getByRole('link', { name: 'Saved (1)', exact: true }).click();
  await second.getByRole('heading', { name: 'Saved outfits', exact: true }).waitFor();
  const dislike = second.getByRole('button', { name: `Thumbs down for ${name}`, exact: true });
  await dislike.click();
  assert.equal(await dislike.getAttribute('aria-pressed'), 'true');
  await page.waitForFunction((id) =>
    document.querySelector(`[data-outfit-id="${id}"] [data-reaction="down"]`).getAttribute('aria-pressed') === 'true', id);
  assert.deepEqual(errors, []);
});

async function revealOutfit(page, outfitId) {
  const card = page.locator('.outfit-grid .outfit-card:visible').filter({
    has: page.locator(`[data-outfit-id="${outfitId}"]`),
  });
  const more = page.getByRole('button', { name: 'Show more outfits', exact: true });
  while (!await card.isVisible() && await more.isVisible()) await more.click();
  return card;
}

test('system: a liked Work outfit stays available after clearing Lots of walking', async (t) => {
  const { page, base, errors } = await openFitCheck(t);
  const work = `${base}/outfits.html?occasion=work`;
  const id = 'gen-v1:pink-blouse+sand-linen-trousers+white-sneakers+pearl-drop-earrings';
  await page.goto(`${work}&activity=walking`);
  const walking = await revealOutfit(page, id);
  assert.ok(await walking.isVisible());
  await walking.getByRole('button', { name: /^Thumbs up for/ }).click();
  await page.getByLabel('Activity level').selectOption({ label: 'No preference' });
  await page.getByRole('button', { name: 'Apply context', exact: true }).click();
  await page.waitForURL(work, { waitUntil: 'load' });
  const unfiltered = await revealOutfit(page, id);
  assert.ok(await unfiltered.isVisible());
  assert.equal(await unfiltered.getByRole('button', { name: /^Thumbs up for/ }).getAttribute('aria-pressed'), 'true');
  await page.goto(`${work}&weather=cold`);
  assert.ok(await page.locator('#context-empty').isVisible());
  assert.equal(await page.locator(`[data-outfit-id="${id}"]:visible`).count(), 0);
  assert.deepEqual(errors, []);
});

test('system: a multi-code outfit explains the selected Dressy or Smart casual filter', async (t) => {
  const { page, base, errors } = await openFitCheck(t);
  const id = 'gen-v1:ivory-silk-blouse+charcoal-pleated-trousers+black-pointed-toe-pumps+gold-hoop-earrings';
  await page.goto(`${base}/outfits.html?occasion=party&weather=cool&dress-code=dressy&setting=indoors`);
  const dressy = await revealOutfit(page, id);
  assert.ok(await dressy.isVisible());
  assert.match(await dressy.locator('.context-explanation').innerText(), /Suitable for Party.*dressy dress code/);
  assert.doesNotMatch(await dressy.locator('.outfit-description').innerText(), /smart casual/i);
  await dressy.getByRole('button', { name: /^Thumbs up for/ }).click();
  await page.goto(`${base}/outfits.html?occasion=dinner-out&weather=cool&dress-code=smart-casual&setting=indoors`);
  const smart = await revealOutfit(page, id);
  assert.ok(await smart.isVisible());
  assert.match(await smart.locator('.context-explanation').innerText(), /Suitable for Dinner Out.*smart casual dress code/);
  assert.doesNotMatch(await smart.locator('.outfit-description').innerText(), /dressy/i);
  assert.deepEqual(errors, []);
});

test('system: analytics deduplicates searches, links wears explicitly, and exports without clearing product data', async (t) => {
  const { page, base, errors } = await openFitCheck(t, { viewport: { width: 320, height: 700 }, timezoneId: 'UTC' });
  const start = Date.parse('2026-11-24T14:00:00Z');
  await page.clock.setFixedTime(start);
  const work = `${base}/outfits.html?occasion=work`;
  const events = () => page.evaluate(() => fitcheckAnalytics.snapshot());
  const dialog = page.getByRole('dialog');
  const wearChoice = page.locator('#wear-choice');
  await page.goto(work);
  await page.reload();
  let data = await events();
  assert.equal(data.filter(({ type }) => type === 'recommendation_session_started').length, 1);
  assert.equal(data.filter(({ type }) => type === 'recommendations_displayed').length, 1);
  await page.getByRole('button', { name: 'Show more outfits', exact: true }).click();
  data = await events();
  assert.equal(data.filter(({ type }) => type === 'show_more_selected').length, 1);
  assert.deepEqual(data.filter(({ type }) => type === 'recommendations_displayed').map(({ metadata }) => metadata.batch).sort(), [1, 2]);
  assert.equal(new Set(data.filter(({ type }) => type === 'recommendations_displayed')
    .flatMap(({ metadata }) => metadata.outfitIds)).size, 12);

  await page.getByText('Refine your outfit', { exact: true }).click();
  await page.getByLabel('Weather').selectOption('cool');
  await page.getByRole('button', { name: 'Apply context', exact: true }).click();
  await page.waitForURL(`${work}&weather=cool`, { waitUntil: 'load' });
  data = await events();
  assert.equal(data.filter(({ type }) => type === 'recommendation_session_started').length, 1);
  assert.equal(data.filter(({ type }) => type === 'occasion_selected').length, 1);
  assert.equal(new Set(data.filter(({ type }) => type === 'context_filters_applied').map((event) => event.metadata.searchId)).size, 2);
  const card = page.locator('.outfit-grid .outfit-card:visible').first();
  const name = await card.locator('h3').innerText();
  const outfitId = await card.locator('.outfit-feedback').getAttribute('data-outfit-id');
  await card.getByRole('button', { name: /^Thumbs up for/ }).click();
  await card.getByRole('button', { name: /^Save / }).click();
  const choose = card.getByRole('button', { name: /^Choose this outfit/ });
  await page.clock.setFixedTime(start + 13_000);
  await choose.click();
  await choose.click();
  const choice = (await events()).filter(({ type }) => type === 'outfit_selected');
  assert.equal(choice.length, 1);
  assert.equal(choice[0].metadata.outfitId, outfitId);
  const log = page.getByRole('button', { name: `Log wear for ${name}`, exact: true });
  await log.click();
  assert.equal(await wearChoice.inputValue(), '');
  await dialog.getByRole('button', { name: 'Save wear' }).click();
  await log.click();
  await wearChoice.selectOption(choice[0].eventId);
  await dialog.getByRole('button', { name: 'Save wear' }).click();
  await page.clock.setFixedTime(start + 2 * 86_400_000);
  await log.click();
  await page.getByLabel('Date worn').fill('2026-11-25');
  await wearChoice.selectOption(choice[0].eventId);
  await dialog.getByRole('button', { name: 'Save wear' }).click();
  assert.match(await card.getByText('Wear logged and linked to your outfit choice.', { exact: true }).innerText(),
    /Wear logged and linked/);
  assert.match(await card.locator('.wear-summary').innerText(), /Worn 3 times/);
  const logged = (await events()).filter(({ type }) => type === 'wear_logged');
  assert.equal(logged.filter(({ metadata }) => metadata.choiceId === null).length, 1);
  assert.equal(logged.filter(({ metadata }) => metadata.choiceId === choice[0].eventId).length, 2);
  await card.getByRole('button', { name: `View wears for ${name}`, exact: true }).click();
  await page.getByRole('heading', { name: 'Wear History', exact: true }).waitFor();
  const dates = await page.locator('#wear-history-list time')
    .evaluateAll((entries) => entries.map((entry) => entry.dateTime));
  assert.deepEqual(dates, ['2026-11-25', '2026-11-24', '2026-11-24']);
  await page.evaluate(() => window.dispatchEvent(new ErrorEvent('error', { message: 'private content' })));

  await page.getByRole('link', { name: 'Style profile', exact: true }).click();
  await page.getByRole('heading', { name: 'Your style profile' }).waitFor();
  await page.getByRole('checkbox', { name: 'Classic', exact: true }).check();
  await page.getByRole('button', { name: 'Save My Preferences' }).click();
  await page.getByText('Local analytics', { exact: true }).click();
  const metric = (label) => page.locator('.analytics-metrics dt').filter({ hasText: label })
    .locator('xpath=following-sibling::dd[1]');
  assert.equal(await metric('Preliminary confirmed-wear rate').innerText(), '100%');
  assert.equal(await metric('Final confirmed-wear rate').innerText(), '—');
  assert.equal(await metric('Sessions within follow-up').innerText(), '1');
  assert.equal(await metric('Average time to choose').innerText(), '13 s');
  assert.equal(await metric('Application errors').innerText(), '1');
  async function exportText(format) {
    const [download] = await Promise.all([
      page.waitForEvent('download'), page.getByRole('button', { name: `Export ${format.toUpperCase()}` }).click(),
    ]);
    assert.equal(download.suggestedFilename(), `fitcheck-analytics.${format}`);
    const chunks = [];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk);
    return Buffer.concat(chunks).toString('utf8');
  }
  const json = await exportText('json');
  const { events: exportedEvents, metrics } = JSON.parse(json);
  assert.equal(exportedEvents.filter(({ type }) => type === 'wear_logged').length, 3);
  assert.doesNotMatch(json, /private content/);
  const [header, ...lines] = (await exportText('csv')).split('\r\n');
  const columns = header.split(',');
  const rows = lines.map((line) => {
    // The exporter quotes every data cell and doubles embedded quotes.
    assert.match(line, /^"(?:[^"]|"")*"(?:,"(?:[^"]|"")*")*$/);
    const values = Array.from(line.matchAll(/"((?:[^"]|"")*)"/g),
      ([, value]) => value.replaceAll('""', '"'));
    assert.equal(values.length, columns.length);
    return Object.fromEntries(columns.map((column, index) => [column, values[index]]));
  });
  assert.equal(rows.length, metrics.totalSessions);
  assert.equal(rows.length, 1);
  const [sessionRow] = rows;
  const sessionEvents = exportedEvents.filter(({ sessionId }) => sessionId === sessionRow.sessionId);
  const sessionStart = sessionEvents.find(({ type }) => type === 'recommendation_session_started');
  const selection = sessionEvents.find(({ type }) => type === 'outfit_selected');
  const searches = sessionEvents.filter(({ type }) => type === 'context_filters_applied');
  const impressions = sessionEvents.filter(({ type }) => type === 'recommendations_displayed')
    .reduce((total, { metadata }) => total + metadata.outfitIds.length, 0);
  assert.equal(sessionRow.startedAt, sessionStart.timestamp);
  assert.equal(searches.length, 2);
  assert.equal(Number(sessionRow.searches), searches.length);
  assert.ok(impressions >= 12);
  assert.equal(Number(sessionRow.impressions), impressions);
  assert.equal(Number(sessionRow.timeToSelectSeconds),
    (Date.parse(selection.timestamp) - Date.parse(sessionStart.timestamp)) / 1000);
  assert.equal(Number(sessionRow.timeToSelectSeconds), metrics.averageSelectionSeconds);
  assert.equal(metrics.averageSelectionSeconds, 13);
  assert.ok(exportedEvents.some(({ type, metadata }) =>
    type === 'wear_logged' && metadata.choiceId === selection.eventId));
  assert.equal(sessionRow.wore, 'true');
  assert.equal(metrics.preliminaryWearRate, 1);
  assert.equal(sessionRow.finalized, 'false');

  await page.clock.setFixedTime(start + 15 * 86_400_000);
  await page.reload();
  await page.getByText('Local analytics', { exact: true }).click();
  assert.equal(await metric('Final confirmed-wear rate').innerText(), '100%');

  await page.goto(`${work}#wear-history`);
  await page.getByRole('heading', { name: 'Wear History', exact: true }).waitFor();
  const [first, second] = logged.filter(({ metadata }) => metadata.choiceId !== null);
  const row = (event) => page.locator(`[data-wear-id="${event.metadata.wearId}"]`);
  await row(first).getByRole('button', { name: /^Edit date/ }).click();
  await page.getByLabel('Date worn').fill('2026-11-23');
  await dialog.getByRole('button', { name: 'Save wear' }).click();
  assert.equal(await row(first).locator('time').getAttribute('datetime'), '2026-11-23');
  const afterEdit = await events();
  assert.equal(afterEdit.find(({ type, metadata }) =>
    type === 'wear_edited' && metadata.wearId === first.metadata.wearId)?.metadata.wearDate, '2026-11-23');
  const confirmedWearRates = () => page.evaluate(() => {
    const { preliminaryWearRate, finalWearRate } = summarizeAnalytics(fitcheckAnalytics.snapshot());
    return [preliminaryWearRate, finalWearRate];
  });
  assert.deepEqual(await confirmedWearRates(), [1, 1]);

  page.once('dialog', (prompt) => prompt.dismiss());
  await row(second).getByRole('button', { name: /^Delete wear/ }).click();
  assert.ok(await row(second).isVisible());
  assert.deepEqual(await events(), afterEdit);
  assert.deepEqual(await confirmedWearRates(), [1, 1]);

  page.once('dialog', (prompt) => prompt.accept());
  await row(second).getByRole('button', { name: /^Delete wear/ }).click();
  assert.equal(await row(second).count(), 0);
  assert.ok(await row(first).isVisible());
  assert.deepEqual(await confirmedWearRates(), [0, 0]);
  await page.goto(`${base}/profile.html`);
  await page.getByText('Local analytics', { exact: true }).click();
  assert.equal(await metric('Preliminary confirmed-wear rate').innerText(), '0%');
  assert.equal(await metric('Final confirmed-wear rate').innerText(), '0%');
  const protectedData = () => page.evaluate(() => Object.entries(localStorage)
    .filter(([key]) => !key.startsWith('fitcheck:analytics:')).sort());
  const before = await protectedData();
  page.once('dialog', (prompt) => prompt.dismiss());
  await page.getByRole('button', { name: 'Clear analytics' }).click();
  assert.ok((await events()).length > 0);
  page.once('dialog', (prompt) => prompt.accept());
  await page.getByRole('button', { name: 'Clear analytics' }).click();
  assert.deepEqual(await events(), []);
  assert.deepEqual(await protectedData(), before);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  await page.goto(`${work}#wear-history`);
  await page.getByRole('heading', { name: 'Wear History', exact: true }).waitFor();
  await row(first).getByRole('button', { name: /^Edit date/ }).click();
  await page.getByLabel('Date worn').fill('2026-11-24');
  await dialog.getByRole('button', { name: 'Save wear' }).click();
  assert.equal((await events()).find(({ type }) => type === 'wear_edited').metadata.choiceId, null);
  assert.deepEqual(errors, []);
});

test('system: Cost per Wear calculates manual prices and rounds to cents', async (t) => {
  const { page, base, errors } = await openFitCheck(t);
  await page.goto(`${base}/cost-per-wear.html`);
  const price = page.getByLabel('Purchase price ($)', { exact: true });
  const wears = page.getByLabel('Number of times worn', { exact: true });
  const amount = page.locator('#result-amount');
  for (const [purchasePrice, wearCount, expected] of [
    ['120', '15', '$8.00'],
    ['10', '3', '$3.33'],
    ['0', '2', '$0.00'],
    ['19.99', '2', '$10.00'],
    ['.50', '2', '$0.25'],
  ]) {
    await price.fill(purchasePrice);
    await wears.fill(wearCount);
    await page.getByRole('button', { name: 'Calculate', exact: true }).click();
    await amount.waitFor({ state: 'visible' });
    assert.equal(await amount.innerText(), expected);
  }
  assert.deepEqual(errors, []);
});

test('system: Cost per Wear rejects invalid inputs and Clear resets the form', async (t) => {
  const { page, base, errors } = await openFitCheck(t);
  await page.goto(`${base}/cost-per-wear.html`);
  const item = page.getByLabel('Clothing item (optional)', { exact: true });
  const price = page.getByLabel('Purchase price ($)', { exact: true });
  const wears = page.getByLabel('Number of times worn', { exact: true });
  const calculate = page.getByRole('button', { name: 'Calculate', exact: true });
  const clear = page.getByRole('button', { name: 'Clear', exact: true });
  const result = page.locator('#result');
  const error = page.getByRole('alert');

  await item.fill('Denim jacket');
  await price.fill('20');
  await wears.fill('2');
  await calculate.click();
  await result.waitFor({ state: 'visible' });
  await clear.click();
  assert.equal(await item.inputValue(), '');
  assert.equal(await price.inputValue(), '');
  assert.equal(await wears.inputValue(), '');
  assert.equal(await result.isVisible(), false);

  for (const [purchasePrice, wearCount, expectedMessage] of [
    ['', '2', /valid purchase price/],
    ['-1', '2', /valid purchase price/],
    ['12.345', '2', /valid purchase price/],
    ['12', '', /whole number of wears/],
    ['12', '0', /whole number of wears/],
    ['12', '1.5', /whole number of wears/],
  ]) {
    await price.fill(purchasePrice);
    await wears.fill(wearCount);
    await calculate.click();
    assert.match(await error.innerText(), expectedMessage);
    assert.equal(await result.isVisible(), false);
  }
  await clear.click();
  assert.equal(await price.inputValue(), '');
  assert.equal(await wears.inputValue(), '');
  assert.equal(await error.isVisible(), false);
  assert.deepEqual(errors, []);
});

test('system: analytics tracks separate tabs and leaves recommendations usable when storage is blocked', async (t) => {
  const { page, base, errors } = await openFitCheck(t);
  const second = await page.context().newPage();
  await Promise.all([
    page.goto(`${base}/outfits.html?occasion=work`),
    second.goto(`${base}/outfits.html?occasion=party&weather=cold`),
  ]);
  const read = () => page.evaluate(() => fitcheckAnalytics.snapshot());
  let data = await read();
  assert.equal(new Set(data.filter(({ type }) => type === 'recommendation_session_started').map(({ sessionId }) => sessionId)).size, 2);
  assert.equal(data.filter(({ type }) => type === 'no_recommendations_found').length, 1);
  await page.goto(`${base}/profile.html`);
  await page.getByText('Local analytics', { exact: true }).click();
  await second.clock.setFixedTime(Date.now() + 31 * 60_000);
  await second.reload();
  await page.waitForFunction(() => [...document.querySelectorAll('.analytics-metrics dt')]
    .find((term) => term.textContent === 'Recommendation sessions')?.nextElementSibling.textContent === '3');
  data = await read();
  assert.equal(data.filter(({ type }) => type === 'no_recommendations_found').length, 2);

  const blocked = await page.context().newPage();
  await blocked.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Blocked', 'SecurityError'); } });
  });
  await blocked.goto(`${base}/outfits.html?occasion=work`);
  assert.equal(await blocked.locator('.outfit-grid .outfit-card:visible').count(), 6);
  await blocked.getByRole('button', { name: /^Choose this outfit/ }).first().click();
  assert.ok(await blocked.getByText('This choice could not be stored in this browser.').isVisible());
  await blocked.getByRole('button', { name: /^Log wear for/ }).first().click();
  await blocked.getByRole('button', { name: 'Save wear', exact: true }).click();
  assert.match(await blocked.locator('#wear-history-status').innerText(), /Browser storage is unavailable/);
  await blocked.goto(`${base}/profile.html`);
  await blocked.getByText('Local analytics', { exact: true }).click();
  assert.ok(await blocked.getByRole('button', { name: 'Export JSON' }).isDisabled());
  assert.deepEqual(errors, []);
});

test('system: returning through Profile or Wardrobe resumes the same analytics search', async (t) => {
  const { page, base, errors } = await openFitCheck(t);
  const url = `${base}/outfits.html`;
  const summary = () => page.evaluate(() => {
    const [row] = summarizeAnalytics(fitcheckAnalytics.snapshot()).rows;
    return { searches: row.searches, impressions: row.impressions };
  });
  const navigateBack = async (destination) => {
    await page.locator(`a[href="${destination}"]`).click();
    await page.waitForURL(`${base}/${destination}`, { waitUntil: 'load' });
    await page.locator('.bottom-nav a[href="outfits.html"]').click();
    await page.waitForURL(url, { waitUntil: 'load' });
  };
  await page.goto(url);
  await navigateBack('profile.html');
  await navigateBack('wardrobe.html');
  await page.reload();
  assert.deepEqual(await summary(), { searches: 1, impressions: 6 });
  await page.getByRole('button', { name: 'Show more outfits' }).click();
  await navigateBack('profile.html');
  await page.getByRole('button', { name: 'Show more outfits' }).click();
  assert.deepEqual(await summary(), { searches: 1, impressions: 12 });
  assert.deepEqual(errors, []);
});
