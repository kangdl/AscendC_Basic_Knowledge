import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const siteDirectory = fileURLToPath(new URL('../', import.meta.url));
const projectDirectory = fileURLToPath(new URL('../../../', import.meta.url));
const outputFile = join(projectDirectory, 'docs', 'search', 'baseline-old.json');
const content = JSON.parse(await readFile(join(siteDirectory, 'dist', 'content.json'), 'utf8'));
if (content.searchTerms) {
  throw new Error('当前 dist 已是新版语料；为避免覆盖独立基线，请勿在新构建上重跑旧版回放');
}
const { guides, book } = content;
const queries = JSON.parse(await readFile(join(projectDirectory, 'docs', 'search', 'queries.json'), 'utf8'));

// This intentionally reproduces the pre-search.js implementation from app.js.
const searchIndex = guides.flatMap((guide, index) => {
  const entry = book[index];
  return [
    {
      label: guide.title,
      href: '#' + guide.id,
      hint: guide.summary,
      text: guide.intro + ' ' + JSON.stringify(guide.table),
    },
    ...entry.sections.map((section) => ({
      label: section.title,
      href: '#' + guide.id + '/' + section.id,
      hint: guide.title,
      text: [section.searchText, guide.topics?.[section.id]].filter(Boolean).join(' '),
    })),
  ];
});

const validHashes = new Set(searchIndex.map((item) => item.href));
for (const testCase of queries) {
  for (const hash of testCase.anyOf) {
    if (!validHashes.has(hash)) throw new Error('验收集包含不存在的结果：' + hash);
  }
}

function oldSearch(query) {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return words.length ? searchIndex.map((item) => {
    const label = item.label.toLowerCase();
    const text = item.text.toLowerCase();
    const score = words.every((word) => label.includes(word) || text.includes(word)) ?
      1 + words.filter((word) => label.includes(word)).length : 0;
    return { item, score };
  }).filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 12)
    .map(({ item }) => item) : [];
}

const results = queries.map((testCase) => {
  const matches = oldSearch(testCase.query);
  const firstRelevantRank = matches.findIndex((item) => testCase.anyOf.includes(item.href)) + 1 || null;
  return {
    group: testCase.group,
    query: testCase.query,
    expected: testCase.anyOf,
    k: testCase.k,
    top3: matches.slice(0, 3).map(({ href, label }) => ({ hash: href, title: label })),
    firstRelevantRank,
    top3Passed: firstRelevantRank !== null && firstRelevantRank <= 3,
    kPassed: firstRelevantRank !== null && firstRelevantRank <= testCase.k,
    mrrAt3: firstRelevantRank !== null && firstRelevantRank <= 3 ? 1 / firstRelevantRank : 0,
  };
});

const metrics = {
  queries: results.length,
  top3Passed: results.filter((result) => result.top3Passed).length,
  kPassed: results.filter((result) => result.kPassed).length,
  k1Passed: results.filter((result) => result.k === 1 && result.kPassed).length,
  k1Total: results.filter((result) => result.k === 1).length,
  mrrAt3: results.reduce((sum, result) => sum + result.mrrAt3, 0) / results.length,
  groups: Object.fromEntries([...new Set(results.map((result) => result.group))].map((group) => {
    const inGroup = results.filter((result) => result.group === group);
    return [group, {
      queries: inGroup.length,
      top3Passed: inGroup.filter((result) => result.top3Passed).length,
      kPassed: inGroup.filter((result) => result.kPassed).length,
      mrrAt3: inGroup.reduce((sum, result) => sum + result.mrrAt3, 0) / inGroup.length,
    }];
  })),
};

const snapshot = {
  algorithm: 'pre-search.js substring AND',
  capturedAtCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: projectDirectory, encoding: 'utf8' }).trim(),
  corpus: {
    chapters: guides.length,
    sections: book.reduce((sum, entry) => sum + entry.sections.length, 0),
    records: searchIndex.length,
    searchTextCharacters: searchIndex.reduce((sum, item) => sum + item.text.length, 0),
  },
  metrics,
  results,
};

await writeFile(outputFile, JSON.stringify(snapshot, null, 2) + '\n');
console.log('旧版基线已保存：' + outputFile);
console.log('前三 ' + metrics.top3Passed + '/' + metrics.queries +
  '，按 k ' + metrics.kPassed + '/' + metrics.queries +
  '，MRR@3 ' + metrics.mrrAt3.toFixed(3) + '。');
