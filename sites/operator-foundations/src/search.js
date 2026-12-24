const BM25_K1 = 1.2;
const BM25_B = 0.75;
const LATIN_WORD = /[a-z0-9_]/i;
const SEARCH_STOP_PHRASES = [
  '为什么要', '为什么', '为何', '怎么样', '怎么', '如何', '是什么', '什么',
  '请问', '一下', '可以', '是否', '有没有', '有必要', '值得', '到底', '还能',
  '这些', '那些', '其中', '需要', '一个', '进行', '实现',
  '主要', '具体',
  '没有报错', '没报错',
];
const ENGLISH_STOPS = new Set([
  'a', 'an', 'and', 'are', 'can', 'do', 'does', 'for', 'how', 'in', 'is',
  'it', 'of', 'on', 'or', 'the', 'to', 'what', 'when', 'where', 'which', 'why',
]);

function normalizePieces(value) {
  const output = [];
  const starts = [];
  const ends = [];
  let previousSpace = false;
  let index = 0;
  for (const sourceCharacter of String(value ?? '')) {
    const normalized = sourceCharacter.normalize('NFKC').toLowerCase();
    // The offsets consumed by RegExp and slice are UTF-16 code units.
    for (let offset = 0; offset < normalized.length; offset++) {
      const character = normalized[offset];
      if (/\s/u.test(character)) {
        if (!previousSpace && output.length) {
          output.push(' ');
          starts.push(index);
          ends.push(index + sourceCharacter.length);
          previousSpace = true;
        }
        continue;
      }
      output.push(character);
      starts.push(index);
      ends.push(index + sourceCharacter.length);
      previousSpace = false;
    }
    index += sourceCharacter.length;
  }
  while (output.at(-1) === ' ') {
    output.pop();
    starts.pop();
    ends.pop();
  }
  return { text: output.join(''), starts, ends };
}

export function normalizeText(value) {
  return normalizePieces(value).text.trim();
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function boundaryPattern(variant, prefix = false) {
  const escaped = escapeRegExp(variant);
  const left = LATIN_WORD.test(variant[0]) ? '(?<![a-z0-9_])' : '';
  const right = LATIN_WORD.test(variant.at(-1)) ? (prefix ? '[a-z0-9_]*' : '(?![a-z0-9_])') : '';
  return new RegExp(left + escaped + right, 'g');
}

function countTerm(text, variant, prefix = false) {
  if (!text || !variant || !text.includes(variant)) return 0;
  let count = 0;
  for (const match of text.matchAll(boundaryPattern(variant, prefix))) {
    if (match[0]) count++;
  }
  return count;
}

function containsTerm(text, variant, prefix = false) {
  return Boolean(text && variant && text.includes(variant) && boundaryPattern(variant, prefix).test(text));
}

// Qualified names are indivisible. A word inside tl.load or AscendC::TQue
// must not also be consumed by an alias, a model or an ordinary word.
const QUALIFIED_NAME = /--[a-z][\w-]*|\bc\+\+|\b[a-z_]\w*(?:(?:::|\.)[a-z_]\w*)+|__\w+__/gi;

function readIdentifiers(pieces, original, index, used) {
  const tokens = new Map();
  for (const match of pieces.text.matchAll(QUALIFIED_NAME)) {
    const normalized = match[0];
    if (index.aliasForms.has(normalized)) continue;
    const end = match.index + normalized.length;
    const raw = original.slice(pieces.starts[match.index], pieces.ends[end - 1]);
    tokens.set(normalized, { raw, normalized });
    used.push([match.index, end]);
  }
  return tokens;
}

function chapterNumber(value) {
  return value.match(/^\d+(?:\.\d+)*/)?.[0] ?? '';
}

function splitSentences(value) {
  return String(value ?? '').split(/\n{2,}/).map((part) => part.trim()).filter(Boolean);
}

function countChildSections(book) {
  const counts = book.map(() => new Map());
  let guideIndex = 0;
  for (const entry of book) {
    for (const section of entry.sections) {
      if (section.parentId) {
        counts[guideIndex].set(section.parentId, (counts[guideIndex].get(section.parentId) ?? 0) + 1);
      }
    }
    guideIndex++;
  }
  return counts;
}

function sectionTrail(guide, section, byId) {
  const trail = [];
  let current = section;
  while (current) {
    trail.unshift(current.title);
    current = byId.get(current.parentId);
  }
  return [guide.title, ...trail];
}

function guideSearchText(guide, entry) {
  const table = guide.table?.[2]?.map(([name, detail]) => name + ' | ' + detail).join('\n') ?? '';
  const diagram = guide.diagram?.[1]?.map(([name, detail]) => name + ' | ' + detail).join('\n') ?? '';
  return [
    guide.summary,
    guide.intro,
    entry.searchText,
    table,
    diagram,
    guide.exercise?.[0],
  ].filter(Boolean).join('\n\n');
}

function readingPageHash(guide, section, byId) {
  let page = section.isPage ? section : byId.get(section.parentId);
  while (page && !page.isPage) page = byId.get(page.parentId);
  return '#' + guide.id + (page ? '/' + page.id : '');
}

function compileRecord(record) {
  const title = normalizeText(record.title);
  const path = normalizeText(record.path);
  const segments = record.segments?.length ? record.segments : [{
    kind: 'paragraph',
    text: record.text ?? '',
  }];
  const text = segments.map((segment) => segment.text).filter(Boolean).join('\n\n');
  const body = normalizeText(text);
  const code = normalizeText(record.codeText);
  return {
    ...record,
    text,
    segments,
    normalized: { title, path, body, code },
    lengths: {
      title: Math.max(1, title.length),
      path: Math.max(1, path.length),
      body: Math.max(1, body.length),
      code: Math.max(1, code.length),
    },
    normalizedSegments: segments.map((segment) => ({
      ...segment,
      normalized: normalizeText(segment.text),
    })),
  };
}

export function createSearchIndex(content) {
  const guides = content?.guides ?? [];
  const book = content?.book ?? [];
  const terms = content?.searchTerms ?? {
    version: 0,
    aliases: [],
    intents: [],
    rules: [],
    recommendations: [],
  };
  const childCounts = countChildSections(book);
  const records = [];
  for (const [index, guide] of guides.entries()) {
    const entry = book[index] ?? { sections: [] };
    const byId = new Map((entry.sections ?? []).map((section) => [section.id, section]));
    records.push(compileRecord({
      hash: '#' + guide.id,
      chapterId: guide.id,
      pageId: '#' + guide.id,
      title: guide.title,
      path: guide.title,
      trail: [guide.title],
      text: guideSearchText(guide, entry),
      codeText: '',
      kind: 'chapter',
      status: 'chapter',
      childCount: childCounts[index].get(null) ?? entry.sections.length,
    }));
    for (const section of entry.sections ?? []) {
      const trail = sectionTrail(guide, section, byId);
      const segments = section.searchSegments ?? [];
      const rawSectionText = section.searchText ?? '';
      const textSegments = [];
      const lead = guide.topics?.[section.id];
      if (lead) textSegments.push({ kind: 'lead', text: lead });
      if (segments.length) {
        for (const segment of segments) {
          textSegments.push({
            ...segment,
            text: rawSectionText.slice(segment.start, segment.end),
          });
        }
      } else {
        for (const paragraph of splitSentences(rawSectionText)) {
          textSegments.push({ kind: 'paragraph', text: paragraph });
        }
      }
      const codeText = textSegments
        .filter((segment) => segment.kind === 'code')
        .map((segment) => segment.text)
        .join('\n\n');
      records.push(compileRecord({
        hash: '#' + guide.id + '/' + section.id,
        chapterId: guide.id,
        pageId: readingPageHash(guide, section, byId),
        title: section.title,
        number: chapterNumber(section.title),
        path: trail.slice(0, -1).join(' '),
        trail,
        segments: textSegments,
        codeText,
        kind: section.isPage ? 'page' : 'anchor',
        status: section.contentStatus ?? (section.searchText ? 'content' : 'outline'),
        childCount: childCounts[index].get(section.id) ?? 0,
      }));
    }
  }

  const aliases = terms.aliases ?? [];
  const intents = terms.intents ?? [];
  const lexicon = [
    ...aliases.flatMap((alias) => alias.terms.map((term) => ({
      category: 'concept',
      id: alias.id,
      term: normalizeText(term),
      rawTerm: term,
    }))),
    ...intents.flatMap((intent) => intent.terms.map((term) => ({
      category: 'intent',
      id: intent.id,
      term: normalizeText(term),
      rawTerm: term,
    }))),
  ].filter((entry) => entry.term).sort((a, b) => b.term.length - a.term.length);

  const vocabulary = new Map();
  const codeVocabulary = new Set();
  const apiNames = new Set();
  for (const record of records) {
    const source = [record.normalized.title, record.normalized.path, record.normalized.body].join(' ');
    for (const match of source.matchAll(/[a-z][a-z0-9]{4,}/g)) {
      vocabulary.set(match[0], (vocabulary.get(match[0]) ?? 0) + 1);
    }
    const raw = record.title + ' ' + record.text;
    for (const [name] of raw.matchAll(/\b[A-Za-z]\w+\b/g)) {
      // Both lower-to-upper and acronym-to-word transitions carry identity.
      if (/[a-z0-9][A-Z]|[A-Z]{2,}[a-z]/.test(name) || name.includes('_')) apiNames.add(name.toLowerCase());
    }
    for (const [name] of raw.matchAll(QUALIFIED_NAME)) apiNames.add(name.toLowerCase());
    for (const match of record.normalized.code.matchAll(/[a-z][a-z0-9_]{2,}/g)) {
      codeVocabulary.add(match[0]);
    }
  }
  return {
    content,
    records,
    terms,
    aliases,
    memoryAliases: aliases.filter(alias => alias.memory).map(alias => ({
      id: 'concept:' + alias.id, variants: alias.terms.map(normalizeText),
    })),
    intents,
    lexicon,
    aliasForms: new Set(lexicon.filter(entry => entry.category === 'concept').map(entry => entry.term)),
    vocabulary,
    codeVocabulary,
    apiNames,
    completions: [...new Set([...vocabulary.keys(), ...codeVocabulary, ...apiNames])].sort(),
    averageLengths: {
      title: records.reduce((sum, record) => sum + record.lengths.title, 0) / Math.max(1, records.length),
      path: records.reduce((sum, record) => sum + record.lengths.path, 0) / Math.max(1, records.length),
      body: records.reduce((sum, record) => sum + record.lengths.body, 0) / Math.max(1, records.length),
      code: records.reduce((sum, record) => sum + record.lengths.code, 0) / Math.max(1, records.length),
    },
  };
}

function findLexiconMatches(query, lexicon) {
  const matched = [];
  const used = [];
  for (const entry of lexicon) {
    for (const match of query.matchAll(boundaryPattern(entry.term))) {
      const start = match.index;
      const end = start + match[0].length;
      if (used.some(([left, right]) => start < right && end > left)) continue;
      used.push([start, end]);
      matched.push({ ...entry, start, end, queryText: match[0] });
    }
  }
  return { matched, used };
}

function editDistanceWithinOne(left, right) {
  if (Math.abs(left.length - right.length) > 1) return false;
  let leftIndex = 0;
  let rightIndex = 0;
  let edits = 0;
  while (leftIndex < left.length && rightIndex < right.length) {
    if (left[leftIndex] === right[rightIndex]) {
      leftIndex++;
      rightIndex++;
      continue;
    }
    edits++;
    if (edits > 1) return false;
    if (left.length > right.length) leftIndex++;
    else if (right.length > left.length) rightIndex++;
    else {
      leftIndex++;
      rightIndex++;
    }
  }
  if (leftIndex < left.length || rightIndex < right.length) edits++;
  return edits <= 1;
}

function correctionFor(token, index) {
  if (token.length < 5 || !/^[a-z]+$/.test(token)) return undefined;
  if (index.vocabulary.has(token) || index.apiNames.has(token) || index.codeVocabulary.has(token)) return undefined;
  if (hasVocabularyCompletion(index, token)) return undefined;
  const candidates = [...index.vocabulary.entries()]
    .filter(([word, frequency]) => word !== token && frequency >= 2 && editDistanceWithinOne(token, word))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  if (!candidates.length) return undefined;
  const best = candidates[0];
  const tied = candidates.filter(([, frequency]) => frequency === best[1]);
  return {
    original: token,
    replacement: best[0],
    ambiguous: tied.length > 1,
    alternatives: tied.map(([word]) => word),
  };
}

function removeRanges(value, ranges) {
  // RegExp match indexes use UTF-16 offsets, including after a supplementary character.
  const characters = value.split('');
  for (const [start, end] of ranges) {
    for (let index = start; index < end; index++) characters[index] = ' ';
  }
  return characters.join('');
}

function cleanChineseChunk(chunk) {
  let clean = chunk;
  for (const phrase of SEARCH_STOP_PHRASES) clean = clean.replaceAll(phrase, ' ');
  return clean.replace(/[^\u3400-\u9fff]+/g, ' ').trim();
}

function extractNumericTokens(query) {
  const patterns = [
    /(?<![a-z0-9_])(?:ascend)?\d{3,4}[a-z]{1,3}\d{0,2}(?![a-z0-9_])/g,
    /(?<![a-z0-9_])\d{1,4}\s*(?:kb|mb|gb|b)(?![a-z0-9_])/g,
    /(?<![a-z0-9_])\d{1,4}(?![a-z0-9_])/g,
  ];
  const found = [];
  for (const [priority, pattern] of patterns.entries()) {
    for (const match of query.matchAll(pattern)) {
      found.push({
        raw: match[0],
        normalized: normalizeText(match[0]).replace(/\s+/g, ''),
        start: match.index,
        end: match.index + match[0].length,
        priority,
      });
    }
  }
  found.sort((left, right) => left.start - right.start ||
    (right.end - right.start) - (left.end - left.start) ||
    left.priority - right.priority);
  const selected = [];
  for (const candidate of found) {
    if (selected.some((token) => candidate.start < token.end && candidate.end > token.start)) continue;
    selected.push(candidate);
  }
  return selected;
}

function numericVariants(normalized) {
  const variants = new Set([normalized]);
  const unit = normalized.match(/^(\d+)(kb|mb|gb|b)$/);
  if (unit) variants.add(unit[1] + ' ' + unit[2]);
  if (/^ascend\d{3,4}[a-z]\d*$/i.test(normalized)) {
    variants.add(normalized.replace(/^ascend/i, ''));
  } else if (/^\d{3,4}[a-z]\d*$/i.test(normalized)) {
    variants.add('ascend' + normalized);
  }
  return [...variants];
}

function prefixForToken(normalizedQuery, token, index) {
  if (index.apiNames.has(token) || index.codeVocabulary.has(token)) return false;
  if (!/^[a-z]\w*(?:(?:::|\.)[a-z_]\w*)*$/.test(token)) return false;
  if (token.split(/::|\./).at(-1).length < 3) return false;
  const withoutTrailingPunctuation = normalizedQuery.replace(/[^\p{L}\p{N}_]+$/u, '');
  if (!new RegExp('(?:^|[^a-z0-9_])' + escapeRegExp(token) + '$').test(withoutTrailingPunctuation)) {
    return false;
  }
  return hasVocabularyCompletion(index, token);
}

// Recognize a device noun phrase, its availability and the action separately.
// These patterns describe spans, not whole searches or target sections.
const DEVICE = String.raw`(?:真实的?\s*|物理的?\s*)?(?:npu(?![a-z0-9_])(?:\s*(?:设备|板卡|卡|环境))?|昇腾(?:板卡|卡)?|ai\s*卡|板卡|卡(?!顿|片|槽|号)|设备|硬件|真机|开发板|机器(?!学习))`;
const FAULT = '(?:报错|错误|故障|异常|问题)';
const ABSENCE = '(?:没(?:有)?|无|未发现|未出现)';
const NEGATIVE = '(?:不(?:需要|要|想|能|方便|支持|依赖|打算|希望|(?=用|使用|上板))|没(?:有办法|有|法|办法|能)?|无(?:需|须|法)?|未|非|用不了|别)';
const ACTION = '(?:使用|依赖|用到|用|安装|装|配备|提供|连接到?|接入|接|在|通过|借助)';
const ATTRIBUTE = '(?:可用|能用|可以使用|正常工作|空闲(?:可用)?|可使用|可供使用|本地|可供测试)';
const TIME = '(?:(?:现在|当前|目前|暂时|暂且|已经|一直|完全|暂|还|都|又|已)\\s*){0,3}';
const UNAVAILABLE = '(?:(?:不可|不能|无法|没法|没有办法)(?:正常)?(?:使用|用|连接|访问|工作|运行|上板)|用不了|没装好?|未安装|未连接|不在线|不在身边|不工作|坏了?|损坏|出(?:现)?故障|发生故障|故障了|unavailable|offline)';
const NO_ERROR = new RegExp(
  ABSENCE + '\\s*(?:' + DEVICE + '\\s*(?:的\\s*)?' + FAULT + '|卡(?:顿|片|槽|号))|' +
  DEVICE + '\\s*' + ABSENCE + '\\s*' + FAULT, 'g');
const OFFLINE = new RegExp(
  '上不了板|' + NEGATIVE + '\\s*(?:直接\\s*)?(?:(?:在本地)?上板|(?:' + ACTION + '\\s*)?(?:' + ATTRIBUTE +
  '的?\\s*)?' + DEVICE + '(?:\\s*可用)?(?:上(?!板))?)|' + DEVICE + '\\s*' + TIME + UNAVAILABLE, 'g');

function matchDeviceIntent(query, lexicon) {
  const spans = (text, pattern) => [...text.matchAll(pattern)].map(m => [m.index, m.index + m[0].length]);
  const healthy = spans(query, NO_ERROR);
  // A question about availability does not imply absence.
  const questions = spans(query, /有没有|有无/g);
  const masked = removeRanges(query, [...healthy, ...questions]);
  const offline = spans(masked, OFFLINE);
  const { matched, used } = findLexiconMatches(masked, lexicon);
  const collecting = matched.some(m => m.id === 'performance-collection');
  if (collecting || matched.some(m => m.id === 'online')) used.push(...healthy);
  used.push(...offline, ...questions);
  const healthyDevice = collecting && healthy.some(([a, b]) => new RegExp(DEVICE).test(query.slice(a, b)));
  return { matched, used, semanticOffline: offline.length > 0, healthyDevice };
}

function hasVocabularyCompletion(index, token) {
  const words = index.completions;
  let low = 0;
  let high = words.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (words[mid] <= token) low = mid + 1;
    else high = mid;
  }
  return low < words.length && words[low].startsWith(token);
}

function analyzeQuery(index, rawQuery, options = {}) {
  const original = String(rawQuery ?? '').normalize('NFKC').trim();
  const pieces = normalizePieces(original);
  const query = pieces.text;
  const used = [];
  const identifiers = readIdentifiers(pieces, original, index, used);
  const lexicalQuery = removeRanges(query, used);
  const { matched, used: termRanges, semanticOffline, healthyDevice } = matchDeviceIntent(lexicalQuery, index.lexicon);
  used.push(...termRanges);
  const concepts = [...new Set(matched.filter(entry => entry.category === 'concept' &&
    !(semanticOffline && entry.id === 'npu')).map(entry => entry.id))];
  const matchedIntents = new Set(matched.filter(entry => entry.category === 'intent').map(entry => entry.id));
  if (healthyDevice) matchedIntents.add('online');
  if (semanticOffline) matchedIntents.add('offline');
  if (matchedIntents.has('offline')) matchedIntents.delete('online');
  const intents = [...matchedIntents];

  // A hardware execution ratio is a qualifier, not two independent sizes.
  for (const ratio of query.matchAll(/\bmix\s+\d+\s*:\s*\d+/g)) {
    used.push([ratio.index + 3, ratio.index + ratio[0].length]);
  }
  const remainder = removeRanges(query, used);
  const models = [...new Set([...remainder.matchAll(/(?<![a-z0-9_])a[235](?![a-z0-9_])/g)].map(m => m[0]))];
  const numberMatches = [...remainder.matchAll(/(?<![a-z0-9_])\d+(?:\.\d+)+(?![a-z0-9_])/g)];
  const numbers = numberMatches.map(m => m[0]);
  for (const m of numberMatches) used.push([m.index, m.index + m[0].length]);
  const numericSpans = extractNumericTokens(removeRanges(query, used));
  for (const numeric of numericSpans) used.push([numeric.start, numeric.end]);
  const numericTokens = [...new Map(numericSpans.map(t => [t.normalized, t])).values()];

  // Inspect only unconsumed spans. Case is evidence for unknown identifiers,
  // never a reason to score the same known symbol differently.
  const remaining = removeRanges(query, used);
  const words = new Set();
  for (const m of remaining.matchAll(/[a-z][a-z0-9_]+/g)) {
    const normalized = m[0];
    if (models.includes(normalized) || ENGLISH_STOPS.has(normalized)) continue;
    const raw = original.slice(pieces.starts[m.index], pieces.ends[m.index + normalized.length - 1]);
    const unknownSymbol = !index.vocabulary.has(normalized) && !index.codeVocabulary.has(normalized) &&
      /[a-z][A-Z]|^[A-Z][A-Za-z0-9]*[A-Z]/.test(raw) && !hasVocabularyCompletion(index, normalized);
    if (index.apiNames.has(normalized) || unknownSymbol) {
      identifiers.set(normalized, { raw, normalized });
    } else {
      words.add(normalized);
    }
  }
  const latin = [...words];
  const effectiveProtectedTokens = [...identifiers.values()];
  const chinese = [];
  for (const part of remaining.split(/[^\u3400-\u9fff]+/)) {
    const clean = cleanChineseChunk(part);
    if (clean.length >= 2) chinese.push(clean);
  }

  const corrections = [];
  for (const token of latin) {
    if (options.corrections === false) continue;
    const correction = correctionFor(token, index);
    if (correction) corrections.push(correction);
  }

  const tokens = [];
  for (const concept of concepts) {
    const alias = index.aliases.find((entry) => entry.id === concept);
    const occurrence = matched.find(entry => entry.id === concept);
    const canonical = alias.terms[0];
    tokens.push({
      id: 'concept:' + concept,
      start: occurrence.start,
      memory: alias.memory === true,
      caseSensitiveVariant: /^[A-Z0-9]{2,3}$/.test(canonical) ? canonical : undefined,
      // Preserve the identifier's snippet signal for non-capacity searches.
      exactCodeIdentifier: alias.memory === true && index.apiNames.has(occurrence.term),
      weight: 5,
      variants: alias.memory && index.apiNames.has(occurrence.term) && !intents.includes('size') &&
        !models.length && !numericTokens.length ? [occurrence.term] : alias.terms.map(normalizeText),
      label: alias.terms[0],
    });
  }
  for (const model of models) {
    tokens.push({ id: 'model:' + model, weight: 4, variants: [model], label: model });
  }
  for (const token of numericTokens) {
    tokens.push({
      id: 'numeric:' + token.normalized,
      weight: /^[0-9]{3,4}$/.test(token.normalized) ? 5 : 4.5,
      variants: numericVariants(token.normalized),
      label: token.raw,
    });
  }
  for (const token of effectiveProtectedTokens) {
    tokens.push({
      id: 'protected:' + token.normalized,
      weight: 7,
      variants: [token.normalized],
      label: token.raw,
      protected: true,
      prefix: prefixForToken(query, token.normalized, index),
    });
  }
  for (const token of latin) {
    const correction = corrections.find((entry) => entry.original === token && !entry.ambiguous);
    const correctedAlias = correction && index.aliases.find((alias) =>
      alias.terms.some((term) => normalizeText(term) === correction.replacement));
    const variants = correctedAlias ? correctedAlias.terms.map(normalizeText) :
      correction ? [correction.replacement] : [token];
    const exactCodeIdentifier = !correction && index.codeVocabulary.has(token);
    const prefix = !correction && !exactCodeIdentifier && prefixForToken(query, token, index);
    tokens.push({
      id: 'latin:' + token,
      weight: correctedAlias || exactCodeIdentifier ? 4.5 : correction ? 2.2 : prefix ? 1.5 : 1.8,
      variants,
      label: correction?.replacement ?? token,
      prefix,
      exactCodeIdentifier,
      corrected: correction,
    });
  }
  for (const chunk of chinese) {
    tokens.push({ id: 'zh:' + chunk, weight: 1.4, variants: [chunk], label: chunk });
    if (chunk.length > 2) {
      for (let offset = 0; offset < chunk.length - 1; offset++) {
        const bigram = chunk.slice(offset, offset + 2);
        if (/^[\u3400-\u9fff]{2}$/.test(bigram)) {
          tokens.push({ id: 'zh2:' + bigram, weight: 0.45, variants: [bigram], label: bigram });
        }
      }
    }
  }

  const navigation = navigationIntent(query, numbers, index);
  if (!tokens.length) {
    for (const match of matched.filter((entry) =>
      entry.category === 'intent' && intents.includes(entry.id))) {
      const definition = index.intents.find((intent) => intent.id === match.id);
      const variants = ['offline', 'online'].includes(match.id) ?
        definition.terms.map(normalizeText) : [match.term];
      tokens.push({
        id: 'literal-intent:' + match.id + ':' + match.term,
        weight: 2.2,
        variants,
        label: match.rawTerm,
      });
    }
  }
  const uniqueTokens = [...new Map(tokens.map((token) => [token.id, token])).values()];
  const expanded = [];
  const applicableRules = applicableRuleSet(index.terms.rules ?? [], concepts, intents, models);
  for (const rule of applicableRules) expanded.push(...(rule.expand ?? []));
  for (const phrase of new Set(expanded.map(normalizeText))) {
    tokens.push({ id: 'expanded:' + phrase, weight: 0.8, variants: [phrase], label: phrase, expanded: true });
  }
  const finalTokens = [...new Map(tokens.map((token) => [token.id, token])).values()];
  const answer = answerCriteria(finalTokens, intents, query);
  // Descriptive terms refine ranking, but cannot veto a direct answer or
  // turn scattered mentions into a complete result. Identifiers stay required.
  const deviceQuery = concepts.includes('performance-collection') &&
    (intents.includes('offline') || intents.includes('online'));
  for (const token of finalTokens) {
    const prose = token.id.startsWith('zh:') || token.id.startsWith('zh2:');
    if ((prose && (deviceQuery || answer?.requireEvidence)) ||
        (answer?.requireEvidence && isScopeTerm(token))) {
      token.optional = true;
      token.weight = token.id.startsWith('zh2:') ? 0.08 : 0.45;
    }
  }
  const apiTokens = finalTokens.filter(token => !token.optional && (token.protected || token.exactCodeIdentifier));
  const intentTermIds = new Set([...intents, 'offline', 'online']);
  const intentTerms = Object.fromEntries([...intentTermIds].map((id) => {
    const definition = index.intents.find((intent) => intent.id === id);
    return [
      id,
      [...new Set([
        ...(definition?.terms ?? []).map(normalizeText),
        ...matched.filter((entry) => entry.category === 'intent' && entry.id === id)
          .map((entry) => entry.term),
      ])],
    ];
  }));
  const extraTerms = finalTokens.filter((token) =>
    !token.expanded && !token.id.startsWith('concept:') && !token.id.startsWith('model:') &&
    token.weight >= 1.3);
  const recommendations = selectRecommendations(
    index.terms.recommendations ?? [], concepts, intents, models, extraTerms);
  const requiredTokens = finalTokens.filter((token) =>
    !token.expanded && token.weight >= 1.3);
  return {
    original,
    normalized: query,
    concepts,
    intents,
    models,
    protectedTokens: effectiveProtectedTokens,
    numericTokens,
    numbers,
    tokens: finalTokens,
    apiTokens,
    answer,
    uniqueTokens,
    requiredTokens,
    extraTerms,
    intentTerms,
    corrections,
    expanded: [...new Set(expanded)],
    recommendations,
    navigation,
  };
}

function navigationIntent(query, numbers, index) {
  if (numbers.length !== 1) return undefined;
  const number = numbers[0];
  const withoutNumber = query.replace(number, '').replace(/\s+/g, ' ').trim();
  const guideHints = index.content.guides.filter((guide) => {
    const title = normalizeText(guide.title);
    const firstHint = [...title.matchAll(/[\u3400-\u9fff]{2}/g)].map((match) => match[0]);
    return firstHint.some((hint) => withoutNumber.includes(hint));
  });
  const remainder = guideHints.reduce((value, guide) => value.replace(normalizeText(guide.title), ''), withoutNumber)
    .replace(/[\u3400-\u9fff\s]+/g, '').trim();
  if (remainder) return undefined;
  return { number, guideIds: guideHints.map((guide) => guide.id) };
}

function applicableRuleSet(rules, concepts, intents, models) {
  const signals = signalSet(concepts, intents, models);
  const applicable = rules.filter((rule) => (rule.all ?? []).every((condition) => signals.has(condition)));
  const strongest = Math.max(0, ...applicable.map((rule) => (rule.all ?? []).length));
  return applicable.filter((rule) => (rule.all ?? []).length === strongest);
}

function signalSet(concepts, intents, models) {
  return new Set([
    ...concepts.map((id) => 'concept:' + id),
    ...intents.map((id) => 'intent:' + id),
    ...models.map((id) => 'model:' + id),
  ]);
}

function selectRecommendations(recommendations, concepts, intents, models, extraTerms) {
  const signals = signalSet(concepts, intents, models);
  const valid = recommendations.filter((recommendation) => {
    if (!(recommendation.all ?? []).every((condition) => signals.has(condition))) return false;
    if (!recommendation.exact) return true;
    return !extraTerms.length && recommendation.exact.length === signals.size &&
      recommendation.exact.every((condition) => signals.has(condition));
  });
  const strongest = Math.max(0, ...valid.map((recommendation) =>
    (recommendation.all?.length ?? 0) + (recommendation.exact?.length ?? 0)));
  return valid.filter((recommendation) =>
    (recommendation.all?.length ?? 0) + (recommendation.exact?.length ?? 0) === strongest);
}

function fieldLengthNorm(length, average) {
  return Math.min(1.5, Math.max(0.35, length / Math.max(1, average)));
}

function termFrequencyScore(frequency, lengthNorm) {
  return frequency * (BM25_K1 + 1) /
    (frequency + BM25_K1 * (1 - BM25_B + BM25_B * lengthNorm));
}

function bestFieldMatch(record, token, index) {
  const fields = [
    ['title', 6, index.averageLengths.title],
    ['path', 2, index.averageLengths.path],
    ['body', 1, index.averageLengths.body],
    ['code', token.protected ? 3.5 : 0.5, index.averageLengths.code],
  ];
  let best;
  for (const variant of token.variants) {
    for (const [field, weight, average] of fields) {
      const exactCase = token.caseSensitiveVariant &&
        normalizeText(token.caseSensitiveVariant) === normalizeText(variant);
      const source = exactCase ? (field === 'body' ? record.text :
        field === 'code' ? record.codeText : record[field]) : record.normalized[field];
      const frequency = countTerm(source, exactCase ? token.caseSensitiveVariant : variant, token.prefix);
      if (!frequency) continue;
      const lengthNorm = fieldLengthNorm(record.lengths[field], average);
      const score = weight * termFrequencyScore(frequency, lengthNorm);
      if (!best || score > best.score) best = { field, variant, frequency, score };
    }
  }
  return best;
}

function modelPresence(record) {
  return new Set([...[
    record.normalized.title,
    record.normalized.path,
    record.normalized.body,
    record.normalized.code,
  ].join(' ').matchAll(/(?<![a-z0-9])a[235](?![a-z0-9])/g)].map((match) => match[0]));
}

function phraseBonus(record, analysis) {
  let bonus = 0;
  const required = analysis.requiredTokens;
  // A leading subject in the section heading is stronger than repetitions
  // later in a title. Use the same terms after spelling correction.
  if (required.length === 1 && !analysis.intents.length &&
      (required[0].id.startsWith('concept:') || required[0].corrected)) {
    const heading = record.normalized.title
      .replace(/^\d+(?:\.\d+)*\s+/, '')
      .replace(/^[⭐💡]\s*(?:重点|理解)\s*/, '');
    const variant = required[0].corrected?.replacement ?? analysis.normalized;
    if (required[0].variants.includes(variant) && boundaryPattern(variant).exec(heading)?.index === 0) {
      const rest = heading.slice(variant.length).trimStart();
      bonus += /^(?:与|和|及|、|\/|and\b)/.test(rest) ? 3 : 6;
    }
  }
  // When an API and a concept are both requested, prefer a section teaching
  // the concept with the API over a longer program that happens to repeat it.
  if (required.length === 2 && required.some(t => t.protected) &&
      required.some(t => !t.memory && t.id.startsWith('concept:') && matchesToken(record.normalized.title, t)) &&
      record.normalizedSegments.some(s => s.kind === 'code' &&
        required.every(t => matchesToken(s.normalized, t)))) bonus += 4;
  if (analysis.normalized.length >= 4) {
    if (record.normalized.title.includes(analysis.normalized)) bonus += 8;
    if (record.normalized.path.includes(analysis.normalized)) bonus += 3;
    if (record.normalized.body.includes(analysis.normalized)) bonus += 2.5;
  }
  for (const model of analysis.models) {
    const present = modelPresence(record);
    if (present.has(model)) bonus += 2;
    else if (present.size) bonus -= 3;
  }
  return bonus;
}

function navigationMatch(record, analysis) {
  if (!analysis.navigation || record.kind === 'chapter') return false;
  if (analysis.navigation.guideIds.length && !analysis.navigation.guideIds.includes(record.chapterId)) return false;
  return record.number === analysis.navigation.number;
}

function intentEvidence(record, terms) {
  return terms.some((term) => ['title', 'path', 'body', 'code'].some((field) =>
    containsTerm(record.normalized[field], term)));
}

function polarityState(record, analysis) {
  const offline = analysis.intents.includes('offline');
  const online = analysis.intents.includes('online');
  if (!offline && !online) return { matches: true, penalty: 0 };
  const offlineEvidence = offline && intentEvidence(record, analysis.intentTerms.offline ?? []);
  const onlineEvidence = intentEvidence(record, analysis.intentTerms.online ?? []);
  const offlineInTitle = offline && (analysis.intentTerms.offline ?? []).some((term) =>
    containsTerm(record.normalized.title, term));
  const onlineInTitle = (analysis.intentTerms.online ?? []).some((term) =>
    containsTerm(record.normalized.title, term));
  let penalty = 0;
  let matches = true;
  if (offline && (!offlineEvidence || onlineInTitle) && !offlineInTitle) {
    penalty -= 12;
    matches = false;
  }
  if (offline && onlineEvidence && !offlineEvidence) penalty -= 5;
  if (online && !offline && !onlineEvidence) {
    penalty -= 5;
    matches = false;
  }
  return { matches, penalty, offlineEvidence, onlineEvidence, offlineInTitle, onlineInTitle };
}

function resultStatus(record) {
  if (record.status === 'directory') return '目录';
  if (record.status === 'outline') return '仅提纲';
  return '';
}

function effectiveSnippetIntents(analysis) {
  const intents = new Set(analysis.intents);
  if (!intents.size && analysis.models.length) intents.add('size');
  else if (!intents.size && analysis.recommendations.length) intents.add('definition');
  return intents;
}

const CAPACITY_VALUE = /\d+(?:\.\d+)?\s*(?:[kmgt]i?b)(?![a-z]|\s*\/\s*s\b)|未(?:公开|披露|公布)/i;
const NON_CAPACITY = /对齐|粒度|带宽|延迟|时延|吞吐|步长|偏移|alignment|bandwidth|latency|stride|offset/i;

function matchesToken(text, token) {
  return token.variants.some(variant => containsTerm(text, variant, token.prefix));
}

function isScopeTerm(token) {
  return token.id === 'concept:vector-core' ||
    /^(?:latin|protected):(?:ascend|die|chip|core|per|aic|aiv[01]?|cache|buffer|size|capacity|usable|mix|non|bytes?|[kmg]i?b)$/.test(token.id);
}

function answerCriteria(tokens, intents, query) {
  const identities = tokens.filter(t => t.id.startsWith('model:') ||
    (/^numeric:(?:ascend)?\d{3,4}[a-z]{1,3}\d{0,2}$/.test(t.id) && !/\d[kmg]b$/.test(t.id)));
  // A bare number next to a named model may be the requested capacity.
  if (!identities.length) identities.push(...tokens.filter(t => /^numeric:\d{3,4}$/.test(t.id)));
  const concepts = tokens.filter(t => t.id.startsWith('concept:'));
  const memory = concepts.filter(t => t.memory).sort((a, b) => a.start - b.start);
  const amounts = tokens.filter(t => /^numeric:\d+[kmg]b$/.test(t.id));
  const explicitSize = intents.includes('size') || amounts.length > 0 || /\b(?:size|capacity)\b|字节数/.test(query);
  if (!concepts.length || (!identities.length && (!memory.length || !explicitSize))) return undefined;
  const implicitSize = identities.length > 0 && memory.length > 0 && !intents.length && tokens.every(t =>
    identities.includes(t) || memory.includes(t) || isScopeTerm(t) ||
    /^zh2:|^zh:(?:每|单|各|芯片|缓冲区|缓存|大小|可用|总量)/.test(t.id));
  const size = (implicitSize || explicitSize) && !NON_CAPACITY.test(query);
  const accessor = tokens.find(t => t.protected && !t.memory &&
    /(?:^|::|\.)(?:get|query)\w*(?:size|capacity)\w*$/.test(t.variants[0]));
  return {
    identities,
    subjects: memory.length ? memory : concepts,
    size,
    lookup: intents.includes('lookup') || Boolean(accessor),
    accessor,
    amounts,
    perCore: size && /\b(?:mix|aic|aiv[01]?)\b|每核|每个核|单核/.test(query),
    usable: size && /可用|能用|可使用|实际能|usable/.test(query),
    comparison: size && memory.length > 0 && (identities.length > 1 || memory.length > 1),
    requireEvidence: memory.length > 0 && size,
  };
}

// A row may contain several models. Read only the requested model's column and
// its own header, using the row label when the subject is shared across columns.
function tableAnswer(segment, criteria) {
  const { headers, cells } = segment.table;
  const label = normalizeText(cells[0]);
  const hasSubject = text => criteria.subjects.every(t => matchesToken(text, t));
  const rowSubject = hasSubject(label);
  for (let column = 0; column < cells.length; column++) {
    const header = normalizeText(headers[column]);
    if (NON_CAPACITY.test(header) || NON_CAPACITY.test(label)) continue;
    if (criteria.column != null && criteria.column !== column) continue;
    if (!criteria.identities.every(t => matchesToken(header, t))) continue;
    let value = cells[column];
    if (value === '同左' && column > 0) value = cells[column - 1];
    const parts = value.split(/\s+\+\s+/);
    const selected = parts.find(part => hasSubject(normalizeText(part)) && hasCapacity(part));
    if (!selected && !(rowSubject && column > 0 && hasCapacity(value))) continue;
    const text = (selected ? '' : cells[0] + '；') + headers[column] + '：' + (selected ?? value);
    // Prefer the breakdown for a whole product family over one variant.
    const variants = new Set((selected ?? value).match(/\d+(?:\.\d+)?\s*[kmgt]i?b(?![a-z]|\s*\/\s*s\b)/gi));
    const detailed = variants.size > 1 && /\s\/\s/.test(value);
    return { score: (selected ? 32 : 30) + (detailed ? 5 : 0), text, table: segment.table, column };
  }
  return undefined;
}

// Compare cells only within one contiguous table. Keep the first requested
// cell as the landing target, even when other levels are on separate rows.
function comparisonEvidence(segments, criteria) {
  const pairs = criteria.subjects.flatMap(subject => criteria.identities.length ?
    criteria.identities.map(identity => ({ subjects: [subject], identities: [identity] })) :
    [{ subjects: [subject], identities: [] }]);
  let headers;
  const groups = new Map();
  for (const segment of segments) {
    const key = segment.table && JSON.stringify(segment.table.headers);
    if (key !== headers) groups.clear();
    headers = key;
    if (!segment.table) continue;
    // With no model specified, require all requested levels in one column.
    const columns = criteria.identities.length ? [undefined] : segment.table.headers.keys();
    for (const column of columns) {
      if (!groups.has(column)) groups.set(column, new Map());
      const found = groups.get(column);
      for (const pair of pairs) {
        if (found.has(pair)) continue;
        const answer = tableAnswer(segment, { ...pair, column });
        if (answer) found.set(pair, { segment, answer });
      }
      if (found.size === pairs.length) {
        const first = found.get(pairs[0]);
        const text = [...new Set(pairs.map(pair => found.get(pair).answer.text))].join('；');
        return new Map([[first.segment, { ...first.answer, text }]]);
      }
    }
  }
  return new Map();
}

function hasCapacity(text, value = CAPACITY_VALUE.exec(text)) {
  return value && !NON_CAPACITY.test(text.slice(0, value.index)) &&
    !/^\s*(?:对齐|粒度|带宽|步长|偏移)/.test(text.slice(value.index + value[0].length));
}

function directAnswer(segment, criteria, memoryAliases) {
  if (!criteria) return undefined;
  // A lookup may be answered by a real size accessor called for this
  // storage unit. An isolated "query" term does not waive the evidence check.
  if (criteria.requireEvidence && criteria.lookup && segment.kind === 'code') {
    for (const line of segment.text.split('\n')) {
      const normalized = normalizeText(line);
      if (criteria.accessor && !matchesToken(normalized, criteria.accessor)) continue;
      const calls = normalized.matchAll(/\b(?:get|query)\w*(?:size|capacity)\w*\s*\([^()\n]*\)/g);
      for (const [call] of calls) {
        if (criteria.subjects.every(t => matchesToken(call, t))) return { score: 40, text: line.trim() };
      }
    }
  }
  const matches = text => criteria.identities.every(t => matchesToken(text, t)) &&
    criteria.subjects.every(t => matchesToken(text, t));
  if (!matches(segment.normalized)) return undefined;
  if (!criteria.size) return { score: 6 };
  if (criteria.accessor) return undefined;
  if (segment.table) return tableAnswer(segment, criteria);
  for (const clause of segment.text.split(/[。！？；;，\n]/)) {
    const value = CAPACITY_VALUE.exec(clause);
    if (!hasCapacity(clause, value)) continue;
    const before = normalizeText(clause.slice(0, value.index));
    if (!matches(before)) continue;
    if (criteria.requireEvidence && memoryAliases.some(other =>
      !criteria.subjects.some(t => t.id === other.id) && matchesToken(before, other))) continue;
    // A value after a transfer verb can describe another memory or a payload.
    if (/(?:搬运|传递|传输|读写|拷贝|对齐|通过|写入|读取)/.test(before)) continue;
    // A numeric example in a long paragraph is weaker evidence than a labeled spec.
    const score = segment.kind === 'code' || /总容量/.test(clause) ? 31 : 24;
    const text = clause.trim();
    // An aside about another product must not satisfy a requested size.
    const amountText = criteria.amounts.length ?
      text.replace(/[（(][^()（）]*(?:\ba[235]\b|\b\d{3,4}(?![kmg]b\b)[a-z]+\d*\b)[^()（）]*[）)]/gi, '') : text;
    return { score, text, amountText };
  }
  return undefined;
}

function intentCueScore(segment, analysis) {
  const intents = effectiveSnippetIntents(analysis);
  let score = 0;
  if (analysis.apiTokens.length) {
    const apiHits = analysis.apiTokens.filter((token) =>
      token.variants.some((variant) => containsTerm(segment.normalized, variant, token.prefix))).length;
    score += apiHits * 40;
  }
  if (intents.has('definition')) {
    for (const cue of ['是指', '是', '表示', '定义', '称为', '工作区', '用于']) {
      if (segment.normalized.includes(cue)) score += 1.8;
    }
  }
  if (intents.has('size')) {
    if (/(?:\d+(?:\.\d+)?)\s*(?:kb|mb|gb)(?![a-z])/i.test(segment.normalized)) score += 4;
    if (segment.normalized.includes('总容量')) score += 3;
    for (const cue of ['容量', '可用', '大小', '空间']) {
      if (segment.normalized.includes(cue)) score += 1.5;
    }
    if (/gpu|shared memory|bank conflict/.test(segment.normalized)) score -= 4;
  }
  if (intents.has('lookup')) {
    if (analysis.protectedTokens.some((token) => containsTerm(segment.normalized, token.normalized))) score += 5;
    for (const cue of ['查询', '接口', '获取', '返回']) {
      if (segment.normalized.includes(cue)) score += 1.5;
    }
  }
  return score;
}

function trimSnippet(paragraph, signals) {
  if (paragraph.length <= 120) return paragraph;
  const pieces = normalizePieces(paragraph);
  const matches = [];
  for (const signal of signals) {
    for (const match of pieces.text.matchAll(boundaryPattern(signal.variant, signal.prefix))) {
      if (match[0]) matches.push({ start: match.index, end: match.index + match[0].length });
    }
  }
  const firstMatch = Math.min(...matches.map(match => match.start), pieces.text.length);
  const lastMatch = Math.max(...matches.map(match => match.end), firstMatch);
  let windowStart = Math.max(0, firstMatch - 38);
  let windowEnd = windowStart + 120;
  // Keep nearby terms from the same paragraph together instead of centering
  // only on the earliest hit and clipping the more specific one.
  if (lastMatch - firstMatch <= 100) {
    const context = Math.max(0, Math.floor((120 - (lastMatch - firstMatch)) / 2));
    windowStart = Math.max(0, firstMatch - context);
    windowEnd = Math.min(pieces.text.length, lastMatch + context);
    if (windowEnd - windowStart < 120) {
      windowStart = Math.max(0, Math.min(windowStart, windowEnd - 120));
      windowEnd = Math.min(pieces.text.length, windowStart + 120);
    }
  }
  let start = pieces.starts[Math.min(windowStart, pieces.starts.length - 1)] ?? 0;
  if (start > 0) {
    const before = paragraph.slice(Math.max(0, start - 32), start);
    const boundaries = [...before.matchAll(/[。！？；，：\s]/g)];
    const boundary = boundaries.at(-1);
    if (boundary) start = Math.max(0, start - 32) + boundary.index + boundary[0].length;
  }
  const endIndex = Math.min(pieces.ends.length - 1, Math.max(0, windowEnd - 1));
  let end = pieces.ends[endIndex] ?? paragraph.length;
  if (end < paragraph.length) {
    const after = paragraph.slice(end, end + 24);
    const boundary = after.search(/[。！？；，：\s]/);
    if (boundary >= 0) end += boundary + 1;
  }
  return (start > 0 ? '…' : '') + paragraph.slice(start, end).trim() + (end < paragraph.length ? '…' : '');
}

function bestSnippet(record, matchedTokens, analysis, evidence) {
  if (!record.normalizedSegments.length) {
    if (record.status === 'directory') {
      return { text: '包含 ' + record.childCount + ' 个小节，可继续阅读。', kind: 'status', anchorText: '' };
    }
    if (record.status === 'outline') {
      return { text: '当前只有标题与小节位置。', kind: 'status', anchorText: '' };
    }
    return { text: '', kind: 'status', anchorText: '' };
  }
  const signals = matchedTokens.flatMap((token) => token.variants.map((variant) => ({
    variant,
    prefix: token.prefix,
    weight: token.weight,
  })));
  let bestIndex = 0;
  let bestScore = -1;
  for (const [index, segment] of record.normalizedSegments.entries()) {
    if (analysis.answer?.requireEvidence && evidence?.size && !evidence.has(segment)) continue;
    let score = 0;
    for (const signal of signals) {
      const frequency = countTerm(segment.normalized, signal.variant, signal.prefix);
      if (frequency) score += signal.weight * Math.min(3, frequency);
    }
    score += intentCueScore(segment, analysis) + (evidence?.get(segment)?.score ?? 0);
    if (analysis.answer?.requireEvidence && !evidence?.size &&
        analysis.answer.subjects.some(t => matchesToken(segment.normalized, t))) score += 12;
    if (evidence?.get(segment)?.table) score += 12;
    if (score > bestScore) {
      bestScore = score;
      bestIndex = index;
    }
  }
  const segment = record.normalizedSegments[bestIndex];
  if (segment.kind === 'code') {
    const lines = segment.text.split('\n');
    const answerLine = evidence?.get(segment)?.text;
    let bestLine = lines[0] ?? '';
    let bestLineScore = -1;
    for (const line of lines) {
      if (answerLine && line.includes(answerLine)) {
        bestLine = line;
        break;
      }
      const normalized = normalizeText(line);
      let lineScore = 0;
      for (const signal of signals) {
        if (containsTerm(normalized, signal.variant, signal.prefix)) lineScore += signal.weight;
      }
      if (lineScore > bestLineScore) {
        bestLineScore = lineScore;
        bestLine = line;
      }
    }
    return {
      text: trimSnippet(bestLine, signals),
      kind: segment.kind,
      anchorText: bestLine.trim(),
    };
  }
  const answer = evidence?.get(segment);
  const text = trimSnippet(answer?.text ?? segment.text, signals);
  return {
    text,
    kind: segment.kind,
    tableMatch: answer?.table ? { ...answer.table, column: answer.column } : undefined,
    anchorText: segment.table ? segment.text : text.replace(/^…|…$/g, ''),
  };
}

function buildResult(record, analysis, index, idfByToken, precomputedMatches) {
  const scoredTokens = precomputedMatches.map(({ token, match }) => ({
    ...token,
    ...match,
    score: token.weight * idfByToken.get(token.id) * match.score / 10,
  }));
  const matchedConcepts = new Set(scoredTokens.filter((token) => token.id.startsWith('concept:'))
    .map((token) => token.id.slice('concept:'.length)));
  const missingConcepts = analysis.concepts.filter((concept) => !matchedConcepts.has(concept));
  const matchedIds = new Set(scoredTokens.map((token) => token.id));
  const missingRequired = analysis.requiredTokens.filter((token) => !matchedIds.has(token.id));
  const missingApi = analysis.apiTokens.filter((token) => !matchedIds.has(token.id));
  const apiBonus = analysis.apiTokens.length && !missingApi.length ?
    Math.min(2, analysis.apiTokens.length) * 18 : 0;
  const totalWeight = analysis.tokens.reduce((sum, token) => sum + token.weight, 0);
  const matchedWeight = scoredTokens.reduce((sum, token) => sum + token.weight, 0);
  const coverage = totalWeight ? matchedWeight / totalWeight : 0;
  const candidateRecommendation = analysis.recommendations.find((entry) => entry.targets.includes(record.hash));
  const polarity = polarityState(record, analysis);
  let evidence;
  let answerScore = 0;
  const criteria = analysis.answer;
  if (criteria && criteria.identities.every(t => matchedIds.has(t.id)) &&
      criteria.subjects.every(t => matchedIds.has(t.id))) {
    if (criteria.comparison) {
      evidence = comparisonEvidence(record.normalizedSegments, criteria);
    } else evidence = new Map();
    // A family and its part number can describe one device in a single clause.
    const combinedModel = criteria.subjects.length === 1 && criteria.identities.length === 2 &&
      criteria.identities.some(t => t.id.startsWith('model:')) &&
      criteria.identities.some(t => t.id.startsWith('numeric:'));
    if (!criteria.comparison || (combinedModel && !evidence.size)) {
      for (const segment of record.normalizedSegments) {
        const answer = directAnswer(segment, criteria, index.memoryAliases);
        if (answer) evidence.set(segment, answer);
      }
    }
    for (const [segment, answer] of evidence) {
      if (criteria.usable && !/可用|可使用|usable/i.test(answer.text)) {
        evidence.delete(segment);
        continue;
      }
      if (criteria.requireEvidence && !criteria.amounts.every(t =>
        matchesToken(normalizeText(answer.amountText ?? answer.text), t))) {
        evidence.delete(segment);
        continue;
      }
      if (criteria.perCore && /每核|每个核|单核|\bmix\b/i.test(answer.text)) answer.score += 12;
      if (criteria.usable && /可用|可使用|usable/i.test(answer.text)) answer.score += 12;
      answerScore = Math.max(answerScore, answer.score);
    }
  }
  const complete = !missingRequired.length && polarity.matches &&
    (!criteria?.requireEvidence || answerScore > 0);
  const recommendation = complete ? candidateRecommendation : undefined;
  const exactNavigation = navigationMatch(record, analysis);
  let group = 'partial';
  if (exactNavigation) group = 'navigation';
  else if (recommendation) group = 'recommended';
  else if (complete && (coverage >= 0.5 || criteria?.requireEvidence)) group = 'exact';
  // Without a direct answer, an explanation of the unit is more useful than
  // a page that only happens to mention the device family.
  const subjectBonus = criteria?.requireEvidence && !complete &&
    criteria.subjects.some(t => matchedIds.has(t.id)) ? 6 : 0;
  const score = scoredTokens.reduce((sum, token) => sum + token.score, 0) + subjectBonus +
    phraseBonus(record, analysis) + (recommendation ? 18 + recommendation.boost : 0) +
    (exactNavigation ? 30 : 0) + polarity.penalty + answerScore + apiBonus;
  const topMatched = [...scoredTokens].sort((a, b) => b.score - a.score).slice(0, 8);
  const highlightTerms = [...new Set([
    ...topMatched.flatMap((token) => token.variants),
    ...(analysis.navigation ? [analysis.navigation.number] : []),
    ...analysis.protectedTokens.map((token) => token.normalized),
  ])];
  const highlightPrefixes = [...new Set(topMatched.filter((token) => token.prefix)
    .flatMap((token) => token.variants))];
  const result = {
    hash: record.hash,
    title: record.title,
    path: record.trail.slice(0, -1).join(' › '),
    trail: record.trail,
    chapterId: record.chapterId,
    pageId: record.pageId,
    kind: record.kind,
    status: record.status,
    statusLabel: resultStatus(record),
    snippet: '',
    anchorText: '',
    snippetKind: '',
    highlightTerms,
    highlightPrefixes,
    matched: [...new Set(scoredTokens.map((token) => token.label))],
    missing: missingConcepts,
    missingRequired: missingRequired.map((token) => token.label),
    group,
    score,
    coverage,
    recommendation: recommendation?.id,
    isNavigation: exactNavigation,
  };
  Object.defineProperties(result, {
    evidence: { value: evidence },
    sourceRecord: { value: record },
    snippetTokens: { value: topMatched },
    detailsReady: { value: false, writable: true },
  });
  return result;
}

function dedupe(results) {
  const seen = new Set();
  return results.filter((result) => {
    if (seen.has(result.hash)) return false;
    seen.add(result.hash);
    return true;
  });
}

function diversifyGroup(results, limit, perPage) {
  const counts = new Map();
  const selected = [];
  for (const result of results) {
    if (selected.length >= limit) break;
    if (result.group !== 'navigation' && (counts.get(result.pageId) ?? 0) >= perPage) continue;
    if (result.group !== 'navigation') {
      counts.set(result.pageId, (counts.get(result.pageId) ?? 0) + 1);
    }
    selected.push(result);
  }
  return selected;
}

function applyInitialDiversity(results, initialLimit, perPage) {
  const complete = results.filter((result) => result.group !== 'partial');
  const partial = results.filter((result) => result.group === 'partial');
  function arrange(group, slots) {
    if (slots <= 0 || group.length <= slots) return group;
    const first = diversifyGroup(group, slots, perPage);
    const selected = new Set(first);
    return first.concat(group.filter(result => !selected.has(result)));
  }
  return arrange(complete, initialLimit).concat(arrange(partial, initialLimit - complete.length));
}

export function materializeSearchDetails(response, count = Infinity) {
  for (const result of response.results.slice(0, count)) {
    if (result.detailsReady) continue;
    const snippet = bestSnippet(result.sourceRecord, result.snippetTokens, response.analysis, result.evidence);
    result.tableMatch = snippet.tableMatch;
    result.snippet = snippet.text;
    result.anchorText = snippet.anchorText;
    result.snippetKind = snippet.kind;
    result.detailsReady = true;
  }
  return response;
}

export function search(index, query, options = {}) {
  const analysis = analyzeQuery(index, query, { corrections: options.corrections !== false });
  if (!analysis.normalized) {
    return {
      query: '',
      results: [],
      total: 0,
      counts: { complete: 0, partial: 0 },
      initialLimit: 0,
      analysis,
      correction: undefined,
      corrections: [],
      ambiguousCorrections: [],
      empty: true,
    };
  }
  const matchesByRecord = index.records.map((record) => analysis.tokens.flatMap((token) => {
    const match = bestFieldMatch(record, token, index);
    return match ? [{ token, match }] : [];
  }));
  const documentFrequencies = new Map();
  for (const matches of matchesByRecord) {
    for (const { token } of matches) {
      documentFrequencies.set(token.id, (documentFrequencies.get(token.id) ?? 0) + 1);
    }
  }
  const idfByToken = new Map(analysis.tokens.map((token) => {
    const df = documentFrequencies.get(token.id) ?? 0;
    return [token.id, Math.log(1 + (index.records.length - df + 0.5) / (df + 0.5))];
  }));
  const ranked = dedupe(index.records.map((record, recordIndex) =>
    buildResult(record, analysis, index, idfByToken, matchesByRecord[recordIndex]))
    .filter((result) => result.score > 0 && (result.group !== 'partial' || result.coverage >= 0.18)))
    .sort((left, right) => {
      const groups = { navigation: 4, recommended: 3, exact: 2, partial: 1 };
      return groups[right.group] - groups[left.group] || right.score - left.score ||
        left.title.localeCompare(right.title, 'zh-CN');
    });
  const initialLimit = Math.max(1, Math.min(24, options.initialLimit ?? 6));
  const perPage = Math.max(1, options.perPage ?? 2);
  const response = {
    query: analysis.original,
    normalizedQuery: analysis.normalized,
    results: applyInitialDiversity(ranked, initialLimit, perPage),
    total: ranked.length,
    counts: {
      complete: ranked.filter((result) => result.group !== 'partial').length,
      partial: ranked.filter((result) => result.group === 'partial').length,
    },
    initialLimit,
    analysis,
    correction: analysis.corrections.find((entry) => !entry.ambiguous),
    corrections: analysis.corrections.filter(entry => !entry.ambiguous),
    ambiguousCorrections: analysis.corrections.filter((entry) => entry.ambiguous),
    empty: false,
  };
  materializeSearchDetails(response, initialLimit);
  return response;
}

export function highlightText(value, terms, prefixes = []) {
  const text = String(value ?? '');
  const normalized = normalizePieces(text);
  const ranges = [];
  const prefixTerms = new Set(prefixes.map(normalizeText));
  for (const normalizedTerm of new Set(terms.map(normalizeText)
    .filter((entry) => entry.length >= 2 || /[<>]/.test(entry)))) {
    for (const match of normalized.text.matchAll(boundaryPattern(normalizedTerm, prefixTerms.has(normalizedTerm)))) {
      if (!match[0]) continue;
      const start = normalized.starts[match.index] ?? 0;
      const end = normalized.ends[match.index + match[0].length - 1] ?? start;
      ranges.push([start, end]);
    }
  }
  ranges.sort((left, right) => left[0] - right[0] || right[1] - left[1]);
  const merged = [];
  for (const range of ranges) {
    const previous = merged.at(-1);
    if (previous && range[0] <= previous[1]) previous[1] = Math.max(previous[1], range[1]);
    else merged.push([...range]);
  }
  const segments = [];
  let cursor = 0;
  for (const [start, end] of merged) {
    if (start > cursor) segments.push({ text: text.slice(cursor, start), marked: false });
    segments.push({ text: text.slice(start, end), marked: true });
    cursor = end;
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), marked: false });
  return segments;
}
