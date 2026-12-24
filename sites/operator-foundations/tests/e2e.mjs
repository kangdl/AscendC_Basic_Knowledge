import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const siteDirectory = fileURLToPath(new URL('../', import.meta.url));
const projectDirectory = fileURLToPath(new URL('../../../', import.meta.url));
const screenshotDirectory = join(projectDirectory, 'docs', 'search', 'screenshots');
const reportFile = join(projectDirectory, 'docs', 'search', 'browser-results.json');
const port = 8791;
const baseUrl = 'http://127.0.0.1:' + port + '/AscendC_Basic_Knowledge/';
await mkdir(screenshotDirectory, { recursive: true });

const server = spawn(process.execPath, ['preview.mjs', String(port)], {
  cwd: siteDirectory,
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});
let serverOutput = '';
server.stdout.on('data', (chunk) => { serverOutput += chunk; });
server.stderr.on('data', (chunk) => { serverOutput += chunk; });
await new Promise((resolve, reject) => {
  const timeout = setTimeout(() => reject(new Error('预览服务器启动超时：' + serverOutput)), 10000);
  const check = () => {
    if (serverOutput.includes(baseUrl)) {
      clearTimeout(timeout);
      resolve();
    } else if (server.exitCode !== null) {
      clearTimeout(timeout);
      reject(new Error('预览服务器启动失败：' + serverOutput));
    } else {
      setTimeout(check, 50);
    }
  };
  check();
});

let browser;
try {
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1365, height: 900 } });
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  const requests = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('request', (request) => requests.push(request.url()));
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.locator('main .home').waitFor();
  const dialog = page.locator('#search-dialog');
  const input = page.locator('#search-input');

  async function openSearch() {
    if (!(await dialog.evaluate((node) => node.open))) {
      await page.locator('[data-search]').click();
      await dialog.waitFor({ state: 'visible' });
    }
    await input.focus();
  }

  async function runQuery(query, expectResults = true) {
    await openSearch();
    await input.fill(query);
    if (expectResults) await page.locator('.search-result').first().waitFor();
    else await page.locator('.search-empty-title').waitFor();
  }

  async function visibleHashes(limit = 6) {
    return page.locator('.search-result').evaluateAll((links, count) =>
      links.slice(0, count).map((link) => link.getAttribute('href')), limit);
  }

  async function displayedTotal() {
    const label = await page.locator('.results-label').first().textContent();
    return Number(label.match(/(\d+)\s+条/)?.[1] ?? 0);
  }

  async function displayedCounts(target = page) {
    const label = await target.locator('.results-label').first().textContent();
    let match = label.match(/找到\s+(\d+)\s+条完整匹配，另有\s+(\d+)\s+条相关内容/);
    if (match) return { complete: Number(match[1]), partial: Number(match[2]) };
    match = label.match(/未找到完整匹配，以下\s+(\d+)\s+条仅匹配部分关键词/);
    if (match) return { complete: 0, partial: Number(match[1]) };
    match = label.match(/找到\s+(\d+)\s+条匹配/);
    if (match) return { complete: Number(match[1]), partial: 0 };
    throw new Error('无法解析结果计数：' + label);
  }

  async function expandedGroupCounts() {
    await expandAllResults();
    return page.locator('.search-result').evaluateAll((links) => {
      const hashes = new Set(links.map((link) => link.getAttribute('href')));
      return {
        complete: links.filter((link) => link.dataset.resultGroup !== 'partial').length,
        partial: links.filter((link) => link.dataset.resultGroup === 'partial').length,
        unique: hashes.size,
      };
    });
  }

  async function expandAllResults(target = page) {
    while (await target.locator('[data-more-results]').count()) {
      const before = await target.locator('.search-result').count();
      await target.locator('[data-more-results]').click();
      await target.waitForFunction((count) => document.querySelectorAll('.search-result').length > count, before);
    }
    return target.locator('.search-result').count();
  }

  // The divider appears with the first visible partial result, never before it.
  async function checkVisibleGroups(target, counts) {
    const { sequence, unique } = await target.locator('.result-section-label, .search-result').evaluateAll(nodes => ({
      sequence: nodes.map(node => node.dataset.resultGroup ?? 'divider'),
      unique: new Set(nodes.filter(node => node.matches('a')).map(node => node.hash)).size,
    }));
    const total = counts.complete + counts.partial;
    assert.ok(unique > 0 && unique <= total);
    const expected = Array.from({ length: unique }, (_, i) => i < counts.complete ? 'complete' : 'partial');
    if (unique > counts.complete) expected.splice(counts.complete, 0, 'divider');
    assert.deepEqual(sequence.map(group => ['navigation', 'exact', 'recommended'].includes(group) ?
      'complete' : group), expected);
    if (!(await target.locator('[data-more-results]').count())) assert.equal(unique, total);
  }

  async function landmarkInfo(targetPage = page) {
    await targetPage.waitForFunction(() => Boolean(document.querySelector('[data-search-landmark]')));
    return targetPage.locator('[data-search-landmark]').evaluate((node) => ({
      tag: node.tagName,
      id: node.id,
      text: node.textContent.trim().slice(0, 220),
      activeId: document.activeElement?.id ?? '',
      activeTag: document.activeElement?.tagName ?? '',
      rect: {
        top: node.getBoundingClientRect().top,
        bottom: node.getBoundingClientRect().bottom,
      },
    }));
  }

  async function waitForStableLanding(targetPage = page) {
    await targetPage.waitForFunction(() => document.querySelector('main')?.dataset.searchLandingState === 'pending');
    await targetPage.waitForFunction(() => document.querySelector('main')?.dataset.searchLandingState === 'stable');
  }

  async function visibleNeedleRect(needle, targetPage = page) {
    return targetPage.evaluate((value) => {
      const root = document.querySelector('[data-search-landmark]');
      if (!root) return null;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const nodes = [];
      let text = '';
      let node;
      while ((node = walker.nextNode())) {
        nodes.push({ node, start: text.length });
        text += node.data;
      }
      const start = text.toLowerCase().indexOf(value.toLowerCase());
      if (start === -1) return null;
      const end = start + value.length;
      let startNode;
      let endNode;
      let startOffset;
      let endOffset;
      for (const entry of nodes) {
        const nodeEnd = entry.start + entry.node.data.length;
        if (!startNode && start >= entry.start && start < nodeEnd) {
          startNode = entry.node;
          startOffset = start - entry.start;
        }
        if (end > entry.start && end <= nodeEnd) {
          endNode = entry.node;
          endOffset = end - entry.start;
          break;
        }
      }
      if (!startNode || !endNode) return null;
      const range = document.createRange();
      range.setStart(startNode, startOffset);
      range.setEnd(endNode, endOffset);
      const rect = range.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom, height: rect.height };
    }, needle);
  }

  await page.keyboard.press('Control+K');
  await dialog.waitFor({ state: 'visible' });
  assert.equal(await dialog.evaluate((node) => node.open), true);
  await page.keyboard.press('Escape');

  await openSearch();
  const firstShortcut = page.locator('.shortcut-result').first();
  const shortcutHash = await firstShortcut.getAttribute('href');
  await firstShortcut.click();
  await dialog.waitFor({ state: 'hidden' });
  await page.waitForFunction((hash) => location.hash === hash, shortcutHash);
  await openSearch();
  await page.locator('.shortcut-result').first().focus();
  await page.keyboard.press('Enter');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => location.hash), shortcutHash);
  await openSearch();
  await page.locator('.query-chip').first().click();
  assert.equal(await dialog.evaluate((node) => node.open), true);
  assert.ok((await input.inputValue()).length > 0);
  await page.keyboard.press('Escape');

  await runQuery('UB');
  const ubHashes = await visibleHashes(6);
  assert.ok(ubHashes.slice(0, 3).some((hash) =>
    ['#ascendc/s-4.2.1', '#transformer/s-2.5.2'].includes(hash)));
  assert.match(await page.locator('.search-result-snippet').first().textContent(), /Unified Buffer/);
  await page.screenshot({ path: join(screenshotDirectory, 'desktop-ub-results.png') });

  await input.fill('A2 UB 大小');
  await page.locator('.search-result').first().waitFor();
  const a2Snippet = await page.locator('.search-result-snippet').first().textContent();
  assert.match(a2Snippet, /192\s*Ki?B/i);
  assert.doesNotMatch(a2Snippet, /GPU|Shared Memory/i);

  await input.fill('Cube');
  await page.locator('.search-result').first().waitFor();
  assert.ok(!(await visibleHashes(3)).includes('#ascendc/s-4.2.1'));

  await input.fill('A5的UB有多大');
  await page.locator('.search-result').first().waitFor();
  assert.ok(['#architecture/s-5.5.5', '#architecture/s-5.6.1', '#tiling/s-7.2.1']
    .includes((await visibleHashes(1))[0]));

  await input.fill('没有NPU怎么做性能采集');
  await page.locator('.search-result').first().waitFor();
  assert.equal((await visibleHashes(1))[0], '#tools/s-9.2.2.3');

  await input.fill('没有NPU怎么采集');
  await page.locator('.search-result').first().waitFor();
  assert.equal((await visibleHashes(1))[0], '#tools/s-9.2.2.3');
  await input.fill('有 NPU 怎么上板采集');
  await page.locator('.search-result').first().waitFor();
  assert.equal((await visibleHashes(1))[0], '#tools/s-9.2.2.2');

  await input.fill('A2 UB');
  await page.locator('.search-result').first().waitFor();
  assert.ok(['#architecture/s-5.3.3', '#architecture/s-5.6.1'].includes((await visibleHashes(1))[0]));

  for (const query of ['910B2', '910b2']) {
    await input.fill(query);
    await page.locator('.search-result').first().waitFor();
    assert.notEqual((await visibleHashes(1))[0], '#models/s-1.3.1', query);
    assert.match(await page.locator('.search-result-snippet').first().textContent(), /910B2/i);
  }
  await input.fill('32');
  await page.locator('.search-result').first().waitFor();
  assert.ok(await displayedTotal() > 0);
  await input.fill('192KB');
  await page.locator('.search-result').first().waitFor();
  const compactUnitTotal = await displayedTotal();
  await input.fill('192 KB');
  await page.locator('.search-result').first().waitFor();
  assert.equal(await displayedTotal(), compactUnitTotal);
  await page.screenshot({ path: join(screenshotDirectory, 'desktop-numeric-model.png') });

  for (const query of [
    '不上板怎么采集性能',
    '不需要NPU怎么采集性能',
    '不用NPU怎么采集',
    '不使用NPU怎么采集',
    '没NPU怎么采集',
    '没卡怎么采集',
    '没有板卡怎么采集',
    '非NPU怎么采集',
    '非 NPU 怎么采集',
    '非昇腾卡怎么采集',
    '有 NPU 但不想上板',
  ]) {
    await input.fill(query);
    await page.locator('.search-result').first().waitFor();
    assert.equal((await visibleHashes(1))[0], '#tools/s-9.2.2.3', query);
  }
  await page.screenshot({ path: join(screenshotDirectory, 'desktop-negation.png') });
  await input.fill('没有报错，怎么上板采集');
  await page.locator('.search-result').first().waitFor();
  assert.equal((await visibleHashes(1))[0], '#tools/s-9.2.2.2');
  for (const query of ['没有卡顿怎么上板采集', '没有设备报错怎么上板采集', '设备故障怎么上板采集']) {
    await input.fill(query);
    await page.locator('.search-result, .search-empty-title').first().waitFor();
    assert.notEqual((await visibleHashes(1))[0], '#tools/s-9.2.2.3', query);
  }
  await page.screenshot({ path: join(screenshotDirectory, 'desktop-negation-boundary.png') });
  for (const [query, expected] of [
    ['无需NPU怎么采集性能', '#tools/s-9.2.2.3'],
    ['NPU不可用怎么采集性能', '#tools/s-9.2.2.3'],
    ['没有可用的NPU怎么采集性能', '#tools/s-9.2.2.3'],
    ['NPU坏了怎么做性能分析', '#tools/s-9.2.2.3'],
    ['没办法上板怎么采集性能', '#tools/s-9.2.2.3'],
    ['NPU 没有故障，怎么上板采集性能', '#tools/s-9.2.2.2'],
    ['没有 NPU 报错，怎么上板采集', '#tools/s-9.2.2.2'],
    ['没有板卡故障怎么上板采集', '#tools/s-9.2.2.2'],
  ]) {
    await input.fill(query);
    assert.equal((await visibleHashes(1))[0], expected, query);
  }

  await input.fill('UB bank 冲突');
  await page.locator('.search-result').first().waitFor();
  assert.ok(['#architecture/s-5.3.3', '#architecture/s-5.5.5'].includes((await visibleHashes(1))[0]));
  await input.fill('A5 UB GetCoreMemSize');
  await page.locator('.search-result').first().waitFor();
  assert.ok(['#architecture/s-5.7.2', '#architecture/s-5.2.2']
    .includes((await visibleHashes(1))[0]));

  for (const query of ['2201', '32B', '容量']) {
    await input.fill(query);
    await page.locator('.search-result').first().waitFor();
    assert.ok((await page.locator('.search-result').count()) > 0, query);
  }

  await input.fill('2.1');
  await page.locator('.search-result').first().waitFor();
  assert.ok((await visibleHashes(3)).filter((hash) =>
    ['#transformer/s-2.1', '#math/s-2.1'].includes(hash)).length === 2);

  await input.fill('２．５．４');
  await page.locator('.search-result').first().waitFor();
  assert.equal((await visibleHashes(1))[0], '#transformer/s-2.5.4');
  assert.ok((await page.locator('.search-result mark').first().textContent()).includes('2.5.4'));

  await input.fill('__NO_MATCH_987654__');
  await page.locator('.search-empty-title').waitFor();
  assert.equal(await page.locator('.search-result').count(), 0);

  await input.fill('basex');
  await page.locator('.search-empty-title').waitFor();
  const ambiguousHint = await page.locator('.search-hint', { hasText: '可能的拼写' }).textContent();
  assert.match(ambiguousHint, /basem/);
  assert.match(ambiguousHint, /basen/);
  assert.equal(await page.locator('.search-correction').count(), 0);
  await page.screenshot({ path: join(screenshotDirectory, 'desktop-ambiguous-spelling.png') });

  await input.fill('kernal');
  await page.locator('.search-result').first().waitFor();
  assert.equal(await page.locator('.search-correction').count(), 1);
  assert.equal(await page.locator('.search-hint', { hasText: '可能的拼写' }).count(), 0);
  await input.fill('kernal basex');
  await page.locator('.search-result, .search-empty-title').first().waitFor();
  assert.equal(await page.locator('.search-correction').count(), 1);
  assert.equal(await page.locator('.search-hint', { hasText: '可能的拼写' }).count(), 1);
  assert.match(await page.locator('.search-correction').textContent(), /kernel/);
  assert.match(await page.locator('.search-hint', { hasText: '可能的拼写' }).textContent(), /basem.*basen/);
  await page.screenshot({ path: join(screenshotDirectory, 'desktop-combined-spelling.png') });
  await input.fill('softmx kernal basex');
  const changes = await page.locator('.search-correction').textContent();
  for (const word of ['softmx', 'softmax', 'kernal', 'kernel']) assert.ok(changes.includes(word), word);
  assert.match(await page.locator('.search-hint', { hasText: '可能的拼写' }).textContent(), /basem.*basen/);
  await page.locator('[data-use-original]').click();
  assert.equal(await input.inputValue(), 'softmx kernal basex');
  assert.equal(await page.locator('.search-correction').count(), 0);
  assert.equal(await page.locator('.search-empty-title').count(), 1);

  await input.fill('UB AscendC::DataCopyPadd');
  await page.locator('.search-result').first().waitFor();
  assert.match(await page.locator('.results-label').first().textContent(), /未找到完整匹配/);
  assert.match(await page.locator('.partial-result-hint').textContent(), /DataCopyPadd/);
  assert.equal(await page.locator('.result-section-label').count(), 1);
  assert.equal(await page.locator('.result-match', { hasText: '重点推荐' }).count(), 0);
  const typoCounts = await displayedCounts();
  assert.equal(typoCounts.complete, 0);
  assert.ok(typoCounts.partial > 0);
  const typoExpanded = await expandedGroupCounts();
  assert.equal(typoExpanded.complete, typoCounts.complete);
  assert.equal(typoExpanded.partial, typoCounts.partial);
  assert.equal(typoExpanded.unique, typoCounts.complete + typoCounts.partial);
  await page.screenshot({ path: join(screenshotDirectory, 'desktop-partial-results.png') });

  for (const query of ['DataCopyPad msOpProf', 'TQue 910B2']) {
    await input.fill(query);
    await page.locator('.search-result').first().waitFor();
    const counts = await displayedCounts();
    await checkVisibleGroups(page, counts);
    assert.equal(await page.locator('.partial-result-hint').count(), counts.complete ? 0 : 1, query);
    await expandAllResults();
    await checkVisibleGroups(page, counts);
  }

  await input.fill('UB AscendC::DataCopyPad');
  await page.locator('.search-result').first().waitFor();
  assert.equal((await visibleHashes(1))[0], '#ascendc/s-4.5.2');
  const correctCounts = await displayedCounts();
  await checkVisibleGroups(page, correctCounts);
  assert.ok(correctCounts.complete >= 1);
  const correctExpanded = await expandedGroupCounts();
  await checkVisibleGroups(page, correctCounts);
  assert.equal(correctExpanded.complete, correctCounts.complete);
  assert.equal(correctExpanded.partial, correctCounts.partial);
  assert.equal(correctExpanded.unique, correctCounts.complete + correctCounts.partial);

  // Exercise both sides of the initial page boundary with a local in-memory corpus.
  const growth = await context.newPage();
  await growth.route('**/content.json', async route => {
    const original = await route.fetch();
    const data = await original.json();
    const allSections = data.book.flatMap(chapter => chapter.sections);
    const lesson = allSections.find(section => section.id === 's-4.5.2');
    const extra = '用 msOpProf 采集 DataCopyPad 的搬运性能，对比 910B2 上的 TQue 配置。';
    const start = lesson.searchText.length + 2;
    lesson.searchText += '\n\n' + extra;
    lesson.searchSegments.push({ kind: 'paragraph', start, end: lesson.searchText.length });
    lesson.html += '<p>' + extra + '</p>';
    const sections = allSections.filter(section => section !== lesson).slice(0, 8);
    for (const [i, section] of sections.entries()) {
      const text = i < 6 ? 'fixturealpha fixturebeta' : 'fixturealpha fixturegamma';
      section.searchText = text;
      section.searchSegments = [{ kind: 'paragraph', start: 0, end: text.length }];
    }
    await route.fulfill({ response: original, json: data });
  });
  await growth.goto(baseUrl);
  await growth.locator('[data-search]').click();
  const growthInput = growth.locator('#search-input');
  for (const query of ['DataCopyPad msOpProf', 'TQue 910B2']) {
    await growthInput.fill(query);
    const counts = await displayedCounts(growth);
    assert.ok(counts.complete > 0, query);
    assert.equal(await growth.locator('.partial-result-hint').count(), 0);
    await checkVisibleGroups(growth, counts);
    await expandAllResults(growth);
    await checkVisibleGroups(growth, counts);
    const added = growth.locator('.search-result[href="#ascendc/s-4.5.2"]');
    assert.equal(await added.count(), 1);
    assert.notEqual(await added.getAttribute('data-result-group'), 'partial');
  }
  const fixtureCounts = { complete: 6, partial: 2 };
  await growthInput.fill('fixturebeta fixturegamma');
  const hint = await growth.locator('.partial-result-hint').textContent();
  assert.match(hint, /未找到同时满足全部条件的结果/);
  assert.doesNotMatch(hint, /以下结果仅匹配 fixture/);
  await checkVisibleGroups(growth, { complete: 0, partial: 8 });
  await growth.screenshot({ path: join(screenshotDirectory, 'desktop-mixed-partial.png') });
  await growthInput.fill('fixturealpha fixturebeta');
  assert.equal(await growth.locator('.results-label').first().textContent(), '找到 6 条完整匹配，另有 2 条相关内容');
  assert.equal(await growth.locator('.search-result').count(), 6);
  await checkVisibleGroups(growth, fixtureCounts);
  await growth.locator('[data-more-results]').click();
  await checkVisibleGroups(growth, fixtureCounts);
  await growthInput.focus();
  // Keep a pointer over the scrolling list. Keyboard selection must survive
  // the browser's synthesized pointerover events after layout and scroll.
  const hovered = growth.locator('.search-result').nth(2);
  await hovered.hover();
  assert.equal(await growthInput.getAttribute('aria-activedescendant'), await hovered.getAttribute('id'));
  await growthInput.press('Home');
  for (let index = 0; index <= fixtureCounts.complete; index++) {
    if (index) await growthInput.press('ArrowDown');
    await growth.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await growthInput.getAttribute('aria-activedescendant'), 'search-option-' + index);
  }
  const activeOptionId = await growthInput.getAttribute('aria-activedescendant');
  assert.equal(await growth.locator('#' + activeOptionId).getAttribute('data-result-group'), 'partial');
  await growthInput.press('ArrowUp');
  const previousOptionId = await growthInput.getAttribute('aria-activedescendant');
  assert.notEqual(await growth.locator('#' + previousOptionId).getAttribute('data-result-group'), 'partial');
  const partialTarget = growth.locator('#' + activeOptionId);
  const partialTargetHash = await partialTarget.getAttribute('href');
  await partialTarget.focus();
  await growth.keyboard.press('Enter');
  await growth.waitForFunction((hash) => location.hash === hash, partialTargetHash);
  await growth.close();

  for (const query of ['msOpProf 命令', 'msOpGen 参数']) {
    await input.fill(query);
    const counts = await displayedCounts();
    await checkVisibleGroups(page, counts);
    await expandAllResults();
    await checkVisibleGroups(page, counts);
  }

  await input.fill('msOpProf');
  await page.locator('.search-result').first().waitFor();
  assert.equal(await page.locator('.partial-result-hint').count(), 0);
  const msCounts = await displayedCounts();
  assert.ok(msCounts.complete > 0);
  assert.equal(msCounts.partial, 0);
  const msExpanded = await expandedGroupCounts();
  assert.equal(msExpanded.complete, msCounts.complete);
  assert.equal(msExpanded.partial, 0);
  assert.equal(msExpanded.unique, msCounts.complete);

  await input.fill('msOpProf 仿真');
  const groupedCounts = await displayedCounts();
  assert.ok(groupedCounts.complete > 0);
  await expandAllResults();
  await checkVisibleGroups(page, groupedCounts);
  await page.locator('#search-results').evaluate(node => { node.scrollTop = 0; });
  await page.screenshot({ path: join(screenshotDirectory, 'desktop-grouped-results.png') });
  await openSearch();

  await input.fill('<img src=x onerror=window.__searchXss=1>');
  await page.locator('.search-empty-title, .search-result').first().waitFor();
  assert.equal(await page.locator('#search-results img').count(), 0);
  assert.equal(await page.evaluate(() => window.__searchXss), undefined);

  await input.fill('softmx 数值稳定');
  await page.locator('.search-result').first().waitFor();
  assert.match(await page.locator('.search-correction').textContent(), /softmax/);
  await page.locator('[data-use-original]').click();
  assert.equal(await page.locator('.search-correction').count(), 0);

  await input.fill('triton');
  await page.locator('.search-result').first().waitFor();
  assert.equal(await page.locator('.search-correction').count(), 0);
  await input.fill('kernal');
  await page.locator('.search-result').first().waitFor();
  assert.match(await page.locator('.search-correction').textContent(), /kernel/);
  for (const query of ['til', 'Til', 'TIL', 'tili', 'Tili', 'TILIN', 'tilin', 'tiling', 'til?', 'Tili，']) {
    await input.fill(query);
    await page.locator('.search-result').first().waitFor();
    assert.equal(await page.locator('.search-correction').count(), 0, query);
    assert.ok(await page.locator('.search-result mark').count() > 0, query + ' should highlight a prefix');
  }
  await page.screenshot({ path: join(screenshotDirectory, 'desktop-prefix-results.png') });
  for (const name of ['get_device_properties', 'make_tensor_descriptor', 'get_active_torch_device',
    'program_id', 'block_size', 'tl.program_id', 'AscendC::DataCopyPad']) {
    await input.fill(name);
    await input.press('Backspace');
    assert.equal(await page.locator('.search-correction').count(), 0, name);
    const marks = await page.locator('.search-result mark').allTextContents();
    assert.ok(marks.some(text => text.toLowerCase().includes(name.toLowerCase())), name);
  }
  for (const sequence of [
    ['regis', 'regist', 'registe', 'register'],
    ['FlashAtt', 'flashatt', 'FlashAttention'],
    ['DataCopyPa', 'DataCopyPad'],
    ['GetCoreMem', 'GetCoreMemSize'],
  ]) {
    for (const query of sequence) {
      await input.fill(query);
      await page.locator('.search-result').first().waitFor();
      assert.ok(await page.locator('.search-result mark').count() > 0, query + ' should be visibly completed');
      assert.equal(await page.locator('.search-correction').count(), 0, query);
    }
  }
  for (const completed of ['GetTilingData', 'AddCustomTilingData', 'TQue', 'MultiCoreMatmulTiling', 'LoadDataWithTranspose']) {
    await input.fill(completed);
    await page.locator('.search-result').first().waitFor();
    while ((await input.inputValue()).length > 3) {
      await input.press('Backspace');
      await page.locator('.search-result').first().waitFor();
      assert.equal(await page.locator('.search-correction').count(), 0, await input.inputValue());
    }
  }
  await page.screenshot({ path: join(screenshotDirectory, 'desktop-backspace-prefix.png') });
  await input.fill('TQu');
  await page.locator('.search-result').first().waitFor();
  await page.screenshot({ path: join(screenshotDirectory, 'desktop-low-frequency-prefix.png') });
  for (const query of ['DataCopyPad', 'datacopypad']) {
    await input.fill(query);
    await page.locator('.search-result').first().waitFor();
    const snippet = await page.locator('.search-result-snippet').first().textContent();
    assert.match(snippet, /DataCopyPad/, query);
    assert.doesNotMatch(snippet, /DataCopyPadExtParams/, query);
  }
  await page.screenshot({ path: join(screenshotDirectory, 'desktop-prefix-code.png') });

  await input.fill('msOpProf');
  await page.locator('.search-result').first().waitFor();
  const msOpProfTotal = await displayedTotal();
  assert.equal(await expandAllResults(), msOpProfTotal);
  assert.equal(await page.locator('.search-result').count(), msOpProfTotal);
  assert.equal(new Set(await page.locator('.search-result').evaluateAll((links) =>
    links.map((link) => link.getAttribute('href')))).size, msOpProfTotal);
  const lastMsOpProf = page.locator('.search-result').last();
  const lastMsOpProfHash = await lastMsOpProf.getAttribute('href');
  await lastMsOpProf.click();
  await page.waitForFunction((hash) => location.hash === hash, lastMsOpProfHash);

  await openSearch();
  await input.fill('UB');
  await page.locator('.search-result').first().waitFor();
  const ubExpandedTotal = await displayedTotal();
  assert.equal(await expandAllResults(), ubExpandedTotal);
  assert.equal(new Set(await page.locator('.search-result').evaluateAll((links) =>
    links.map((link) => link.getAttribute('href')))).size, ubExpandedTotal);
  await page.screenshot({ path: join(screenshotDirectory, 'desktop-expanded-results.png') });
  const finalUb = page.locator('.search-result').last();
  const finalUbHash = await finalUb.getAttribute('href');
  await finalUb.click();
  await page.waitForFunction((hash) => location.hash === hash, finalUbHash);

  await openSearch();
  await input.fill('Tiling');
  await page.locator('.search-result').first().waitFor();
  const beforeMoreHashes = await visibleHashes(6);
  const scrollBeforeMore = await page.locator('#search-results').evaluate((node) => {
    node.scrollTop = Math.max(0, node.scrollHeight - node.clientHeight - 40);
    return node.scrollTop;
  });
  await page.locator('[data-more-results]').evaluate((button) => button.click());
  await page.waitForFunction((count) => document.querySelectorAll('.search-result').length > count, 6);
  assert.deepEqual(await visibleHashes(6), beforeMoreHashes);
  const scrollAfterMore = await page.locator('#search-results').evaluate((node) => node.scrollTop);
  assert.ok(Math.abs(scrollAfterMore - scrollBeforeMore) <= 2, 'expanding should preserve result scroll');
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.ok(Math.abs(await page.locator('#search-results').evaluate(node => node.scrollTop) - scrollBeforeMore) <= 2);

  await page.keyboard.press('Escape');
  assert.equal(await dialog.evaluate((node) => node.open), false);

  await page.evaluate(() => { location.hash = '#overview'; });
  await openSearch();
  const hashBeforeComposition = await page.evaluate(() => location.hash);
  await input.evaluate((node) => {
    node.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: 'u' }));
    node.value = 'UB';
    node.dispatchEvent(new InputEvent('input', { bubbles: true, data: 'UB', inputType: 'insertCompositionText' }));
    node.dispatchEvent(new KeyboardEvent('keydown', {
      bubbles: true,
      key: 'Enter',
      isComposing: true,
    }));
  });
  await page.waitForTimeout(80);
  assert.equal(await dialog.evaluate((node) => node.open), true);
  assert.equal(await page.evaluate(() => location.hash), hashBeforeComposition);
  await input.evaluate((node) => {
    node.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'UB' }));
  });
  await page.locator('.search-result').first().waitFor();
  assert.equal(await dialog.evaluate((node) => node.open), true);
  await page.keyboard.press('Escape');

  await openSearch();
  await input.fill('msOpProf');
  await page.locator('.search-result').first().waitFor();
  const msOpProfTarget = await page.locator('.search-result').first().getAttribute('href');
  await page.locator('.search-result').first().click();
  await page.waitForFunction((hash) => location.hash === hash, msOpProfTarget);
  await waitForStableLanding();
  const msOpProfLandmark = await landmarkInfo();
  assert.notEqual(msOpProfLandmark.tag, 'ARTICLE');
  assert.match(msOpProfLandmark.text, /msOpProf/);

  for (const query of ['UB GetCoreMemSize', 'UB GETCOREMEMSIZE', 'UB getcorememsize']) {
    await openSearch();
    await input.fill(query);
    await page.locator('.search-result').first().waitFor();
    assert.equal(await page.locator('.search-result').first().getAttribute('href'), '#architecture/s-5.7.2');
    assert.match(await page.locator('.search-result-snippet').first().textContent(), /GetCoreMemSize/i);
    await page.locator('.search-result').first().click();
    await page.waitForFunction(() => location.hash === '#architecture/s-5.7.2');
    await waitForStableLanding();
    const apiLandmark = await landmarkInfo();
    assert.match(apiLandmark.text, /GetCoreMemSize/i);
    const apiRect = await visibleNeedleRect('GetCoreMemSize');
    assert.ok(apiRect && apiRect.top >= 68 && apiRect.bottom <= 900, query);
  }
  await page.screenshot({ path: join(screenshotDirectory, 'desktop-api-landing.png') });

  for (const [query, expected] of [
    ['tl.load mask', '#triton/s-3.3.4'], ['softmx', '#transformer/s-2.2.4'],
  ]) {
    await runQuery(query);
    assert.equal((await visibleHashes(1))[0], expected, query);
    await input.press('Enter');
    await page.waitForFunction(hash => location.hash === hash, expected);
    await waitForStableLanding();
    assert.equal(await page.locator('[data-search-landmark]').count(), 1);
  }
  await runQuery('A5 BT 容量');
  assert.equal((await displayedCounts()).complete, 0);
  assert.equal(await page.locator('.search-result:not([data-result-group="partial"])').count(), 0);
  await runQuery('A5 的 SSBuffer 有多大');
  const ssResult = page.locator('.search-result').first();
  assert.match(await ssResult.locator('.search-result-snippet').textContent(), /SSBuffer.*3 KB/);
  await ssResult.click();
  await waitForStableLanding();
  const ssRect = await visibleNeedleRect('3 KB');
  assert.ok(ssRect && ssRect.top >= 68 && ssRect.bottom <= 900);
  assert.equal(await page.locator('main a[href$="/GetSsbufBaseAddr.md"]').count(), 1);
  await page.screenshot({ path: join(screenshotDirectory, 'desktop-ssbuffer-source.png') });

  for (const [query, needle] of [
    ['A5 SSBuffer 非 MIX 容量', '每核 1 KB'], ['A5 HBM 容量', '144 GB'],
    ['UB setflag', 'SetFlag'], ['UB getcurnpuarch', 'GetCurNpuArch'],
    ['UB tpipe', 'TPipe'], ['UB tbuf', 'TBuf'], ['UB ssbuffer', 'SSBuffer'],
    ['NPU getcorememsize', 'GetCoreMemSize'], ['UB addcustomtilingdata', 'AddCustomTilingData'],
    ['A5 L2 容量', '128 MB'], ['A3 L2 容量', '未公开'], ['A5 L1 容量', '512 KB'],
    ['A5 L2 CACHE 容量', '128 MB'], ['A3 L2 每个 Die 容量', '未公开'],
    ['A5芯片的L1容量', '512 KB'], ['A5 UB 可用容量', '248 KB'],
    ['A3和A5 L2容量', '未公开'], ['A5 每核 UB 容量', '256 KiB'],
  ]) {
    await runQuery(query);
    const first = page.locator('.search-result').first();
    assert.ok((await first.locator('.search-result-snippet').textContent()).includes(needle), query);
    await first.click();
    await waitForStableLanding();
    const rect = await visibleNeedleRect(needle);
    assert.ok(rect && rect.top >= 68 && rect.bottom <= 900, query + ' ' + JSON.stringify(rect));
    assert.ok(await page.locator('[data-search-landmark]').evaluate(el => el === document.activeElement), query);
    if (query.includes('容量') && query !== 'A5 每核 UB 容量') {
      assert.ok((await page.locator('[data-search-cell]').textContent()).includes(needle), query);
      if (query === 'A3 L2 容量') await page.screenshot({ path: join(screenshotDirectory, 'desktop-unknown-capacity.png') });
    }
  }

  for (const query of ['910B2 UB 容量', '910B2 UB 多少']) {
    await openSearch();
    await input.fill(query);
    await page.locator('.search-result').first().waitFor();
    const targetHash = await page.locator('.search-result').first().getAttribute('href');
    assert.ok(['#transformer/s-2.5.2', '#tiling/s-7.2.1'].includes(targetHash), query);
    const snippet = await page.locator('.search-result-snippet').first().textContent();
    assert.match(snippet, /910B2/i);
    assert.match(snippet, /UB/i);
    const capacity = snippet.match(/192\s*Ki?B/i)?.[0];
    assert.ok(capacity, query);
    await page.locator('.search-result').first().click();
    await page.waitForFunction((hash) => location.hash === hash, targetHash);
    await waitForStableLanding();
    const modelRect = await visibleNeedleRect('910B2');
    const capacityRect = await visibleNeedleRect(capacity);
    assert.ok(modelRect && modelRect.top >= 68 && modelRect.bottom <= 900, query);
    assert.ok(capacityRect && capacityRect.top >= 68 && capacityRect.bottom <= 900, query);
  }
  await page.screenshot({ path: join(screenshotDirectory, 'desktop-model-capacity.png') });

  await openSearch();
  await input.fill('A3 UB');
  await page.locator('.search-result').first().waitFor();
  const a3Snippet = await page.locator('.search-result-snippet').first().textContent();
  assert.match(a3Snippet, /A2\/A3|A3/);
  assert.match(a3Snippet, /192\s*Ki?B/i);

  await openSearch();
  await input.fill('7.1');
  await page.locator('.search-result').first().waitFor();
  await page.locator('.search-result').first().click();
  await page.waitForFunction(() => location.hash === '#tiling/s-7.1');
  await waitForStableLanding();
  const navigationLandmark = await landmarkInfo();
  assert.equal(navigationLandmark.tag, 'H1');
  assert.equal(navigationLandmark.id, 's-7.1');
  assert.equal(navigationLandmark.activeId, 's-7.1');

  await openSearch();
  await input.fill('libruntime_camodel.so');
  await page.locator('.search-result').first().waitFor();
  await page.locator('.search-result').first().click();
  await page.waitForFunction(() => location.hash === '#tools/s-9.2.2.3');
  await waitForStableLanding();
  const anchorLandmark = await landmarkInfo();
  assert.ok(['P', 'LI'].includes(anchorLandmark.tag));
  assert.match(anchorLandmark.text, /libruntime_camodel\.so/i);

  await openSearch();
  await input.fill('ai_core-Ascend910_9362');
  await page.locator('.search-result').first().waitFor();
  await page.locator('.search-result').first().click();
  await page.waitForFunction(() => location.hash === '#tools/s-9.1.3.2');
  await waitForStableLanding();
  const fifthLevelLandmark = await landmarkInfo();
  assert.equal(fifthLevelLandmark.tag, 'P');
  assert.match(fifthLevelLandmark.text, /ai_core-Ascend910_9362/);

  for (const [query, hash, evidence] of [
    ['dav_1001', '#tools/s-9.2.2.3', /dav_1001/],
    ['Quantization', '#quantization/s-6.3.1', /(?:仿射量化|quantization)/i],
  ]) {
    await openSearch();
    await input.fill(query);
    await page.locator('.search-result').first().waitFor();
    await page.locator('.search-result').first().click();
    await page.waitForFunction((expected) => location.hash === expected, hash);
    await waitForStableLanding();
    const landmark = await landmarkInfo();
    assert.ok(['P', 'LI'].includes(landmark.tag), query);
    assert.match(landmark.text, evidence, query);
    assert.ok(landmark.rect.top >= 68 && landmark.rect.top < 900, query + ' landing must be readable');
    assert.equal(landmark.activeTag, landmark.tag, query);
  }
  await page.screenshot({ path: join(screenshotDirectory, 'desktop-readable-landing.png') });

  await openSearch();
  await input.fill('9.2.2.3');
  await page.locator('.search-result').first().waitFor();
  assert.ok(await input.getAttribute('aria-activedescendant'));
  await input.press('ArrowDown');
  assert.ok((await input.getAttribute('aria-activedescendant')).startsWith('search-option-'));
  await input.press('ArrowUp');
  await input.press('Enter');
  await page.waitForFunction(() => location.hash === '#tools/s-9.2.2.3');
  await waitForStableLanding();
  await page.locator('[id="s-9.2.2.3"]').waitFor({ state: 'visible' });
  const firstAnchorScroll = await page.evaluate(() => scrollY);
  assert.ok(firstAnchorScroll > 0);

  await page.evaluate(() => scrollTo(0, 0));
  await runQuery('9.2.2.3');
  await input.press('Enter');
  await page.waitForFunction(() => document.querySelector('main')?.dataset.searchLandingState === 'pending');
  await waitForStableLanding();
  assert.equal(await page.evaluate(() => location.hash), '#tools/s-9.2.2.3');
  assert.ok(await page.evaluate(() => scrollY) > 0, 'same-hash search should scroll again');

  await page.evaluate(() => { location.hash = '#overview'; });
  await page.waitForFunction(() => location.hash === '#overview');
  await runQuery('9.1.3.2');
  await input.press('Enter');
  await page.waitForFunction(() => location.hash === '#tools/s-9.1.3.2');
  await waitForStableLanding();
  const fifthLevel = page.locator('[id="s-9.1.3.2"]');
  await fifthLevel.waitFor({ state: 'visible' });
  const fifthLevelRect = await fifthLevel.boundingBox();
  assert.ok(fifthLevelRect && fifthLevelRect.y >= 0 && fifthLevelRect.y < 900);
  await page.screenshot({ path: join(screenshotDirectory, 'desktop-five-level-anchor.png') });

  const delayedContext = await browser.newContext({ viewport: { width: 1365, height: 900 } });
  const delayedPage = await delayedContext.newPage();
  const delayedErrors = [];
  delayedPage.on('pageerror', (error) => delayedErrors.push(error.message));
  await delayedPage.route('**/resources/**/*.html', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    await route.continue();
  });
  await delayedPage.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await delayedPage.locator('main .home').waitFor();
  async function focusSnapshot() {
    return delayedPage.evaluate(() => ({
      tag: document.activeElement?.tagName ?? '',
      id: document.activeElement?.id ?? '',
      text: document.activeElement?.textContent?.trim().slice(0, 80) ?? '',
    }));
  }
  async function assertFocusCancellation(query, key) {
    await delayedPage.locator('[data-search]').click();
    await delayedPage.locator('#search-input').fill(query);
    await delayedPage.locator('.search-result').first().waitFor();
    await delayedPage.locator('.search-result').first().click();
    await delayedPage.waitForFunction(() => document.querySelector('main')?.dataset.searchLandingState === 'pending');
    await delayedPage.locator('[data-search-landmark]').waitFor();
    await delayedPage.keyboard.press(key);
    await delayedPage.waitForTimeout(80);
    const movedFocus = await focusSnapshot();
    await delayedPage.waitForTimeout(1400);
    assert.deepEqual(await focusSnapshot(), movedFocus, key + ' focus must not be stolen during delayed layout');
    assert.equal(await delayedPage.evaluate(() =>
      document.querySelector('main')?.dataset.searchLandingState), 'cancelled');
    await delayedPage.evaluate(() => { location.hash = '#overview'; });
    await delayedPage.waitForFunction(() => location.hash === '#overview');
  }

  await assertFocusCancellation('A5的UB有多大', 'Tab');
  await assertFocusCancellation('Quantization', 'Shift+Tab');
  for (const key of ['ArrowDown', 'ArrowUp']) {
    await delayedPage.locator('[data-search]').click();
    await delayedPage.locator('#search-input').fill('A5的UB有多大');
    await delayedPage.locator('.search-result').first().click();
    await delayedPage.waitForSelector('main[data-search-landing-state="pending"] [data-search-landmark]');
    const top = () => delayedPage.locator('[data-search-landmark]').evaluate(el => el.getBoundingClientRect().top);
    await delayedPage.waitForTimeout(150);
    const placeholders = await delayedPage.locator('.resource-embed iframe').evaluateAll(frames =>
      frames.filter(frame => frame.contentDocument.URL === 'about:blank').map(frame => frame.style.height));
    assert.ok(placeholders.length > 0 && placeholders.every(height => height === ''),
      'unloaded frames must not resize themselves: ' + JSON.stringify(placeholders));
    assert.equal(await delayedPage.locator('main').getAttribute('data-search-landing-state'), 'pending');
    const before = await top();
    for (let i = 0; i < 10; i++) {
      await delayedPage.keyboard.press(key);
      // Let each native scroll start before the next press.
      await delayedPage.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
    }
    await delayedPage.waitForTimeout(300);
    assert.equal(await delayedPage.locator('main').getAttribute('data-search-landing-state'), 'cancelled');
    const after = await top();
    assert.ok((after - before) * (key === 'ArrowDown' ? -1 : 1) > 120,
      JSON.stringify({ key, before, after, focus: await focusSnapshot() }));
    await delayedPage.evaluate(() => { location.hash = '#overview'; });
    await delayedPage.locator('main .home').waitFor();
  }

  async function searchOnDelayedPage(query) {
    if (!(await delayedPage.locator('#search-dialog').evaluate((node) => node.open))) {
      await delayedPage.locator('[data-search]').click();
    }
    await delayedPage.locator('#search-input').fill(query);
    await delayedPage.locator('.search-result').first().waitFor();
    const hash = await delayedPage.locator('.search-result').first().getAttribute('href');
    await delayedPage.locator('.search-result').first().click();
    await delayedPage.waitForFunction((expected) => location.hash === expected, hash);
    await waitForStableLanding(delayedPage);
    return hash;
  }

  const delayedHash = await searchOnDelayedPage('A5的UB有多大');
  const loaded = await delayedPage.locator('.resource-embed iframe').evaluateAll(frames => frames.map(frame =>
    frame.contentDocument.URL !== 'about:blank' && frame.contentDocument.readyState === 'complete' &&
    frame.style.height !== '' && frame.clientHeight >= frame.contentDocument.body.scrollHeight));
  assert.ok(loaded.length > 0 && loaded.every(Boolean), 'all delayed diagrams must finish sizing');
  const delayedRect = await visibleNeedleRect('A5 UB', delayedPage);
  assert.ok(delayedRect && delayedRect.top >= 68 && delayedRect.bottom <= 900,
    'first cross-page landing must remain visible after delayed attachments load');
  assert.ok(delayedHash.startsWith('#architecture/s-5.5'));
  await delayedPage.screenshot({ path: join(screenshotDirectory, 'desktop-delayed-layout-landing.png') });

  await delayedPage.evaluate(() => scrollTo(0, 0));
  await searchOnDelayedPage('A5的UB有多大');
  const repeatedRect = await visibleNeedleRect('A5 UB', delayedPage);
  assert.ok(repeatedRect && repeatedRect.top >= 68 && repeatedRect.bottom <= 900,
    'same-hash landing must be corrected again');

  await delayedPage.evaluate(() => { location.hash = '#overview'; });
  await delayedPage.waitForFunction(() => location.hash === '#overview');
  await searchOnDelayedPage('Quantization');
  assert.match((await landmarkInfo(delayedPage)).text, /(?:仿射量化|quantization)/i);

  await delayedPage.evaluate(() => { location.hash = '#overview'; });
  await delayedPage.waitForFunction(() => location.hash === '#overview');
  await delayedPage.locator('[data-search]').click();
  await delayedPage.locator('#search-input').fill('A5的UB有多大');
  await delayedPage.locator('.search-result').first().waitFor();
  await delayedPage.locator('.search-result').first().click();
  await delayedPage.waitForFunction(() => document.querySelector('main')?.dataset.searchLandingState === 'pending');
  await delayedPage.locator('[data-search]').click();
  await delayedPage.locator('#search-input').fill('Quantization');
  await delayedPage.locator('.search-result').first().waitFor();
  await delayedPage.locator('.search-result').first().click();
  await waitForStableLanding(delayedPage);
  assert.match((await landmarkInfo(delayedPage)).text, /(?:仿射量化|quantization)/i);

  await delayedPage.evaluate(() => { location.hash = '#overview'; });
  await delayedPage.waitForFunction(() => location.hash === '#overview');
  await delayedPage.locator('[data-search]').click();
  await delayedPage.locator('#search-input').fill('A5的UB有多大');
  await delayedPage.locator('.search-result').first().waitFor();
  await delayedPage.locator('.search-result').first().click();
  await delayedPage.waitForFunction(() => document.querySelector('main')?.dataset.searchLandingState === 'pending');
  await delayedPage.mouse.wheel(0, 240);
  await delayedPage.waitForFunction(() => document.querySelector('main')?.dataset.searchLandingState === 'cancelled');
  assert.deepEqual(delayedErrors, []);
  await delayedContext.close();

  requests.length = 0;
  await openSearch();
  for (const query of ['UB', 'A5的UB有多大', 'Tiling', 'softmx 数值稳定', '没有NPU怎么做性能采集']) {
    await input.fill(query);
    await page.locator('.search-result, .search-empty-title').first().waitFor();
  }
  await page.waitForTimeout(100);
  assert.equal(requests.length, 0, 'typing and ranking must not issue network requests');

  await page.keyboard.press('Escape');
  await context.setOffline(true);
  await runQuery('尾块怎么处理');
  assert.ok((await visibleHashes(3)).some((hash) =>
    ['#tiling/s-7.3.3', '#ascendc/s-4.5.2', '#tiling/s-7.4.6'].includes(hash)));
  await page.screenshot({ path: join(screenshotDirectory, 'desktop-offline-results.png') });
  await page.keyboard.press('Escape');
  await context.setOffline(false);

  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
  });
  const mobile = await mobileContext.newPage();
  const mobileErrors = [];
  mobile.on('pageerror', (error) => mobileErrors.push(error.message));
  await mobile.goto(baseUrl, { waitUntil: 'networkidle' });
  await mobile.locator('main .home').waitFor();
  await mobile.locator('[data-search]').click();
  await mobile.locator('#search-dialog').waitFor({ state: 'visible' });
  const mobileShortcut = mobile.locator('.shortcut-result').first();
  const mobileShortcutHash = await mobileShortcut.getAttribute('href');
  await mobileShortcut.tap();
  await mobile.locator('#search-dialog').waitFor({ state: 'hidden' });
  await mobile.waitForFunction((hash) => location.hash === hash, mobileShortcutHash);
  await mobile.locator('[data-search]').click();
  const mobileInput = mobile.locator('#search-input');
  await mobileInput.fill('A5的UB有多大');
  await mobile.locator('.search-result').first().waitFor();
  assert.ok(['#architecture/s-5.5.5', '#architecture/s-5.6.1', '#tiling/s-7.2.1'].includes(
    await mobile.locator('.search-result').first().getAttribute('href')));
  await mobile.screenshot({ path: join(screenshotDirectory, 'mobile-results.png') });

  await mobileInput.fill('Quantization');
  await mobile.locator('.search-result').first().waitFor();
  await mobile.locator('.search-result').first().click();
  await mobile.waitForFunction(() => location.hash === '#quantization/s-6.3.1');
  await waitForStableLanding(mobile);
  const mobileLanding = await landmarkInfo(mobile);
  assert.ok(['P', 'LI'].includes(mobileLanding.tag));
  assert.match(mobileLanding.text, /(?:仿射量化|quantization)/i);
  assert.ok(mobileLanding.rect.top >= 59 && mobileLanding.rect.top < 844);
  assert.equal(mobileLanding.activeTag, mobileLanding.tag);
  await mobile.screenshot({ path: join(screenshotDirectory, 'mobile-readable-landing.png') });
  await mobile.locator('[data-search]').click();
  await mobile.locator('#search-dialog').waitFor({ state: 'visible' });

  const paintTimings = await mobile.evaluate(async () => {
    const field = document.querySelector('#search-input');
    const queries = ['UB', 'Tiling', 'Attention', 'A5的UB有多大', '没有NPU怎么做性能采集',
      '尾块怎么处理', 'softmx 数值稳定', '2.1', 'Unified Buffer', '量化 零点'];
    const timings = [];
    for (const query of queries) {
      const start = performance.now();
      field.value = query;
      field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: query }));
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      timings.push(performance.now() - start);
    }
    return timings;
  });
  await mobileInput.fill('__NO_MATCH_987654__');
  await mobile.locator('.search-empty-title').waitFor();
  await mobile.screenshot({ path: join(screenshotDirectory, 'mobile-zero-results.png') });
  await mobileInput.fill('UB AscendC::DataCopyPadd');
  await mobile.locator('.search-result').first().waitFor();
  assert.match(await mobile.locator('.partial-result-hint').textContent(), /DataCopyPadd/);
  await mobile.screenshot({ path: join(screenshotDirectory, 'mobile-partial-results.png') });
  await mobileInput.fill('A5芯片的L2 CACHE 容量');
  await mobile.locator('.search-result').first().click();
  await waitForStableLanding(mobile);
  const cell = mobile.locator('[data-search-cell]');
  assert.match(await cell.textContent(), /128 MB/);
  const bounds = await cell.boundingBox();
  assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390 && bounds.y >= 59 && bounds.y < 844);
  await mobile.screenshot({ path: join(screenshotDirectory, 'mobile-capacity-cell.png') });

  paintTimings.sort((left, right) => left - right);
  const paintP95 = paintTimings[Math.floor(paintTimings.length * 0.95)];
  assert.ok(paintP95 <= 100, 'input-to-paint P95 should be <= 100 ms, got ' + paintP95.toFixed(2));
  assert.deepEqual(consoleErrors, []);
  assert.deepEqual(pageErrors, []);
  assert.deepEqual(mobileErrors, []);
  await mobileContext.close();
  await context.close();

  const report = {
    browser: 'Chromium ' + browser.version(),
    baseUrl,
    viewports: {
      desktop: { width: 1365, height: 900 },
      mobile: { width: 390, height: 844, deviceScaleFactor: 2, emulated: true },
    },
    assertions: {
      w01CapacityEvidenceAndMissingData: 'passed',
      w02FirstHitAndKeyboardLanding: 'passed',
      w03SSBufferSourceAndMode: 'passed',
      v01AvailabilityAndFaults: 'passed',
      v02CapacityAndComparisonLanding: 'passed',
      v03UppercasePhraseAndMobileCell: 'passed',
      v04LessonGrowthAndMixedGroups: 'passed',
      v05QualifiedAndSnakeCaseBackspace: 'passed',
      v06AcronymLedLanding: 'passed',
      stationaryPointerKeyboardSelection: 'passed',
      delayedIframeSizing: 'passed',
      u01DeviceState: 'passed',
      u02CompleteBeforePartial: 'passed',
      u03ModelColumnAndMobileCell: 'passed',
      u04DynamicDivider: 'passed',
      u05LongApiPrefixes: 'passed',
      u06ApiLanding: 'passed',
      u07ArrowScrollCancellation: 'passed',
      u08MultipleCorrections: 'passed',
      r01FullResultsExpanded: 'passed',
      r01StableExpansionOrder: 'passed',
      r02NumericAndModelQueries: 'passed',
      r03DevicePolarityAndApiConstraints: 'passed',
      r04HeadingAndParagraphLanding: 'passed',
      r05CorrectionAndOriginalRestore: 'passed',
      r06ContinuousPrefixHighlight: 'passed',
      r07SpecificTopicBeatsRecommendation: 'passed',
      r08ShortcutClosesDialog: 'passed',
      r10IntentAwareSnippet: 'passed',
      s01CompleteModelAndUnitSpans: 'passed',
      s02ShortActionNegation: 'passed',
      s03PageBodyLanding: 'passed',
      s04DelayedLayoutLanding: 'passed',
      s05AmbiguousZeroResultHint: 'passed',
      s06CamelCasePrefixContinuity: 'passed',
      s07ApiEvidenceSnippetAndLanding: 'passed',
      s10CompletePartialGrouping: 'passed',
      t01SemanticDeviceNegation: 'passed',
      t01UnrelatedNegationBoundary: 'passed',
      t02CompletePrefixGrouping: 'passed',
      t03ModelCapacityEvidence: 'passed',
      t04DynamicResultCounts: 'passed',
      t05LowFrequencyApiPrefix: 'passed',
      t05BackspacePrefixContinuity: 'passed',
      t06CaseInsensitiveApiEvidence: 'passed',
      t07DelayedFocusCancellation: 'passed',
      t08CombinedSpellingHints: 'passed',
      t10MixedPartialSummary: 'passed',
      ubShortIdentifier: 'passed',
      cubeFalseMatch: 'passed',
      modelAndNegation: 'passed',
      duplicateNumber: 'passed',
      fullWidthNormalization: 'passed',
      unknownQuery: 'passed',
      safeHighlight: 'passed',
      inputMethodEnterGuard: 'passed',
      keyboardNavigation: 'passed',
      sameHashRescroll: 'passed',
      fifthLevelAnchor: 'passed',
      offlineSearch: 'passed',
      queryNetworkRequests: requests.length,
    },
    inputToPaintMilliseconds: {
      samples: paintTimings.length,
      p50: paintTimings[Math.floor(paintTimings.length * 0.5)],
      p95: paintP95,
      max: paintTimings.at(-1),
    },
    delayedFocusCancellation: {
      attachmentDelayMilliseconds: 1200,
      tabFocusStable: 'passed',
      shiftTabFocusStable: 'passed',
      controllerStateAfterDelay: 'cancelled',
    },
    consoleErrors,
    pageErrors,
    mobileErrors,
    screenshots: [
      'docs/search/screenshots/desktop-ssbuffer-source.png',
      'docs/search/screenshots/desktop-ub-results.png',
      'docs/search/screenshots/desktop-numeric-model.png',
      'docs/search/screenshots/desktop-negation.png',
      'docs/search/screenshots/desktop-negation-boundary.png',
      'docs/search/screenshots/desktop-prefix-results.png',
      'docs/search/screenshots/desktop-prefix-code.png',
      'docs/search/screenshots/desktop-low-frequency-prefix.png',
      'docs/search/screenshots/desktop-backspace-prefix.png',
      'docs/search/screenshots/desktop-expanded-results.png',
      'docs/search/screenshots/desktop-grouped-results.png',
      'docs/search/screenshots/desktop-readable-landing.png',
      'docs/search/screenshots/desktop-delayed-layout-landing.png',
      'docs/search/screenshots/desktop-api-landing.png',
      'docs/search/screenshots/desktop-model-capacity.png',
      'docs/search/screenshots/desktop-unknown-capacity.png',
      'docs/search/screenshots/mobile-capacity-cell.png',
      'docs/search/screenshots/desktop-ambiguous-spelling.png',
      'docs/search/screenshots/desktop-combined-spelling.png',
      'docs/search/screenshots/desktop-partial-results.png',
      'docs/search/screenshots/desktop-mixed-partial.png',
      'docs/search/screenshots/desktop-five-level-anchor.png',
      'docs/search/screenshots/desktop-offline-results.png',
      'docs/search/screenshots/mobile-results.png',
      'docs/search/screenshots/mobile-readable-landing.png',
      'docs/search/screenshots/mobile-zero-results.png',
      'docs/search/screenshots/mobile-partial-results.png',
    ],
    limitation: '390×844 为 Chromium 设备模拟；附件延迟来自 Playwright 网络拦截，不等同于真机触控、系统输入法或真实网络。',
  };
  await writeFile(reportFile, JSON.stringify(report, null, 2) + '\n');
  console.log('Playwright 通过，输入到绘制 P95 ' + paintP95.toFixed(2) + ' ms，查询期网络请求 ' +
    requests.length + ' 条。');
  console.log('截图与报告已写入 docs/search/。');
} finally {
  await browser?.close();
  if (server.exitCode === null) {
    server.kill();
    await new Promise((resolve) => server.once('exit', resolve));
  }
}
