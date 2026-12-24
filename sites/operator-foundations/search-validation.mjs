function fail(scope, message) {
  throw new Error(scope + '：' + message);
}

export function validatePageStructure(pages) {
  if (!Array.isArray(pages) || !pages.length) fail('教材结构', '没有章节');
  const chapterTitles = new Set();
  for (const page of pages) {
    if (!page?.title || chapterTitles.has(page.title)) {
      fail('教材结构', '章节标题为空或重复：' + (page?.title ?? ''));
    }
    chapterTitles.add(page.title);
    if (!Array.isArray(page.sections)) fail('教材结构', page.title + ' 的 sections 不是数组');
    const byId = new Map();
    for (const section of page.sections) {
      if (!/^s-\d+(?:\.\d+)*$/.test(section.id ?? '')) {
        fail('教材结构', page.title + ' 的小节编号无效：' + (section.id ?? ''));
      }
      if (byId.has(section.id)) fail('教材结构', page.title + ' 存在重复小节：' + section.id);
      if (section.parentId) {
        const parent = byId.get(section.parentId);
        if (!parent) fail('教材结构', section.id + ' 的父节点不存在或尚未出现');
        if (parent.level >= section.level) fail('教材结构', section.id + ' 的标题层级不高于父节点');
      }
      byId.set(section.id, section);
    }
  }
}

export function applyContentStatus(bookData) {
  for (const entry of bookData) {
    const children = new Map();
    for (const section of entry.sections ?? []) {
      if (!section.parentId) continue;
      children.set(section.parentId, (children.get(section.parentId) ?? 0) + 1);
    }
    for (const section of entry.sections ?? []) {
      const hasOwnText = Boolean(section.searchText);
      const hasChildren = (children.get(section.id) ?? 0) > 0;
      section.contentStatus = hasOwnText ? 'content' : hasChildren ? 'directory' : 'outline';
    }
  }
}

export function formatTableRow(headers, cells, delimiter = '：', separator = '；') {
  return headers.map((header, index) => header + delimiter + (cells[index] ?? '')).join(separator);
}

export function deriveSourceCorpus(source, volumeHeading = '第二卷 算子基础知识') {
  const expected = [];
  let started = false;
  let fenced = false;
  let chapter;
  let ancestors = [];
  for (const line of String(source ?? '').split(/\r?\n/)) {
    if (/^\s*```/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    if (!started) {
      if (line.trim() === '# ' + volumeHeading) started = true;
      continue;
    }
    if (/^#\s+/.test(line)) break;
    const heading = line.match(/^(#{2,6})\s+(.+)$/);
    if (!heading) continue;
    const level = heading[1].length;
    const title = heading[2].trim();
    if (level === 2) {
      chapter = { title, sections: [] };
      expected.push(chapter);
      ancestors = [];
      continue;
    }
    if (!chapter) continue;
    const number = title.match(/^\d+(?:\.\d+)*/)?.[0];
    while (ancestors.at(-1)?.level >= level) ancestors.pop();
    const section = {
      id: 's-' + number,
      level,
      parentId: ancestors.at(-1)?.id ?? null,
    };
    ancestors.push(section);
    chapter.sections.push(section);
  }
  if (!started) fail('教材完整性', '未找到# ' + volumeHeading);
  return expected;
}

export function deriveGuideRoutes(markdown) {
  const routes = [];
  const ids = new Set();
  const sourceTitles = new Set();
  for (const chapter of String(markdown ?? '').trim().replace(/\r\n/g, '\n').split(/^## /m).slice(1)) {
    const [metadata] = chapter.trim().split(/^### /m);
    const [title, ...fields] = metadata.trim().split('\n');
    const meta = new Map();
    for (const line of fields) {
      const match = line.match(/^- (路由|原稿章节)：(.+)$/);
      if (match) meta.set(match[1], match[2].trim());
    }
    const id = meta.get('路由');
    const sourceTitle = meta.get('原稿章节');
    if (!id || !sourceTitle || ids.has(id) || sourceTitles.has(sourceTitle)) {
      fail('guides.md 完整性', '路由或原稿章节为空、重复：' + title);
    }
    ids.add(id);
    sourceTitles.add(sourceTitle);
    routes.push({ title: title.trim(), id, sourceTitle });
  }
  return routes;
}

export function validateCorpusIntegrity(source, bookData, guidesData, guideMarkdown) {
  const expected = deriveSourceCorpus(source);
  const expectedGuides = deriveGuideRoutes(guideMarkdown);
  const scope = '教材完整性';
  if (bookData.length !== expected.length) {
    fail(scope, '章节数从原稿推导为 ' + expected.length + '，产物为 ' + bookData.length);
  }
  if (guidesData.length !== expectedGuides.length) {
    fail(scope, 'guide 数量从 guides.md 推导为 ' + expectedGuides.length + '，产物为 ' + guidesData.length);
  }
  const routeIds = new Set();
  for (const [guideIndex, expectedChapter] of expected.entries()) {
    const guide = guidesData[guideIndex];
    const actualChapter = bookData[guideIndex];
    const expectedGuide = expectedGuides.find((entry) => entry.sourceTitle === expectedChapter.title);
    if (!expectedGuide) fail(scope, 'guides.md 缺少原稿章节：' + expectedChapter.title);
    if (!guide?.id || routeIds.has(guide.id)) fail(scope, '章节路由缺失或重复：' + (guide?.id ?? guideIndex));
    routeIds.add(guide.id);
    if (actualChapter?.title !== expectedChapter.title) {
      fail(scope, '章节顺序或标题不一致：' + expectedChapter.title);
    }
    if (guide.id !== expectedGuide.id) {
      fail(scope, expectedChapter.title + ' 路由应为 ' + expectedGuide.id + '，实际为 ' + guide.id);
    }
    const actualIds = new Set();
    for (const section of actualChapter.sections ?? []) {
      if (actualIds.has(section.id)) {
        fail(scope, '章节 ' + expectedGuide.id + ' 存在重复小节：' + section.id);
      }
      actualIds.add(section.id);
    }
    const actualByHash = new Map((actualChapter.sections ?? []).map((section) =>
      ['#' + guide.id + '/' + section.id, section]));
    for (const expectedSection of expectedChapter.sections) {
      const fullHash = '#' + guide.id + '/' + expectedSection.id;
      const actual = actualByHash.get(fullHash);
      if (!actual) fail(scope, '缺少小节：' + fullHash);
      if (actual.level !== expectedSection.level) {
        fail(scope, fullHash + ' 标题层级应为 ' + expectedSection.level + '，实际为 ' + actual.level);
      }
      if (actual.parentId !== expectedSection.parentId) {
        fail(scope, fullHash + ' 父节点应为 ' + expectedSection.parentId + '，实际为 ' + actual.parentId);
      }
      actualByHash.delete(fullHash);
    }
    if (actualByHash.size) fail(scope, '产物包含原稿外小节：' + [...actualByHash.keys()].join('、'));
  }
}

function contentDescendant(book, guideIndex, sectionId) {
  const sections = book[guideIndex]?.sections ?? [];
  const children = new Map();
  for (const section of sections) {
    if (!section.parentId) continue;
    if (!children.has(section.parentId)) children.set(section.parentId, []);
    children.get(section.parentId).push(section);
  }
  const pending = [...(children.get(sectionId) ?? [])];
  const visited = new Set();
  while (pending.length) {
    const child = pending.shift();
    if (!child || visited.has(child.id)) continue;
    visited.add(child.id);
    if (child.contentStatus === 'content') return true;
    pending.push(...(children.get(child.id) ?? []));
  }
  return false;
}

export function validateSearchTerms(terms, bookData, guidesData) {
  const scope = 'search-terms.json';
  if (terms?.version !== 1) fail(scope, 'version 必须为 1');
  const aliasIds = new Set();
  const intentIds = new Set();
  const normalizedTerms = new Map();
  const validateTerms = (entries, kind, ids) => {
    if (!Array.isArray(entries)) fail(scope, kind + ' 必须是数组');
    for (const entry of entries) {
      if ('memory' in entry && (kind !== 'aliases' || typeof entry.memory !== 'boolean')) {
        fail(scope, 'memory 只能作为等价概念的布尔属性');
      }
      if (!/^[a-z][a-z0-9-]*$/.test(entry.id ?? '') || ids.has(entry.id)) {
        fail(scope, kind + ' 的 id 无效或重复：' + entry.id);
      }
      if (!Array.isArray(entry.terms) || !entry.terms.length || entry.terms.some((term) =>
        typeof term !== 'string' || !term.trim())) {
        fail(scope, entry.id + ' 缺少有效词组');
      }
      ids.add(entry.id);
      for (const term of entry.terms) {
        const normalized = term.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
        if (normalizedTerms.has(normalized)) fail(scope, '词组重复或跨概念冲突：' + term);
        normalizedTerms.set(normalized, kind + ':' + entry.id);
      }
    }
  };
  validateTerms(terms.aliases, 'aliases', aliasIds);
  validateTerms(terms.intents, 'intents', intentIds);
  if (!aliasIds.size) fail(scope, '至少需要一个等价概念');
  const conditionValid = (condition) => {
    const [kind, id] = condition.split(':');
    if (kind === 'concept') return aliasIds.has(id);
    if (kind === 'intent') return intentIds.has(id);
    if (kind === 'model') return /^a[235]$/.test(id);
    return false;
  };
  const ruleIds = new Set();
  for (const rule of terms.rules ?? []) {
    if (!/^[a-z][a-z0-9-]*$/.test(rule.id ?? '') || ruleIds.has(rule.id)) {
      fail(scope, '规则 id 无效或重复：' + rule.id);
    }
    if (!Array.isArray(rule.all) || !rule.all.length || rule.all.some((condition) => !conditionValid(condition))) {
      fail(scope, rule.id + ' 包含无效条件');
    }
    if (!Array.isArray(rule.expand) || rule.expand.some((term) => typeof term !== 'string' || !term.trim())) {
      fail(scope, rule.id + ' 的扩展词组无效');
    }
    ruleIds.add(rule.id);
  }

  const targets = new Map();
  for (const [guideIndex, guide] of guidesData.entries()) {
    targets.set('#' + guide.id, { kind: 'chapter', guideIndex });
    for (const section of bookData[guideIndex].sections) {
      targets.set('#' + guide.id + '/' + section.id, { kind: 'section', guideIndex, section });
    }
  }

  const recommendationIds = new Set();
  for (const recommendation of terms.recommendations ?? []) {
    if (!/^[a-z][a-z0-9-]*$/.test(recommendation.id ?? '') || recommendationIds.has(recommendation.id)) {
      fail(scope, '推荐 id 无效或重复：' + recommendation.id);
    }
    const conditions = [...(recommendation.all ?? []), ...(recommendation.exact ?? [])];
    if (!conditions.length || conditions.some((condition) => !conditionValid(condition))) {
      fail(scope, recommendation.id + ' 包含无效条件');
    }
    if (!Array.isArray(recommendation.targets) || !recommendation.targets.length) {
      fail(scope, recommendation.id + ' 缺少推荐目标');
    }
    for (const target of recommendation.targets) {
      const entry = targets.get(target);
      if (!entry) fail(scope, recommendation.id + ' 指向不存在的目标：' + target);
      if (entry.kind === 'chapter') continue;
      const { section, guideIndex } = entry;
      if (section.contentStatus === 'outline') {
        fail(scope, recommendation.id + ' 指向无正文提纲：' + target);
      }
      if (section.contentStatus === 'directory' && !contentDescendant(bookData, guideIndex, section.id)) {
        fail(scope, recommendation.id + ' 指向无内容目录：' + target);
      }
    }
    recommendationIds.add(recommendation.id);
  }
}
