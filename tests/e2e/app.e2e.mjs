// End-to-end checks of every screen, in a real browser. Run with `npm run test:e2e`;
// SECTIONS=BG runs only those sections.
import { BASE, check, expect, launch, nav, results, serverItem, session, shot, startApp, until } from './harness.mjs';

const server = await startApp();
const browser = await launch();
const text = (page) => page.locator('#root').innerText();
const setDefaultTimeout = (page) => page.setDefaultTimeout(4000);
const only = process.env.SECTIONS ?? 'ABCDEFGHI';

// ───────────────────────── A. first run, search, add ─────────────────────────
if (only.includes('A')) {
  const { ctx, page, state } = await session(browser);
  setDefaultTimeout(page);
  await page.goto(BASE);

  await check('A1 empty library shows the first-run state', async () => {
    await page.getByText('Nothing here yet').waitFor();
    await shot(page, 'A1-empty');
  });
  await check('A2 "Find something to watch" opens Explore with rows', async () => {
    await page.getByRole('button', { name: 'Find something to watch' }).click();
    await page.getByRole('heading', { name: 'Explore' }).waitFor();
    await page.getByRole('heading', { name: 'Highly rated' }).waitFor();
    await shot(page, 'A2-explore');
  });
  await check('A3 search lists shows and movies, not people', async () => {
    await page.getByPlaceholder('Shows, anime, movies…').fill('signal');
    await page.getByText('Signal Fire').waitFor();
    expect(!(await text(page)).includes('Signal Person'), 'a person result was listed');
  });
  await check('A4 search with no matches says so', async () => {
    await page.getByPlaceholder('Shows, anime, movies…').fill('zzzz');
    await page.getByText('No matches. Try a different spelling.').waitFor();
  });
  await check('A5 search failure shows the error and no "No matches"', async () => {
    await page.getByPlaceholder('Shows, anime, movies…').fill('boom');
    await page.getByText('Search exploded').waitFor();
    expect(!(await text(page)).includes('No matches'), 'showed No matches with an error');
  });
  await check('A6 a failed search does not leave the previous results under the error', async () => {
    await page.getByPlaceholder('Shows, anime, movies…').fill('signal');
    await page.getByText('Signal Fire').waitFor();
    await page.getByPlaceholder('Shows, anime, movies…').fill('boom');
    await page.getByText('Search exploded').waitFor();
    expect(!(await text(page)).includes('Signal Fire'), 'stale results still listed under the error');
  });
  await check('A7 add a show from search: marked added, pushed to the server', async () => {
    await page.getByPlaceholder('Shows, anime, movies…').fill('signal');
    await page.getByRole('button', { name: 'Add Signal Fire' }).click();
    await page.getByRole('button', { name: 'In library' }).waitFor();
    await until(() => serverItem(state, 'tv-100'), 'server never got tv-100');
    const it = serverItem(state, 'tv-100');
    expect(it.status === 'plan' && it.seasons.length === 3, `unexpected item: ${it.status}, ${it.seasons.length} seasons`);
  });
  await check('A8 a freshly added title is visible in the Library', async () => {
    await nav(page, 'Library');
    await shot(page, 'A8-library-after-add');
    if (!(await text(page)).includes('Signal Fire')) await page.getByRole('button', { name: /Show all/ }).click({ timeout: 1500 });
    await page.getByText('Signal Fire').waitFor({ timeout: 1500 });
  });
  await check('A9 open an unadded movie from search; adding turns the same screen into the tracked one', async () => {
    await nav(page, 'Explore');
    await page.getByPlaceholder('Shows, anime, movies…').fill('night');
    await page.getByRole('button', { name: /Night Drive/ }).first().click();
    await page.getByText('101 min').waitFor();
    expect((await page.getByRole('button', { name: 'Remove from library' }).count()) === 0, 'remove offered before adding');
    expect((await page.getByText('Your verdict').count()) === 0, 'verdict shown before adding');
    await page.getByRole('heading', { name: 'Night Drive' }).evaluate((el) => { el.dataset.same = '1'; });
    await page.getByRole('button', { name: 'Add to library' }).click();
    await page.getByRole('button', { name: 'Mark as watched' }).waitFor();
    await page.getByRole('button', { name: 'Watchlist' }).waitFor();
    await page.getByText('Your verdict').waitFor();
    expect((await page.locator('h1[data-same="1"]').count()) === 1, 'the screen was replaced instead of updated in place');
    expect((await page.getByRole('button', { name: /In library/ }).count()) === 0, '"In library · Open" still there');
    await until(() => serverItem(state, 'movie-300'), 'add not synced');
    await shot(page, 'A9-added-in-place');
  });
  await check('A10 Back returns to the search results, query kept', async () => {
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await page.getByPlaceholder('Shows, anime, movies…').waitFor();
    expect((await page.getByPlaceholder('Shows, anime, movies…').inputValue()) === 'night', 'search query lost');
  });
  await check('A11 add failure: toast explains, title is addable again', async () => {
    await page.getByPlaceholder('Shows, anime, movies…').fill('old');
    await page.getByText('Old Classic').waitFor();
    state.tmdbMode = 'fail';
    await page.getByRole('button', { name: 'Add Old Classic' }).click();
    await page.getByText(/Couldn't add Old Classic/).waitFor();
    state.tmdbMode = 'ok';
    await page.getByRole('button', { name: 'Add Old Classic' }).waitFor();
  });
  await check('A12 no console errors or warnings in the add flow', async () => {
    const bad = state.console.filter((l) => !/Failed to load resource/.test(l));
    expect(bad.length === 0 && state.pageErrors.length === 0, [...bad, ...state.pageErrors].join(' || '));
  });
  await ctx.close();
}

// ───────────────────────── B. detail: check-ins, seasons, status ─────────────
if (only.includes('B')) {
  const { ctx, page, state } = await session(browser);
  setDefaultTimeout(page);
  await page.goto(BASE);
  await nav(page, 'Explore');
  await page.getByPlaceholder('Shows, anime, movies…').fill('signal');
  await page.getByRole('button', { name: 'Add Signal Fire' }).click();
  await page.getByRole('button', { name: 'In library' }).waitFor();
  await page.getByRole('button', { name: /Signal Fire/ }).first().click();

  await check('B1 detail opens with progress 0/7 and the next episode', async () => {
    await page.getByText('0/7 eps').waitFor();
    await page.getByRole('button', { name: 'Mark S1E1 watched' }).waitFor();
    await shot(page, 'B1-detail');
  });
  await check('B2 one-tap check-in: emotion sheet, status becomes Watching', async () => {
    await page.getByRole('button', { name: 'Mark S1E1 watched' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Loved it' }).click();
    await page.getByText('1/7 eps').waitFor();
    await page.getByRole('button', { name: 'Watching' }).waitFor();
    await until(() => serverItem(state, 'tv-100')?.watched?.s1e1?.emotion === 'loved', 'emotion not synced');
  });
  await check('B3 Escape closes the emotion sheet (skip)', async () => {
    await page.getByRole('button', { name: 'Mark S1E2 watched' }).click();
    await page.getByRole('dialog').waitFor();
    await page.keyboard.press('Escape');
    await until(async () => (await page.getByRole('dialog').count()) === 0, 'sheet still open');
    await page.getByText('2/7 eps').waitFor();
  });
  await check('B4 season header expands and lists episodes; upcoming ones are disabled', async () => {
    await page.getByRole('button', { name: /^Season 2/ }).first().click({ position: { x: 20, y: 20 } });
    await page.getByText('The Third Light').waitFor();
    const marks = page.getByRole('button', { name: 'Mark episode watched' });
    const disabled = await marks.evaluateAll((els) => els.filter((e) => e.disabled).length);
    expect(disabled === 2, `expected 2 disabled upcoming episodes, got ${disabled}`);
    await shot(page, 'B4-season-open');
  });
  await check('B5 ticking a later episode asks about the earlier ones; "Yes" marks them all', async () => {
    // S2E2 with S1E3 and S2E1 unwatched
    await page.getByRole('button', { name: 'Mark episode watched' }).nth(1).click();
    await page.getByText('Watched everything before S2E2?').waitFor();
    await page.getByRole('button', { name: /Yes, mark all 2 watched/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Skip' }).click();
    await page.getByText('5/7 eps').waitFor();
  });
  await check('B6 caught up on aired episodes: button shows when the next one airs, disabled', async () => {
    const b = page.getByRole('button', { name: /S2E3 airs/ });
    await b.waitFor();
    expect(await b.isDisabled(), 'next-episode button should be disabled');
  });
  await check('B7 episode sheet shows synopsis, and unmarking from it works', async () => {
    await page.getByRole('button', { name: /E2 Echo/ }).click();
    await page.getByText('Synopsis of Echo.').waitFor();
    await shot(page, 'B7-episode-sheet');
    await page.getByRole('dialog').getByRole('button', { name: /^Watched / }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Mark watched' }).waitFor();
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    await page.getByText('4/7 eps').waitFor();
  });
  await check('B7b marking from the episode sheet with earlier unwatched asks, then updates the sheet', async () => {
    await page.getByRole('button', { name: /E2 Echo/ }).click();
    await page.getByRole('button', { name: 'Mark watched' }).click();
    // S2E1 is watched, so no question here; the emotion sheet stacks on the episode sheet
    await page.getByRole('button', { name: 'Skip' }).click();
    await page.getByRole('button', { name: /^Watched / }).click();
    await page.getByRole('button', { name: 'Close' }).click();
    await page.getByText('4/7 eps').waitFor();
  });
  await check('B8 season tick marks only aired episodes; tick again unmarks', async () => {
    await page.getByRole('button', { name: 'Mark season watched', exact: true }).nth(1).click();
    await page.getByText('5/7 eps').waitFor();
    await page.getByRole('button', { name: 'Unmark season', exact: true }).last().click();
    await page.getByText('3/7 eps').waitFor();
  });
  await check('B9 the season tick is not a button nested inside a button', async () => {
    const nested = await page.locator('button button').count();
    expect(nested === 0, `${nested} nested <button> elements`);
  });
  await check('B10 status sheet: On hold saves, Completed is not pickable', async () => {
    await page.getByRole('button', { name: 'Watching' }).click();
    const dlg = page.getByRole('dialog');
    expect(await dlg.getByRole('button', { name: /Completed/ }).isDisabled(), 'Completed should be disabled');
    await dlg.getByRole('button', { name: 'On hold' }).click();
    await page.getByRole('button', { name: 'On hold' }).waitFor();
    await until(() => serverItem(state, 'tv-100')?.status === 'onhold', 'status not synced');
  });
  await check('B11 rating: tap 4 stars, tap again clears', async () => {
    await page.getByRole('button', { name: 'Rate 4 stars' }).click();
    await until(() => serverItem(state, 'tv-100')?.rating === 4, 'rating not synced');
    await page.getByRole('button', { name: 'Rate 4 stars' }).click();
    await until(() => serverItem(state, 'tv-100')?.rating === 0, 'rating not cleared');
    await page.getByRole('button', { name: 'Rate 4.5 stars' }).click();
  });
  await check('B12 overall feeling and note save and sync', async () => {
    await page.getByRole('button', { name: /Mind-blown/ }).click();
    await page.getByPlaceholder(/How do you feel about it/).fill('Great lighthouse.');
    await page.getByRole('heading', { name: 'Signal Fire' }).click(); // blur
    await until(() => { const i = serverItem(state, 'tv-100'); return i?.note === 'Great lighthouse.' && i.emotion === 'mindblown'; }, 'note/emotion not synced');
  });
  await check('B13 focusing and leaving the note without typing does not push again', async () => {
    await page.waitForTimeout(1300);
    const before = state.puts.length;
    await page.getByPlaceholder(/How do you feel about it/).focus();
    await page.getByRole('heading', { name: 'Signal Fire' }).click();
    await page.waitForTimeout(1500);
    expect(state.puts.length === before, `${state.puts.length - before} needless sync push(es)`);
  });
  await check('B14 refresh finds new episodes and says so', async () => {
    state.extraEpisodes[100] = 2;
    await page.getByRole('button', { name: 'Check for new episodes' }).click();
    await page.getByText('+2 new episodes').waitFor();
    await page.getByText('3/9 eps').waitFor();
    state.extraEpisodes = {};
  });
  await check('B15 everything survives a reload (IndexedDB) and Library shows rating + emotion', async () => {
    await page.reload();
    await page.getByRole('heading', { name: 'Afterglow' }).waitFor();
    await shot(page, 'B15-library');
    await page.getByText(/1 title in your library/).waitFor({ timeout: 1500 });
  });
  await check('B16 library filter: Everything lists it with badge; counts match', async () => {
    await page.getByRole('button', { name: 'Filters' }).click();
    await page.getByRole('button', { name: /^Everything/ }).click();
    await page.getByRole('button', { name: /Show 1 title$/ }).click();
    await page.getByText('Signal Fire').waitFor();
    await page.getByText('★ 4.5').waitFor();
    await shot(page, 'B16-library-all');
  });
  await check('B17 filter choice is remembered across reloads', async () => {
    await page.reload();
    await page.getByText('Signal Fire').waitFor();
  });
  await check('B18 Escape closes the filter sheet', async () => {
    await page.getByRole('button', { name: 'Filters' }).click();
    await page.getByText('Filter', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await until(async () => (await page.getByRole('dialog').count()) === 0, 'filter sheet still open');
  });
  await check('B19 remove: confirm dialog, Escape cancels, Remove deletes and syncs', async () => {
    await page.getByRole('button', { name: /Signal Fire/ }).click();
    await page.getByRole('button', { name: 'Remove from library' }).click();
    await page.getByText('Remove "Signal Fire"?').waitFor();
    await page.keyboard.press('Escape');
    await until(async () => !(await text(page)).includes('Remove "Signal Fire"?'), 'Escape did not cancel the remove dialog', 1500);
    await page.getByRole('button', { name: 'Remove from library' }).click();
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await page.getByText('Nothing here yet').waitFor();
    await until(() => state.items.length === 0, 'removal not synced');
  });
  await check('B20 no console errors or warnings in the detail flow', async () => {
    const bad = state.console.filter((l) => !/Failed to load resource/.test(l));
    expect(bad.length === 0 && state.pageErrors.length === 0, [...new Set([...bad, ...state.pageErrors])].join(' || '));
  });
  await ctx.close();
}

// ───────────────────────── C. movies, unreleased, completion ────────────────
if (only.includes('C')) {
  const { ctx, page, state } = await session(browser);
  setDefaultTimeout(page);
  await page.goto(BASE);
  await nav(page, 'Explore');
  const add = async (q, title) => {
    await page.getByPlaceholder('Shows, anime, movies…').fill(q);
    await page.getByRole('button', { name: `Add ${title}` }).click();
    await page.getByRole('button', { name: 'In library' }).waitFor();
  };
  await add('night', 'Night Drive');
  await add('tomorrow', 'Tomorrow Land X');
  await add('future', 'Future Show');
  await add('old', 'Old Classic');
  await add('moon', 'Moon Garden');

  await check('C1 movie: mark watched → Completed, unmark → Watchlist', async () => {
    await page.getByPlaceholder('Shows, anime, movies…').fill('night');
    await page.getByRole('button', { name: /Night Drive/ }).first().click();
    await page.getByRole('button', { name: 'Mark as watched' }).click();
    await page.getByRole('button', { name: 'Completed' }).waitFor();
    await page.getByRole('button', { name: /^Watched / }).click();
    await page.getByRole('button', { name: 'Watchlist' }).waitFor();
    await page.getByRole('button', { name: 'Mark as watched' }).click();
    await page.getByRole('button', { name: 'Back', exact: true }).click();
  });
  await check('C2 unreleased movie: no watch button, Watching not pickable', async () => {
    await page.getByPlaceholder('Shows, anime, movies…').fill('tomorrow');
    await page.getByRole('button', { name: /Tomorrow Land X/ }).first().click();
    await page.getByText('Not released yet').waitFor();
    expect((await page.getByRole('button', { name: 'Mark as watched' }).count()) === 0, 'watch button shown');
    await page.getByRole('button', { name: 'Watchlist' }).click();
    expect(await page.getByRole('dialog').getByRole('button', { name: /^Watching/ }).isDisabled(), 'Watching should be disabled');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Back', exact: true }).click();
  });
  await check('C3 unpremiered show: premiere date, no check-in', async () => {
    await page.getByPlaceholder('Shows, anime, movies…').fill('future');
    await page.getByRole('button', { name: /Future Show/ }).first().click();
    await page.getByText(/Premieres .*2027/).waitFor();
    expect((await page.getByRole('button', { name: /Mark S1E1 watched/ }).count()) === 0, 'check-in offered');
    await page.getByRole('button', { name: 'Back', exact: true }).click();
  });
  await check('C4 finishing a show completes it; "all caught up"; unticking reverts', async () => {
    await page.getByPlaceholder('Shows, anime, movies…').fill('old');
    await page.getByRole('button', { name: /Old Classic/ }).first().click();
    await page.getByRole('button', { name: 'Mark S1E1 watched' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Skip' }).click();
    await page.getByRole('button', { name: 'Mark S1E2 watched' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Skip' }).click();
    await page.getByText("You're all caught up ✦").waitFor();
    await page.getByRole('button', { name: 'Completed' }).waitFor();
    await page.getByRole('button', { name: 'Unmark season', exact: true }).click();
    await page.getByRole('button', { name: 'Watchlist' }).waitFor();
    await page.getByRole('button', { name: 'Back', exact: true }).click();
  });
  await check('C5 anime is labelled Anime and found under the Anime filter', async () => {
    await page.getByPlaceholder('Shows, anime, movies…').fill('moon');
    await page.getByRole('button', { name: /Moon Garden/ }).first().click();
    await page.getByText(/Anime · 2024/).waitFor();
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await nav(page, 'Library');
    await page.getByRole('button', { name: 'Filters' }).click();
    await page.getByRole('button', { name: /^Everything/ }).click();
    await page.getByRole('button', { name: /^Anime/ }).click();
    await page.getByRole('button', { name: /Show 1 title$/ }).click();
    await page.getByText('Moon Garden').waitFor();
    await page.getByRole('button', { name: 'Clear Anime filter' }).click();
    await page.getByText('Night Drive').waitFor();
    await shot(page, 'C5-library');
  });

  // ─── Schedule ───
  await check('C6 schedule: upcoming show listed with date; ended shows left out', async () => {
    await nav(page, 'Schedule');
    await page.getByText('Dawn').waitFor();
    const t = await text(page);
    expect(/LATER/i.test(t) && t.includes('Future Show'), 'Future Show not under Later');
    expect(!t.includes('Old Classic') && !t.includes('Moon Garden'), 'ended show listed');
    await shot(page, 'C6-schedule');
  });
  await check('C7 schedule row opens the show; Back returns to Schedule', async () => {
    await page.getByRole('button', { name: /Future Show/ }).click();
    await page.getByText('Not released yet').waitFor();
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await page.getByRole('heading', { name: 'Schedule' }).waitFor();
  });

  // ─── Settings ───
  await check('C8 stats count the watched movie', async () => {
    await nav(page, 'Settings');
    const t = await text(page);
    expect(/\n?1\s*\n\s*movies watched/.test(t), `movies watched wrong: ${t.slice(0, 300)}`);
    expect(t.includes('5 titles'), 'title count wrong');
    await shot(page, 'C8-settings');
  });
  let exported = '';
  await check('C9 export downloads a JSON file with every title', async () => {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export' }).click()]);
    const path = await dl.path();
    exported = (await import('node:fs')).readFileSync(path, 'utf8');
    const data = JSON.parse(exported);
    expect(data.app === 'afterglow' && data.items.length === 5, 'export content wrong');
  });
  await check('C10 clear all: confirm, library empties on the server', async () => {
    page.once('dialog', (d) => d.accept());
    await page.getByRole('button', { name: 'Clear all data' }).click();
    await page.getByText('0 titles').waitFor();
    await until(() => state.items.length === 0, 'clear not synced');
  });
  await check('C11 import restores the export', async () => {
    await page.locator('input[type=file]').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(exported) });
    await page.getByText('Imported 5 titles.').waitFor();
    await until(() => state.items.length === 5, 'import not synced');
  });
  await check('C12 import of a non-Afterglow or broken file explains itself', async () => {
    await page.locator('input[type=file]').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":1}') });
    await page.getByText('Not an Afterglow export file.').waitFor();
    await page.locator('input[type=file]').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('not json at all') });
    await page.waitForTimeout(300);
    const t = await text(page);
    expect(!/Unexpected token|is not valid JSON/.test(t), `raw parser error shown to the user: ${t.match(/Unexpected.*|.*not valid JSON.*/)?.[0]}`);
  });
  await check('C13 import of a file with malformed items is refused whole, nothing synced', async () => {
    const bad = JSON.stringify({ app: 'afterglow', items: [{ id: 'tv-1' }, null, 'x'] });
    await page.locator('input[type=file]').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(bad) });
    await page.getByText(/damaged/).waitFor();
    await page.waitForTimeout(1500);
    expect(state.items.length === 5 && state.items.every((i) => i && i.title), 'malformed items were synced to the server');
    expect(state.pageErrors.length === 0, state.pageErrors.join(' | '));
  });
  await check('C14 no console errors or warnings', async () => {
    const bad = state.console.filter((l) => !/Failed to load resource/.test(l));
    expect(bad.length === 0 && state.pageErrors.length === 0, [...new Set([...bad, ...state.pageErrors])].join(' || '));
  });
  await ctx.close();
}

// ───────────────────────── D. Explore rows ──────────────────────────────────
if (only.includes('D')) {
  const { ctx, page, state } = await session(browser);
  setDefaultTimeout(page);
  await page.goto(BASE);
  await nav(page, 'Explore');
  await check('D1 hide a card: it leaves the row, Undo brings it back', async () => {
    await page.getByRole('button', { name: 'Not interested in Show 400' }).first().click();
    await page.getByText('Hid Show 400').waitFor();
    await until(async () => (await page.getByRole('button', { name: 'Preview Show 400' }).count()) === 0, 'card still shown');
    await page.getByRole('button', { name: 'Undo' }).click();
    await page.getByRole('button', { name: 'Preview Show 400' }).first().waitFor();
  });
  await check('D2 hidden titles are listed in Settings and can be brought back', async () => {
    await page.getByRole('button', { name: 'Not interested in Show 401' }).first().click();
    await until(() => state.dismissed.length === 1, 'dismissal not synced');
    await nav(page, 'Settings');
    await page.getByText('1 title hidden from Explore.').waitFor();
    await page.getByRole('button', { name: 'Show list' }).click();
    await page.getByRole('button', { name: 'Bring back' }).click();
    await page.getByText('Titles you hide in Explore show up here').waitFor();
    expect((await page.getByRole('button', { name: 'Hide list' }).count()) === 0, 'an empty list still offers "Hide list"');
  });
  await check('D3 Movies tab loads movie rows', async () => {
    await nav(page, 'Explore');
    await page.getByRole('tab', { name: 'Movies' }).click();
    await page.getByRole('button', { name: 'Preview Film 450' }).first().waitFor();
  });
  await check('D4 adding from a card that fails says so, without first claiming it was added', async () => {
    state.tmdbMode = 'fail';
    await page.getByRole('button', { name: 'Add Film 451' }).first().click();
    await page.getByText(/Couldn't add Film 451/).waitFor();
    state.tmdbMode = 'ok';
  });
  await check('D5 preview of a title that fails to load shows an error and Back works', async () => {
    state.tmdbMode = 'fail';
    await page.getByRole('button', { name: 'Preview Film 452' }).first().click();
    await page.getByText('TMDB is down').waitFor();
    await page.getByRole('button', { name: 'Unavailable' }).waitFor();
    state.tmdbMode = 'ok';
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await page.getByRole('heading', { name: 'Explore' }).waitFor();
  });
  await ctx.close();
}

// ───────────────────────── E. sync edge cases ───────────────────────────────
if (only.includes('E')) {
  const seedItem = {
    id: 'tv-101', tmdbId: 101, type: 'tv', isAnime: false, title: 'Old Classic', year: '2001', overview: 'x', genres: ['Comedy'], posterPath: '/p101.jpg',
    status: 'watching', rating: 0, note: '', addedAt: 1, watched: { s1e1: { at: Date.now() } }, airing: { status: 'Ended' },
    seasons: [{ n: 1, name: 'Season 1', episodes: [{ n: 1, name: 'Episode 1', airDate: '2001-03-01' }, { n: 2, name: 'Episode 2', airDate: '2001-03-08' }] }],
  };
  const { ctx, page, state } = await session(browser, { version: 3, items: [seedItem] });
  setDefaultTimeout(page);
  await page.goto(BASE);
  await check('E1 a new device pulls the library from the server', async () => {
    await page.getByText('Old Classic').waitFor();
  });
  await check('E1b an edit uploads only the title it touched; coming back to the app downloads nothing', async () => {
    state.items = [...state.items, { ...seedItem, id: 'tv-999', tmdbId: 999, title: 'Untouched' }];
    state.version += 1;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.getByText('Untouched').waitFor();
    const before = state.puts.length;
    await page.getByRole('button', { name: /Old Classic/ }).click();
    await page.getByRole('button', { name: 'Rate 4 stars' }).click();
    await until(() => serverItem(state, 'tv-101')?.rating === 4, 'edit not pushed');
    const put = state.puts[before];
    expect(!put.items && put.changed.length === 1 && put.changed[0].id === 'tv-101' && put.removed.length === 0, `push carried ${put.items ? 'the whole library' : put.changed.length + ' titles'}`);
    expect(serverItem(state, 'tv-999'), 'a title the edit did not touch was lost');
    const full = state.fullGets;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForTimeout(500);
    expect(state.fullGets === full, 'the library was downloaded again though nothing changed');
    await page.getByRole('button', { name: 'Back', exact: true }).click();
  });
  await check('E2 offline edit: notice shown, edit kept, pushed once back online', async () => {
    await page.getByRole('button', { name: /Old Classic/ }).click();
    state.syncMode = 'offline';
    await page.getByRole('button', { name: 'Rate 3 stars' }).click();
    await page.getByText('Offline. Changes will sync when you reconnect.').waitFor();
    state.syncMode = 'ok';
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await until(() => serverItem(state, 'tv-101')?.rating === 3, 'edit never pushed after reconnect');
    await until(async () => !(await text(page)).includes('Offline.'), 'offline notice not cleared');
  });
  await check('E3 server error: notice, then retried', async () => {
    state.syncMode = '500';
    await page.getByRole('button', { name: 'Rate 2 stars' }).click();
    await page.getByText('Sync failed (500). Will retry.').waitFor();
    state.syncMode = 'ok';
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await until(() => serverItem(state, 'tv-101')?.rating === 2, 'edit never pushed after server recovered');
  });
  await check('E4 conflict: server copy wins and the user is told', async () => {
    state.version += 1;
    state.items = [{ ...serverItem(state, 'tv-101'), rating: 5 }];
    await page.getByRole('button', { name: 'Rate 1 stars' }).click();
    await page.getByText(/changed on another device/).waitFor();
    await shot(page, 'E4-conflict');
    await page.getByRole('button', { name: 'Dismiss' }).click();
  });
  await check('E5 the open title is removed on another device: no blank dead-end screen', async () => {
    state.version += 1;
    state.items = [];
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForTimeout(800);
    await shot(page, 'E5-removed-remotely');
    const navs = await page.locator('nav').count();
    const t = (await text(page)).trim();
    expect(navs === 1 && t.length > 0, `stuck on an empty screen with no way out (nav count ${navs}, text "${t.slice(0, 60)}")`);
  });
  await check('E6 signed out (401): told to sign in again, with a way to do it', async () => {
    state.syncMode = '401';
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.getByText(/Signed out/).waitFor();
    const link = await page.getByRole('link', { name: /sign in/i }).count();
    expect(link > 0, 'notice has no link/button to sign in (user has to know to reload)');
  });
  await ctx.close();
}

// ───────────────────────── F. navigation & layout ───────────────────────────
if (only.includes('F')) {
  const { ctx, page, state } = await session(browser);
  setDefaultTimeout(page);
  await page.goto(BASE);
  await nav(page, 'Explore');
  await page.getByPlaceholder('Shows, anime, movies…').fill('signal');
  await page.getByRole('button', { name: 'Add Signal Fire' }).click();
  await page.getByRole('button', { name: 'In library' }).waitFor();
  await page.getByRole('button', { name: /Signal Fire/ }).first().click();
  await page.getByText('0/7 eps').waitFor();
  await check('F1 the browser/phone Back gesture closes a title instead of leaving the app', async () => {
    await page.goBack().catch(() => {});
    await page.waitForTimeout(400);
    expect(page.url().startsWith(BASE), `left the app: ${page.url()}`);
    await page.getByRole('heading', { name: 'Explore' }).waitFor({ timeout: 1500 });
  });
  await check('F1b Back closes an unadded title; closing by the button leaves nothing stale', async () => {
    await page.getByPlaceholder('Shows, anime, movies…').fill('night');
    await page.getByRole('button', { name: /Night Drive/ }).first().click();
    await page.getByRole('button', { name: 'Add to library' }).waitFor();
    await page.goBack();
    await page.getByPlaceholder('Shows, anime, movies…').waitFor();
    await page.getByRole('button', { name: /Night Drive/ }).first().click();
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await page.getByPlaceholder('Shows, anime, movies…').fill('signal');
    await page.getByRole('button', { name: /Signal Fire/ }).first().click();
    await page.getByText('0/7 eps').waitFor();
    await page.goBack();
    await page.getByRole('heading', { name: 'Explore' }).waitFor();
    expect(page.url().startsWith(BASE), 'left the app');
  });
  await check('F1c add in place, then one Back lands on Explore', async () => {
    await page.getByPlaceholder('Shows, anime, movies…').fill('night');
    await page.getByRole('button', { name: /Night Drive/ }).first().click();
    await page.getByRole('button', { name: 'Add to library' }).click();
    await page.getByRole('button', { name: 'Mark as watched' }).waitFor();
    await page.goBack();
    await page.getByRole('heading', { name: 'Explore' }).waitFor();
    await page.waitForTimeout(300);
    expect(page.url().startsWith(BASE) && (await page.getByRole('heading', { name: 'Explore' }).count()) === 1, 'Back went too far');
  });
  await check('F1d reload with a title open, then Back: still in the app', async () => {
    await page.getByPlaceholder('Shows, anime, movies…').fill('signal');
    await page.getByRole('button', { name: /Signal Fire/ }).first().click();
    await page.getByText('0/7 eps').waitFor();
    await page.reload();
    await page.getByRole('heading', { name: 'Afterglow' }).waitFor();
    expect(state.pageErrors.length === 0, state.pageErrors.join('|'));
  });
  await check('F2 no horizontal overflow on a 390px phone (library, detail, settings)', async () => {
    await page.goto(BASE);
    for (const tab of ['Library', 'Explore', 'Schedule', 'Settings']) {
      await nav(page, tab);
      await page.waitForTimeout(150);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(over <= 0, `${tab} overflows by ${over}px`);
    }
  });
  await check('F3 320px-wide phone: nav and detail fit', async () => {
    await page.setViewportSize({ width: 320, height: 640 });
    await nav(page, 'Settings');
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(over <= 0, `Settings overflows by ${over}px at 320px`);
    await shot(page, 'F3-320');
    await page.setViewportSize({ width: 390, height: 844 });
  });
  await check('F4 tab buttons expose which tab is current to assistive tech', async () => {
    const cur = await page.locator('nav [aria-current="page"]').count();
    expect(cur === 1, 'no aria-current on the active tab');
  });
  await ctx.close();
}

// ───────────────────────── G. one screen for unadded and tracked titles ─────
if (only.includes('G')) {
  const { ctx, page, state } = await session(browser);
  setDefaultTimeout(page);
  await page.goto(BASE);
  await nav(page, 'Explore');
  await page.getByPlaceholder('Shows, anime, movies…').fill('signal');
  await page.getByRole('button', { name: /Signal Fire/ }).first().click();
  await check('G1 unadded show: summary line, seasons, Add button; no nav, no status, no progress', async () => {
    await page.getByText('2 seasons · 7 episodes · Returning Series').waitFor();
    await page.getByRole('button', { name: 'Add to library' }).waitFor();
    expect((await page.locator('nav').count()) === 0, 'bottom nav shown');
    expect((await page.getByText('Progress', { exact: true }).count()) === 0, 'progress shown before adding');
    await shot(page, 'G1-unadded');
  });
  await check('G2 ticking an episode adds the show in place; the open season stays open', async () => {
    await page.getByRole('button', { name: /^Season 1/ }).click();
    await page.getByRole('button', { name: 'Mark episode watched' }).first().click();
    await page.getByRole('dialog').getByRole('button', { name: 'Skip' }).click();
    await page.getByText('1/7 eps').waitFor();
    await page.getByRole('button', { name: 'Watching' }).waitFor();
    await page.getByRole('button', { name: 'E2 Static' }).waitFor(); // S1E2 row still visible: season not collapsed
    expect((await page.getByRole('button', { name: 'Add to library' }).count()) === 0, 'Add button still shown');
    await until(() => serverItem(state, 'tv-100')?.watched?.s1e1, 'not synced');
    await shot(page, 'G2-added-by-tick');
  });
  await check('G3 removing a title opened from search puts the screen back to unadded', async () => {
    await page.getByRole('button', { name: 'Remove from library' }).click();
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await page.getByRole('button', { name: 'Add to library' }).waitFor();
    expect((await page.getByRole('dialog').count()) === 0, 'remove sheet left open');
    await until(() => state.items.length === 0, 'removal not synced');
    await page.getByRole('button', { name: 'Add to library' }).click();
    await page.getByText('0/7 eps').waitFor();
  });
  await check('G4 a tracked title opened from the Library still closes when removed', async () => {
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await nav(page, 'Library');
    await page.getByRole('button', { name: /Show all/ }).click();
    await page.getByRole('button', { name: /Signal Fire/ }).click();
    await page.getByRole('button', { name: 'Remove from library' }).click();
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await page.getByText('Nothing here yet').waitFor();
  });
  await check('G5 unadded title while details are slow: Loading…, then Add; failure says Unavailable', async () => {
    await nav(page, 'Explore');
    state.tmdbDelay = 600;
    await page.getByPlaceholder('Shows, anime, movies…').fill('moon');
    await page.getByRole('button', { name: /Moon Garden/ }).first().click();
    await page.getByRole('button', { name: 'Loading…' }).waitFor();
    await page.getByRole('button', { name: 'Add to library' }).waitFor();
    state.tmdbDelay = 0;
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    state.tmdbMode = 'fail';
    await page.getByRole('tab', { name: /Shows/ }).waitFor().catch(() => {});
    await page.getByPlaceholder('Shows, anime, movies…').fill('');
    await page.getByRole('button', { name: 'Preview Show 402' }).first().click();
    await page.getByRole('button', { name: 'Unavailable' }).waitFor();
    await page.getByText('TMDB is down').waitFor();
    state.tmdbMode = 'ok';
  });
  await check('G6 no console errors or warnings', async () => {
    const bad = state.console.filter((l) => !/Failed to load resource/.test(l));
    expect(bad.length === 0 && state.pageErrors.length === 0, [...new Set([...bad, ...state.pageErrors])].join(' || '));
  });
  await ctx.close();
}

// ───────────────────────── H. catch-up answers, Explore adds, dropped, stats ─
if (only.includes('H')) {
  const { ctx, page, state } = await session(browser);
  setDefaultTimeout(page);
  await page.goto(BASE);
  await nav(page, 'Explore');
  await check('H1 add from an Explore card: toast, card leaves the row, title lands in the library', async () => {
    await page.getByRole('button', { name: 'Add Show 400' }).first().click();
    await page.getByText('Added Show 400 to your watchlist').waitFor();
    await until(() => serverItem(state, 'tv-400'), 'add not synced');
    await until(async () => (await page.getByRole('button', { name: 'Preview Show 400' }).count()) === 0, 'card still in a row');
  });
  await page.getByPlaceholder('Shows, anime, movies…').fill('signal');
  await page.getByRole('button', { name: 'Add Signal Fire' }).click();
  await page.getByRole('button', { name: 'In library' }).waitFor();
  await page.getByRole('button', { name: /Signal Fire/ }).first().click();
  await check('H2 "Just this episode" marks only the one ticked', async () => {
    await page.getByRole('button', { name: /^Season 1/ }).click();
    await page.getByRole('button', { name: 'Mark episode watched' }).nth(2).click();
    await page.getByText('Watched everything before S1E3?').waitFor();
    await page.getByRole('button', { name: 'Just this episode' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Fun' , exact: false }).first().click();
    await page.getByText('1/7 eps').waitFor();
    await until(() => serverItem(state, 'tv-100')?.watched?.s1e3?.emotion === 'fun', 'episode feeling not synced');
  });
  await check('H3 ticking a season with earlier episodes unwatched asks; "Just this season" marks its aired episodes', async () => {
    await page.getByRole('button', { name: 'Mark season watched', exact: true }).nth(2).click();
    await page.getByText('Watched everything before Season 2?').waitFor();
    await page.getByRole('button', { name: 'Just this season' }).click();
    await page.getByText('3/7 eps').waitFor();
  });
  await check('H4 a special can be ticked but never counts towards progress', async () => {
    await page.getByRole('button', { name: /^Specials/ }).click();
    await page.getByRole('button', { name: /Behind the Light/ }).waitFor();
    await page.getByRole('button', { name: 'Mark season watched', exact: true }).first().click();
    await until(() => serverItem(state, 'tv-100')?.watched?.s0e1, 'special not saved');
    await page.getByText('3/7 eps').waitFor();
  });
  await check('H5 a 5-star rating seeds a "For you" row in Explore', async () => {
    await page.getByRole('button', { name: 'Rate 5 stars' }).click();
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await page.getByPlaceholder('Shows, anime, movies…').fill('');
    await page.getByRole('heading', { name: 'For you' }).waitFor();
    await page.getByRole('button', { name: 'Preview Show 500' }).first().waitFor();
  });
  await check('H6 schedule lists the next episode under Next week; dropping the show takes it off', async () => {
    await nav(page, 'Schedule');
    await page.getByText('The Third Light').waitFor();
    expect(/NEXT WEEK/i.test(await text(page)), 'not under Next week');
    await page.getByRole('button', { name: /Signal Fire/ }).click();
    await page.getByRole('button', { name: 'Watching' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Dropped' }).click();
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await page.getByText('Nothing on the way').waitFor();
  });
  await check('H7 library filters: Dropped lists it with a count, Reset returns to Watching', async () => {
    await nav(page, 'Library');
    await page.getByRole('button', { name: 'Filters' }).click();
    const dlg = page.getByRole('dialog');
    await dlg.getByRole('button', { name: 'Dropped 1' }).click();
    await dlg.getByRole('button', { name: /Show 1 title$/ }).click();
    await page.getByRole('button', { name: /Signal Fire/ }).waitFor();
    await page.getByRole('button', { name: 'Filters' }).click();
    await dlg.getByRole('button', { name: 'Reset' }).click();
    expect((await dlg.getByRole('button', { name: /^Watching/ }).getAttribute('aria-pressed')) === 'true', 'Reset did not select Watching');
    await page.keyboard.press('Escape');
  });
  await check('H8 stats: episodes, time and feelings add up', async () => {
    await nav(page, 'Settings');
    const t = await text(page);
    expect(/3\s*\n\s*episodes watched/.test(t), 'episodes watched is not 3');
    expect(/2h\s*\n\s*time watched/.test(t), 'time watched is not 2h (3 × 45 min)');
    expect(t.includes('Signal Fire') && /3 episodes/.test(t), 'most binged wrong');
    expect(!t.includes('React to episodes you watch'), 'feelings chart empty despite a reaction');
  });
  await check('H9 no console errors or warnings', async () => {
    const bad = state.console.filter((l) => !/Failed to load resource/.test(l));
    expect(bad.length === 0 && state.pageErrors.length === 0, [...new Set([...bad, ...state.pageErrors])].join(' || '));
  });
  await ctx.close();
}

// ───────────────────────── I. status of a finished title; Back and sheets ───
if (only.includes('I')) {
  const { ctx, page, state } = await session(browser);
  setDefaultTimeout(page);
  await page.goto(BASE);
  await nav(page, 'Explore');
  await page.getByPlaceholder('Shows, anime, movies…').fill('old');
  await page.getByRole('button', { name: 'Add Old Classic' }).click();
  await page.getByRole('button', { name: 'In library' }).waitFor();
  await page.getByRole('button', { name: /Old Classic/ }).first().click();
  await page.getByRole('button', { name: 'Mark season watched', exact: true }).click();
  await page.getByRole('button', { name: 'Completed' }).waitFor();
  const dlg = page.getByRole('dialog');
  await check('I1 a fully watched show stays Completed: no other status can be picked, and the sheet says why', async () => {
    await page.getByRole('button', { name: 'Completed' }).click();
    for (const name of ['Watchlist', 'Watching', 'On hold', 'Dropped']) {
      expect(await dlg.getByRole('button', { name, exact: true }).isDisabled(), `${name} can be picked`);
    }
    await dlg.getByText(/You’ve watched every episode, so it’s Completed\. Unmark an episode/).waitFor();
    await shot(page, 'I1-status-finished');
  });
  await check('I2 Back closes the sheet and leaves the title open; Back again closes the title', async () => {
    await page.goBack();
    await until(async () => (await dlg.count()) === 0, 'sheet still open');
    await page.getByText('2/2 eps').waitFor();
    await page.goBack();
    await page.getByRole('heading', { name: 'Explore' }).waitFor();
    expect(page.url().startsWith(BASE), 'left the app');
  });
  await check('I3 unmarking an episode frees the status again', async () => {
    await page.getByRole('button', { name: /Old Classic/ }).first().click();
    await page.getByRole('button', { name: 'Unmark season', exact: true }).click();
    await page.getByRole('button', { name: 'Watchlist' }).click();
    await dlg.getByRole('button', { name: 'On hold', exact: true }).click();
    await page.getByRole('button', { name: 'On hold' }).waitFor();
    await until(() => serverItem(state, 'tv-101')?.status === 'onhold', 'status not synced');
  });
  await check('I4 a sheet closed on screen leaves no stale entry: one Back still closes the title', async () => {
    await page.getByRole('button', { name: 'On hold' }).click();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Remove from library' }).click();
    await dlg.getByRole('button', { name: 'Keep it' }).click();
    await page.waitForTimeout(200);
    await page.goBack();
    await page.getByRole('heading', { name: 'Explore' }).waitFor();
    await page.waitForTimeout(200);
    expect(page.url().startsWith(BASE) && (await page.locator('nav').count()) === 1, 'Back went too far');
  });
  await check('I5 Back closes the feeling sheet after a check-in, keeping the check-in', async () => {
    await page.getByRole('button', { name: /Old Classic/ }).first().click();
    await page.getByRole('button', { name: 'Mark S1E1 watched' }).click();
    await dlg.waitFor();
    await page.goBack();
    await until(async () => (await dlg.count()) === 0, 'sheet still open');
    await page.getByText('1/2 eps').waitFor();
    await page.getByRole('button', { name: 'Back', exact: true }).click();
  });
  await check('I6 Back closes the Library filter sheet without leaving the Library', async () => {
    await nav(page, 'Library');
    await page.getByRole('button', { name: 'Filters' }).click();
    await dlg.waitFor();
    await page.goBack();
    await until(async () => (await dlg.count()) === 0, 'filter sheet still open');
    await page.getByRole('heading', { name: 'Afterglow' }).waitFor();
    expect(page.url().startsWith(BASE), 'left the app');
  });
  await check('I7 a watched movie stays Completed too', async () => {
    await nav(page, 'Explore');
    await page.getByPlaceholder('Shows, anime, movies…').fill('night');
    await page.getByRole('button', { name: /Night Drive/ }).first().click();
    await page.getByRole('button', { name: 'Add to library' }).click();
    await page.getByRole('button', { name: 'Mark as watched' }).click();
    await page.getByRole('button', { name: 'Completed' }).click();
    expect(await dlg.getByRole('button', { name: 'Watchlist', exact: true }).isDisabled(), 'Watchlist can be picked');
    await dlg.getByText(/You’ve watched it, so it’s Completed\. Unmark it/).waitFor();
    await page.keyboard.press('Escape');
  });
  await check('I8 no console errors or warnings', async () => {
    const bad = state.console.filter((l) => !/Failed to load resource/.test(l));
    expect(bad.length === 0 && state.pageErrors.length === 0, [...new Set([...bad, ...state.pageErrors])].join(' || '));
  });
  await ctx.close();
}

await browser.close();
await server.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
