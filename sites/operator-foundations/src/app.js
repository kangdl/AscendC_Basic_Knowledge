import {
  createSearchIndex,
  highlightText,
  materializeSearchDetails,
  normalizeText,
  search,
} from './search.js';

const main = document.querySelector('main');
const content = await loadContent();
const { book, guides } = content;
const chapterNav = document.querySelector('#chapter-nav');
const sidebar = document.querySelector('#sidebar');
const navToggle = document.querySelector('.nav-toggle');
const scrim = document.querySelector('.nav-scrim');
const dialog = document.querySelector('#search-dialog');
const searchInput = dialog.querySelector('input');
const searchResults = dialog.querySelector('#search-results');
const mobileNav = matchMedia('(max-width: 850px)');
const searchCorpus = createSearchIndex(content);
const chapterCount = guides.filter((guide) => guide.number).length;
const attentionChapter = 'transformer';
const tensorStart = '#models/s-1.4';
const a2AfterDeployment = [['#tools/s-9.2.2.1', '9.2.2.1 调用 aclnn'], ['#tools/s-9.3', '9.3 回归']];
const learningPaths = [
  ['快速入门', [[tensorStart, '1.4 张量'], ['#architecture/s-5.1', '5.1 硬件'], ['#ascendc', '4 绝对差'], ['#tools/s-9.1', '9.1 编译部署']], a2AfterDeployment],
  ['算子开发', [['#ascendc', '4 实现'], ['#architecture', '5 架构'], ['#quantization', '6 精度'], ['#tiling', '7 分块'], ['#tools', '9 调测']]],
  ['模型计算', [['#models', '1 神经网络'], ['#transformer', '2 Transformer'], ['#tiling/s-7.6', '7.6 注意力分块']]],
  ['性能调优', [['#architecture', '5 数据通路'], ['#tiling', '7 分块优化'], ['#tools/s-9.2', '9.2 性能采集']]],
  ['Triton 选修', [['#triton', '3 环境与入门'], ['#triton/s-3.3', '3.3 编程模型'], ['#triton/s-3.4', '3.4 算子实例']]],
];
let route;
let searchOpener;
let searchResponse;
let searchVisible = 6;
let activeResultIndex = -1;
let searchComposing = false;
let searchCompositionPending = false;
let returnSearchFocus = true;
let correctionDisabledFor = '';
let searchLandingGeneration = 0;
let searchLandingController;
let searchNavigationGeneration = 0;
const expandedBranches = new Set();
const formulaResize = new ResizeObserver((entries) => {
  for (const { target } of entries) fitFormula(target);
});
const resourceObservers = [];

async function loadContent() {
  try {
    const response = await fetch(new URL('./content.json', import.meta.url));
    if (!response.ok) throw new Error('content.json HTTP ' + response.status);
    return await response.json();
  } catch (error) {
    main.innerHTML = '<div class="home"><p role="alert">内容加载失败，请刷新页面重试。</p></div>';
    throw error;
  }
}

const contents = book.map((entry) => {
  const byId = new Map(entry.sections.map((section) => [section.id, section]));
  const children = new Map();
  for (const section of entry.sections) {
    if (!children.has(section.parentId)) children.set(section.parentId, []);
    children.get(section.parentId).push(section);
  }
  return { byId, children };
});

const escape = (value) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const icon = (name) => '<span aria-hidden="true" class="glyph glyph-' + name + '"><i></i><i></i><i></i><i></i></span>';
const chapterHref = (id, section = '') => '#' + id + (section ? '/' + section : '');
const chapterNumber = (guide) => guide.number ? '第 ' + Number(guide.number) + ' 章' : '附录';

function sectionTrail(index, sectionId) {
  const trail = [];
  const byId = contents[index]?.byId;
  let section = byId?.get(sectionId);
  while (section) {
    trail.unshift(section);
    section = byId.get(section.parentId);
  }
  return trail;
}

function readRoute() {
  const [id, section] = location.hash.slice(1).split('/');
  if (id === 'curriculum') return { id, section: '', index: -1, trail: [] };
  const index = guides.findIndex((guide) => guide.id === id);
  const trail = sectionTrail(index, section);
  return { id: index === -1 ? 'overview' : id, section, index, trail, page: trail.findLast((item) => item.isPage) };
}

function setNav(open) {
  const visible = open && mobileNav.matches;
  document.body.classList.toggle('nav-open', visible);
  navToggle.setAttribute('aria-expanded', visible);
  navToggle.setAttribute('aria-label', visible ? '关闭章节目录' : '打开章节目录');
  scrim.hidden = !visible;
  sidebar.inert = mobileNav.matches && !visible;
}

function sidebarTree(index, parentId = null) {
  const sections = contents[index].children.get(parentId);
  if (!sections) return '';
  const guide = guides[index];
  return '<ul class="subnav">' + sections.map((section) => {
    const { id, title } = section;
    const branchId = 'branch-' + guide.id + '-' + id;
    const hasChildren = contents[index].children.has(id);
    const open = expandedBranches.has(branchId) || route.trail.includes(section);
    const current = route.section === id ? (section.isPage ? 'page' : 'location') : (route.page === section ? 'page' : '');
    return '<li><div class="subnav-row"><a href="' + chapterHref(guide.id, id) + '"' +
      (current ? ' aria-current="' + current + '"' : '') + '>' + escape(title) + '</a>' +
      (hasChildren ? '<button type="button" class="tree-toggle" aria-label="' + escape(title) + '的小节" aria-controls="' +
        branchId + '" aria-expanded="' + open + '"><i aria-hidden="true"></i></button>' : '') + '</div>' +
      (hasChildren ? '<div id="' + branchId + '"' + (open ? '' : ' hidden') + '>' + sidebarTree(index, id) + '</div>' : '') + '</li>';
  }).join('') + '</ul>';
}

function sidebarChapter(guide, index) {
  const active = route.index === index;
  return '<a class="side-link' + (active ? ' chapter-active' : '') + '" href="#' + guide.id + '"' +
    (active && !route.page ? ' aria-current="page"' : '') + '>' +
    (guide.number ? '<span class="side-number">' + guide.number + '</span>' : icon('math')) +
    '<span>' + escape(guide.title) + '</span></a>' + (active ? sidebarTree(index) : '');
}

function showSidebar() {
  const chapters = guides.slice(0, -1).map((guide, index) =>
    '<li>' + sidebarChapter(guide, index) + '</li>').join('');
  const appendixIndex = guides.length - 1;
  chapterNav.innerHTML = '<a class="side-link side-home" href="#overview"' +
    (route.index < 0 ? ' aria-current="page"' : '') + '>' + icon('book') + '首页</a>' +
    '<p class="nav-caption">章节目录</p><ul>' + chapters + '</ul>' +
    '<div class="nav-appendix">' + sidebarChapter(guides[appendixIndex], appendixIndex) + '</div>';
  const current = chapterNav.querySelector('.subnav [aria-current="location"]') ??
    chapterNav.querySelector('.subnav [aria-current="page"]') ?? chapterNav.querySelector('[aria-current="page"]');
  if (current) {
    const item = current.getBoundingClientRect();
    const rail = sidebar.getBoundingClientRect();
    if (item.bottom > rail.bottom) sidebar.scrollTop += item.bottom - rail.bottom + 16;
    if (item.top < rail.top) sidebar.scrollTop -= rail.top - item.top + 16;
  }
  document.querySelectorAll('[data-top]').forEach((link) => {
    const id = route.index >= 0 && route.id !== 'math' ? 'curriculum' : route.id;
    if (link.dataset.top === id) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
}

function attentionDemo() {
  return '<figure class="attention">' +
    '<div class="figure-head"><div><div class="figure-kicker">交互图解</div><h2>因果注意力</h2></div><span class="shape">4 × 4</span></div>' +
    '<div class="figure-content"><div class="matrix-wrap"><span class="matrix-title">键位置 K</span><div class="matrix" role="group" aria-label="因果掩码矩阵"></div></div>' +
    '<div class="matrix-side"><span class="query-label">查询位置 Q</span><div class="query-buttons" role="group" aria-label="选择查询 token">' +
    [1, 2, 3, 4].map((n) => '<button type="button" data-token="' + n + '" aria-label="第 ' + n + ' 个 token">' + n + '</button>').join('') +
    '</div><p class="query-explanation" aria-live="polite"></p></div></div>' +
    '<figcaption class="legend"><span><i></i>可见位置</span><span><i></i>被掩码屏蔽</span></figcaption></figure>';
}

function updateAttention(figure, token) {
  const cells = ['<span></span>'];
  for (let column = 1; column <= 4; column++) cells.push('<span class="matrix-index">t' + column + '</span>');
  for (let row = 1; row <= 4; row++) {
    cells.push('<span class="matrix-index' + (row === token ? ' current' : '') + '">t' + row + '</span>');
    for (let column = 1; column <= 4; column++) {
      const visible = column <= row;
      cells.push('<span class="matrix-cell ' + (visible ? 'allowed' : 'masked') + (row === token ? ' current-row' : '') +
        '" aria-label="查询 t' + row + '、键 t' + column + '，' + (visible ? '可见' : '屏蔽') + '">' + (visible ? '●' : '–') + '</span>');
    }
  }
  figure.querySelector('.matrix').innerHTML = cells.join('');
  figure.querySelectorAll('[data-token]').forEach((button) =>
    button.setAttribute('aria-pressed', Number(button.dataset.token) === token));
  figure.querySelector('.query-explanation').textContent = token === 1 ? 't1 只能看到自己。' :
    't' + token + ' 可以看到 t1 到 t' + token + '。';
}

function showRoadmap() {
  const links = (steps) => steps.map(([href, label]) => '<a href="' + href + '">' + escape(label) + '</a>').join('');
  const rows = learningPaths.map(([goal, steps, followUp]) => {
    const continuation = followUp ? '<div><span>A2 部署后</span>' + links(followUp) + '</div>' : '';
    return '<li><strong>' + escape(goal) + '</strong><div>' + links(steps) + '</div>' + continuation + '</li>';
  });
  return '<nav class="roadmap" aria-labelledby="roadmap-title"><h2 id="roadmap-title">学习路线</h2><ul>' +
    rows.join('') + '</ul><div class="roadmap-reference"><span>随手查阅</span>' +
    '<a href="#cannbot">8 候选方案审查</a><a href="#math">数学附录</a></div></nav>';
}

function showHome() {
  const chapterCount = guides.filter((guide) => guide.number).length;
  const cards = guides.map((guide) => '<a class="chapter-card" href="#' + guide.id + '">' +
    '<div class="card-top">' + icon(guide.icon) + '<span>' + chapterNumber(guide) + '</span></div>' +
    '<h3>' + escape(guide.title) + '</h3><p>' + escape(guide.summary) + '</p></a>').join('');
  main.innerHTML = '<div class="home"><section class="hero" aria-labelledby="home-title">' +
    '<div class="hero-copy"><h1 id="home-title">算子基础知识</h1>' +
    '<p>第一次写 Ascend C 算子？从一个张量下标出发，跟着一对温度数据走完搬运、计算和写回，再动手找出第一个算错的位置。</p>' +
    '<div class="hero-actions"><a class="button primary" href="' + tensorStart + '">从张量开始</a><a class="button secondary" href="#curriculum">浏览章节</a></div></div>' +
    showRoadmap() + '</section><section id="curriculum" class="curriculum" aria-labelledby="curriculum-title">' +
    '<header class="section-heading"><h2 id="curriculum-title">章节导览</h2><span>' + chapterCount + ' 章 + 数学附录</span></header>' +
    '<div class="chapter-grid">' + cards + '</div></section>' +
    '<footer class="site-footer">算子研习册</footer></div>';
}

function showFlow(diagram) {
  const [title, steps] = diagram;
  return '<figure class="flow"><figcaption>' + escape(title) + '</figcaption><ol>' + steps.map(([name, description]) =>
    '<li><strong>' + escape(name) + '</strong><span>' + escape(description) + '</span></li>').join('') + '</ol></figure>';
}

function showTable(guide) {
  const [heading, label, rows] = guide.table;
  return '<div class="table-scroll" tabindex="0"><table><thead><tr><th scope="col">' + escape(heading) + '</th><th scope="col">' + escape(label) +
    '</th></tr></thead><tbody>' + rows.map(([name, detail]) => '<tr><th scope="row">' + escape(name) + '</th><td>' + escape(detail) + '</td></tr>').join('') +
    '</tbody></table></div>';
}

function topicList(index, sections) {
  const { id } = guides[index];
  return '<ul class="topic-list' + (sections.length >= 6 ? ' topic-list-wide' : '') + '">' + sections.map((section) => {
    const count = contents[index].children.get(section.id)?.length ?? 0;
    return '<li><a href="' + chapterHref(id, section.id) + '"><strong>' + escape(section.title) + '</strong>' +
      (count ? '<small>' + count + ' 个小节</small>' : '') + '</a></li>';
  }).join('') + '</ul>';
}

function neighbor(href, title, label) {
  return href ? '<a href="' + href + '"><small>' + label + '</small><strong>' + escape(title) + '</strong></a>' : '<span></span>';
}

function articleLayout(body, toc) {
  main.innerHTML = '<div class="reader"><article class="article">' + body +
    '</article>' + (toc ? '<aside class="article-toc"><nav aria-label="本页目录"><p>本页目录</p><ul>' +
      toc + '</ul></nav></aside>' : '') + '</div>';
}

function tocLink(id, target, label) {
  return '<li><a href="' + chapterHref(id, target) + '">' + escape(label) + '</a></li>';
}

function breadcrumb(items, label) {
  return '<nav class="breadcrumb" aria-label="当前位置"><ol>' + items.map(([href, title]) =>
    '<li><a href="' + href + '">' + escape(title) + '</a></li>').join('') +
    '<li aria-current="page">' + escape(label) + '</li></ol></nav>';
}

function guideText(index, text) {
  const guide = guides[index];
  // 只链接本章目录中确实存在的编号，附录沿用自己的编号体系。
  return escape(text).replace(/\b\d+(?:\.\d+)+\b/g, (number) => {
    const section = contents[index].byId.get('s-' + number);
    return section ? '<a href="' + chapterHref(guide.id, section.id) + '" aria-label="' +
      escape(section.title) + '">' + number + '</a>' : number;
  });
}

function showChapter(index) {
  const guide = guides[index];
  const entry = book[index];
  const topics = contents[index].children.get(null) ?? [];
  const diagram = guide.id === attentionChapter ? attentionDemo() :
    (guide.diagram ? showFlow(guide.diagram) : '');
  const prev = guides[index - 1];
  const next = guides[index + 1];
  articleLayout(breadcrumb([['#curriculum', '章节导览']], chapterNumber(guide)) +
    '<header class="article-heading"><h1 id="chapter-' + guide.id + '">' + escape(guide.title) + '</h1><p>' + guideText(index, guide.intro) + '</p></header>' +
    (topics.length ? '<section id="full-chapter"><h2>本章小节</h2>' + topicList(index, topics) + '</section>' : '') +
    '<section id="guide"><h2>入门图解</h2>' + diagram + showTable(guide) + '</section>' +
    (entry.html ? '<section class="prose">' + entry.html + '</section>' : '') +
    '<section id="exercise"><h2>动手想一想</h2><details class="exercise"><summary>' + escape(guide.exercise[0]) +
    '</summary><p>' + escape(guide.exercise[1]) + '</p></details></section>' +
    (guide.links ? '<section id="reading"><h2>延伸阅读</h2><ul class="reading">' + guide.links.map(([label, url]) =>
      '<li><a href="' + escape(url) + '">' + escape(label) + '</a></li>').join('') + '</ul></section>' : '') +
    '<nav class="pagination" aria-label="相邻章节">' +
      neighbor(prev && chapterHref(prev.id), prev?.title, '上一章') + neighbor(next && chapterHref(next.id), next?.title, '下一章') +
    '</nav>',
    (topics.length ? tocLink(guide.id, 'full-chapter', '本章小节') : '') +
    tocLink(guide.id, 'guide', '入门图解') + tocLink(guide.id, 'exercise', '动手想一想') +
    (guide.links ? tocLink(guide.id, 'reading', '延伸阅读') : ''));
}

function showTopic(index, page) {
  const guide = guides[index];
  const { children } = contents[index];
  const siblings = children.get(page.parentId);
  const position = siblings.indexOf(page);
  const prev = siblings[position - 1];
  const next = siblings[position + 1];
  const trail = sectionTrail(index, page.id).slice(0, -1);
  const subsectionList = children.get(page.id) ?? [];
  const linkedPages = subsectionList.filter((section) => section.isPage);
  const anchors = [];

  function renderSubsections(sections, level) {
    return sections.filter((section) => !section.isPage).map((section) => {
      anchors.push(section);
      const nested = children.get(section.id) ?? [];
      return '<h' + level + ' id="' + section.id + '">' + escape(section.title) + '</h' + level + '>' +
        section.html + renderSubsections(nested, level + 1);
    }).join('');
  }

  const lead = guide.topics?.[page.id];
  const subsections = renderSubsections(subsectionList, 2);
  const allOutline = anchors.length && anchors.every((section) => !section.html);
  const status = allOutline ? '<p class="section-status">以下小节为原稿提纲。</p>' : '';
  const prose = (lead ? '<p class="topic-lead">' + guideText(index, lead) + '</p>' : '') + page.html + status + subsections;
  const body = '<header class="article-heading topic-heading"><h1 id="' + page.id + '">' + escape(page.title) + '</h1></header>' +
    (prose ? '<section class="prose' + (allOutline ? ' outline-prose' : '') + '">' + prose + '</section>' : '') +
    (linkedPages.length ? '<section id="topic-list"><h2>小节目录</h2>' + topicList(index, linkedPages) + '</section>' : '');
  articleLayout(breadcrumb([['#curriculum', '章节导览'], [chapterHref(guide.id), guide.title],
    ...trail.map((section) => [chapterHref(guide.id, section.id), section.title])], page.id.slice(2)) + body +
    '<nav class="pagination" aria-label="相邻小节">' +
    neighbor(prev && chapterHref(guide.id, prev.id), prev?.title, '上一节') +
    neighbor(next && chapterHref(guide.id, next.id), next?.title, '下一节') + '</nav>',
    anchors.filter((section) => section.parentId === page.id).map((section) => tocLink(guide.id, section.id, section.title)).join(''));
}

// 过长的公式保留可读字号，剩余部分在公式内横向滚动。
const minimumFormulaScale = 0.85;
function fitFormula(block) {
  const formula = block.firstElementChild;
  formula.style.zoom = 1;
  const width = formula.getBoundingClientRect().width;
  if (width > block.clientWidth && block.clientWidth > 0) {
    formula.style.zoom = Math.max(minimumFormulaScale, block.clientWidth / width);
  }
  if (block.scrollWidth > block.clientWidth) block.tabIndex = 0;
  else block.removeAttribute('tabindex');
}

// A newly created iframe has a complete about:blank document. Measuring it
// feeds the iframe's height plus the default body margins back into itself.
function resourceReady(frame) {
  const doc = frame.contentDocument;
  return doc?.readyState === 'complete' && doc.URL !== 'about:blank' && Boolean(doc.body);
}

function mountResource(frame) {
  const mount = () => {
    if (!frame.isConnected || !resourceReady(frame)) return;
    frame.removeEventListener('load', mount);
    const link = document.createElement('a');
  link.href = frame.src;
  link.target = '_blank';
  link.rel = 'noopener';
  link.textContent = '单独打开';
  link.setAttribute('aria-label', '在新窗口打开' + frame.title);
  frame.closest('figure').querySelector('figcaption').append(link);
    const { documentElement, body } = frame.contentDocument;
    const theme = getComputedStyle(document.documentElement);
    const tokens = {
      surface: 'card', 'surface-muted': 'rail', text: 'ink', 'text-muted': 'muted', border: 'rule',
      brand: 'accent', 'brand-soft': 'sage', 'brand-text': 'sage-ink', 'chart-series-1': 'sage-ink',
      'font-sans': 'sans', 'font-mono': 'mono',
    };
    documentElement.dataset.embedded = '';
    for (const [name, token] of Object.entries(tokens)) {
      documentElement.style.setProperty('--' + name, theme.getPropertyValue('--' + token));
    }
    const resize = () => {
      if (!frame.isConnected || frame.contentDocument?.body !== body) return;
      const { marginTop, marginBottom } = frame.contentWindow.getComputedStyle(body);
      const height = Math.max(body.scrollHeight, body.getBoundingClientRect().height);
      frame.style.height = Math.ceil(height + parseFloat(marginTop) + parseFloat(marginBottom)) + 'px';
    };
    const observer = new ResizeObserver(resize);
    observer.observe(body);
    resourceObservers.push(observer);
    resize();
  };
  if (resourceReady(frame)) mount();
  else frame.addEventListener('load', mount);
}

function renderRoute(initial = false) {
  cancelSearchLanding();
  const previous = route;
  route = readRoute();
  const changedPage = !previous || previous.index !== route.index || previous.page !== route.page;
  setNav(false);
  showSidebar();
  if (changedPage) {
    formulaResize.disconnect();
    for (const observer of resourceObservers.splice(0)) observer.disconnect();
    if (route.index < 0) showHome();
    else if (route.page) showTopic(route.index, route.page);
    else showChapter(route.index);
    main.querySelectorAll('.attention').forEach((figure) => updateAttention(figure, 3));
    main.querySelectorAll('.math-display').forEach((block) => {
      fitFormula(block);
      formulaResize.observe(block);
    });
    main.querySelectorAll('.resource-embed iframe').forEach(mountResource);
  }
  document.title = route.index < 0 ? '算子研习册 · 算子基础知识' :
    (route.page?.title ?? guides[route.index].title) + ' · 算子研习册';
  const target = document.getElementById(route.id === 'curriculum' ? 'curriculum' : route.section || '');
  if (target) {
    target.tabIndex = -1;
    if (!initial) target.focus({ preventScroll: true });
    target.scrollIntoView();
  } else {
    if (!initial) main.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
}

const quickQueries = ['UB 是什么', '尾块怎么处理', '没有 NPU 怎么采集性能'];

function element(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function appendHighlighted(parent, text, terms, prefixes = []) {
  for (const segment of highlightText(text, terms, prefixes)) {
    const node = segment.marked ? document.createElement('mark') : document.createTextNode(segment.text);
    if (segment.marked) node.textContent = segment.text;
    parent.append(node);
  }
}

function setActiveResult(index, reveal = true) {
  const links = [...searchResults.querySelectorAll('[role="option"]')];
  if (!links.length) {
    activeResultIndex = -1;
    searchInput.removeAttribute('aria-activedescendant');
    return;
  }
  activeResultIndex = (index + links.length) % links.length;
  for (const [linkIndex, link] of links.entries()) {
    const active = linkIndex === activeResultIndex;
    link.setAttribute('aria-selected', active);
    if (active) {
      searchInput.setAttribute('aria-activedescendant', link.id);
      if (reveal) link.scrollIntoView({ block: 'nearest' });
    }
  }
}

function quickSearchButtons(queries) {
  const list = element('div', 'search-quick');
  for (const query of queries) {
    const button = element('button', 'query-chip', query);
    button.type = 'button';
    button.dataset.searchQuery = query;
    list.append(button);
  }
  return list;
}

function renderQuickSearches() {
  searchResults.replaceChildren();
  searchInput.setAttribute('aria-expanded', 'false');
  searchResults.append(element('p', 'results-label', '试试这些问法'));
  searchResults.append(quickSearchButtons(quickQueries));
  const navigation = element('div', 'search-shortcuts');
  const label = element('p', 'results-label', '快速跳转');
  navigation.append(label);
  const list = element('ul', 'shortcut-list');
  for (const guide of guides.slice(0, 4)) {
    const item = document.createElement('li');
    const link = element('a', 'shortcut-result', guide.title);
    link.href = '#' + guide.id;
    item.append(link);
    list.append(item);
  }
  navigation.append(list);
  searchResults.append(navigation);
  activeResultIndex = -1;
}

function renderZeroResults(query, response) {
  searchResults.replaceChildren();
  searchInput.setAttribute('aria-expanded', 'false');
  searchResults.append(element('p', 'search-empty-title', '没有找到“' + query + '”'));
  searchResults.append(element('p', 'search-empty-copy', '可以改用更短的术语，或从下面的常用概念重新开始。'));
  searchResults.append(quickSearchButtons(['UB', 'Tiling', 'Softmax', '尾块']));
  const copy = element('button', 'quiet-action', '复制未解决问题');
  copy.type = 'button';
  copy.dataset.copyQuery = query;
  searchResults.append(copy);
  if (response.analysis.tokens.length) {
    const terms = response.analysis.tokens.filter((token) => !token.expanded && !token.corrected)
      .slice(0, 4).map((token) => token.label);
    if (terms.length) searchResults.append(element('p', 'search-hint', '已尝试：' + terms.join('、')));
  }
}

function appendSpellingHints(response, query) {
  if (response.corrections.length) {
    const hint = element('div', 'search-correction');
    const changes = response.corrections.map(({ original, replacement }) => original + ' → ' + replacement);
    hint.append(document.createTextNode('已自动纠正 ' + changes.join('、') + '。'));
    const original = element('button', 'inline-link', '按原词再搜');
    original.type = 'button';
    original.dataset.useOriginal = query;
    hint.append(original);
    searchResults.append(hint);
  }
  if (response.ambiguousCorrections.length) {
    const choices = response.ambiguousCorrections
      .flatMap((correction) => correction.alternatives ?? [correction.replacement]);
    searchResults.append(element('p', 'search-hint',
      '可能的拼写：' + [...new Set(choices)].join('、') + '。请补全关键词后再搜。'));
  }
}

function resultCountLabel(response) {
  if (response.counts.complete && response.counts.partial) {
    return '找到 ' + response.counts.complete + ' 条完整匹配，另有 ' +
      response.counts.partial + ' 条相关内容';
  }
  if (response.counts.complete) return '找到 ' + response.counts.complete + ' 条匹配';
  return '未找到完整匹配，以下 ' + response.counts.partial + ' 条仅匹配部分关键词';
}

function partialResultHint(response) {
  const partial = response.results.filter((result) => result.group === 'partial');
  if (!partial.length) return '';
  const signatures = partial.map((result) => JSON.stringify({
    matched: [...result.matched].sort(),
    missing: [...result.missingRequired].sort(),
  }));
  const allSame = signatures.every((signature) => signature === signatures[0]);
  const first = partial[0];
  if (allSame && first.missingRequired.length) {
    return '未找到包含 ' + first.missingRequired.join('、') + ' 的完整匹配。以下结果仅匹配 ' +
      (first.matched.length ? first.matched.join('、') : '部分关键词') + '。';
  }
  return '未找到同时满足全部条件的结果。以下内容仅匹配部分关键词，具体命中项见各条结果。';
}

function renderSearch({ reset = false, useCorrections = true, preserveActive = 0, preserveScroll } = {}) {
  const query = searchInput.value.trim();
  if (reset && query !== correctionDisabledFor) correctionDisabledFor = '';
  if (!query) {
    searchResponse = undefined;
    renderQuickSearches();
    return;
  }
  searchResponse = search(searchCorpus, query, {
    initialLimit: 6,
    perPage: 2,
    corrections: useCorrections && correctionDisabledFor !== query,
  });
  if (reset) searchVisible = searchResponse.initialLimit;
  materializeSearchDetails(searchResponse, searchVisible);
  searchResults.replaceChildren();
  searchInput.setAttribute('aria-expanded', String(searchResponse.results.length > 0));
  if (!searchResponse.results.length) {
    renderZeroResults(query, searchResponse);
    appendSpellingHints(searchResponse, query);
    return;
  }
  appendSpellingHints(searchResponse, query);
  searchResults.append(element('p', 'results-label', resultCountLabel(searchResponse)));
  if (!searchResponse.counts.complete && searchResponse.counts.partial) {
    searchResults.append(element('p', 'partial-result-hint', partialResultHint(searchResponse)));
  }
  const list = element('ul');
  list.id = 'search-list';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', '搜索结果');
  let partialSectionAdded = false;
  for (const [index, result] of searchResponse.results.slice(0, searchVisible).entries()) {
    if (result.group === 'partial' && !partialSectionAdded) {
      const divider = document.createElement('li');
      divider.className = 'result-section-label';
      divider.setAttribute('role', 'presentation');
      divider.textContent = searchResponse.counts.complete ? '相关内容' : '部分匹配结果';
      list.append(divider);
      partialSectionAdded = true;
    }
    const item = document.createElement('li');
    item.setAttribute('role', 'presentation');
    const link = element('a', 'search-result');
    link.href = result.hash;
    link.id = 'search-option-' + index;
    link.dataset.resultIndex = index;
    link.dataset.resultGroup = result.group;
    link.setAttribute('role', 'option');
    link.setAttribute('aria-selected', 'false');
    link.setAttribute('aria-label', result.title + '，' + result.path);
    const heading = element('span', 'search-result-heading');
    const title = element('strong');
    appendHighlighted(title, result.title, result.highlightTerms, result.highlightPrefixes);
    heading.append(title);
    if (result.statusLabel) heading.append(element('span', 'result-status', result.statusLabel));
    link.append(heading);
    if (result.path) link.append(element('small', 'search-result-path', result.path));
    if (result.snippet) {
      const snippet = element('small', 'search-result-snippet');
      appendHighlighted(snippet, result.snippet, result.highlightTerms, result.highlightPrefixes);
      link.append(snippet);
    }
    if (result.matched.length) {
      const matchLabel = result.group === 'partial' ? '部分匹配：' : '匹配：';
      link.append(element('span', 'result-match', result.recommendation ? '重点推荐' :
        matchLabel + result.matched.slice(0, 3).join('、')));
    }
    item.append(link);
    list.append(item);
  }
  searchResults.append(list);
  if (searchResponse.results.length > searchVisible) {
    const more = element('button', 'more-results', '查看更多');
    more.type = 'button';
    more.dataset.moreResults = '';
    searchResults.append(more);
  }
  setActiveResult(Math.min(preserveActive, searchResponse.results.length - 1), false);
  // Apply this render's position synchronously so a stale frame cannot undo user scrolling.
  searchResults.scrollTop = preserveScroll ?? 0;
}

function sectionScope(heading) {
  const container = heading.closest('.article-heading');
  if (container) {
    const nodes = [heading, ...container.querySelectorAll('p, li, pre, tr, figcaption, blockquote')];
    let node = container.nextElementSibling;
    while (node && !node.matches('.article-heading')) {
      nodes.push(node);
      node = node.nextElementSibling;
    }
    return nodes;
  }
  const level = Number(heading.tagName.slice(1));
  const nodes = [heading];
  let node = heading.nextElementSibling;
  while (node) {
    const siblingLevel = /^H[1-6]$/.test(node.tagName) ? Number(node.tagName.slice(1)) : undefined;
    if (siblingLevel && siblingLevel <= level) break;
    nodes.push(node);
    node = node.nextElementSibling;
  }
  return nodes;
}

function findAnswerCell(scope, match) {
  if (!match) return undefined;
  const equal = (cells, expected) => cells.length === expected.length &&
    expected.every((value, i) => normalizeText(cells[i].textContent) === normalizeText(value));
  for (const node of scope) {
    const tables = node.matches('table') ? [node] : node.querySelectorAll('table');
    for (const table of tables) {
      if (!table.tHead || !equal(table.tHead.rows[0].cells, match.headers)) continue;
      const row = [...table.tBodies].flatMap(body => [...body.rows]).find(row => equal(row.cells, match.cells));
      if (row) return row.cells[match.column];
    }
  }
}

function findAnchorCandidate(scope, result) {
  const anchor = normalizeText(result.anchorText);
  const pieces = anchor.split(/\s+/).filter((piece) => piece.length >= 2);
  const selector = result.snippetKind === 'table' ?
    'p, li, pre, tr, table, figcaption, blockquote, td, th' :
    'p, li, pre, tr, figcaption, blockquote, td, th';
  const candidates = [...new Set(scope.flatMap((node) => [
    ...(node.matches(selector) ? [node] : []),
    ...node.querySelectorAll(selector),
  ]))];
  let best;
  let bestScore = 0;
  for (const candidate of candidates) {
    const text = normalizeText(candidate.textContent);
    if (!text || (!anchor && result.snippetKind !== 'status' &&
        !['code', 'table', 'list'].includes(result.snippetKind))) continue;
    if (anchor && text.includes(anchor)) return candidate;
    const score = pieces.reduce((sum, piece) => sum + (text.includes(piece) ? 1 : 0), 0);
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return bestScore >= Math.min(2, pieces.length) ? best : undefined;
}

function clearSearchLandmark() {
  for (const cell of document.querySelectorAll('[data-search-cell]')) delete cell.dataset.searchCell;
  document.querySelectorAll('[data-search-landmark]').forEach((node) => {
    delete node.dataset.searchLandmark;
    node.removeAttribute('tabindex');
  });
}

function rangeForNeedle(container, needle) {
  const target = normalizeText(needle).slice(0, 120);
  if (!target) return undefined;
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const nodes = [];
  let text = '';
  let node;
  while ((node = walker.nextNode())) {
    nodes.push({ node, start: text.length });
    text += node.data;
  }
  const normalizedText = text.toLowerCase();
  let index = -1;
  let length = 0;
  for (const candidate of [target, ...target.split(/\s+/).filter((part) => part.length >= 2)]) {
    index = normalizedText.indexOf(candidate.toLowerCase());
    if (index !== -1) {
      length = candidate.length;
      break;
    }
  }
  if (index === -1) return undefined;
  const endOffset = index + length;
  let startNode;
  let endNode;
  let startOffset;
  let endOffsetInNode;
  for (const entry of nodes) {
    const nodeEnd = entry.start + entry.node.data.length;
    if (!startNode && index >= entry.start && index < nodeEnd) {
      startNode = entry.node;
      startOffset = index - entry.start;
    }
    if (endOffset > entry.start && endOffset <= nodeEnd) {
      endNode = entry.node;
      endOffsetInNode = endOffset - entry.start;
      break;
    }
  }
  if (!startNode || !endNode) return undefined;
  const range = document.createRange();
  range.setStart(startNode, startOffset);
  range.setEnd(endNode, endOffsetInNode);
  return range;
}

function cancelSearchLanding() {
  searchLandingController?.cancel();
  searchLandingController = undefined;
  searchLandingGeneration++;
}

function stabilizeSearchLanding(result, target, cell) {
  main.dataset.searchLandingState = 'pending';
  const generation = ++searchLandingGeneration;
  const range = cell ? undefined : rangeForNeedle(target, result.anchorText);
  const frames = [...main.querySelectorAll('.resource-embed iframe')];
  const pendingFrames = new Set(frames.filter(frame => !resourceReady(frame)));
  let animationFrame = 0;
  let stableFrames = 0;
  const observer = new ResizeObserver(() => schedule());
  observer.observe(document.body);
  observer.observe(main);
  const deadline = setTimeout(() => finish(), 2000);

  function ensurePosition() {
    if (generation !== searchLandingGeneration || location.hash !== result.hash) return finish();
    const rect = range?.getBoundingClientRect();
    const targetRect = rect && rect.height ? rect : (cell ?? target).getBoundingClientRect();
    const topbar = document.querySelector('.topbar')?.getBoundingClientRect();
    const safeTop = (topbar?.bottom ?? 0) + 18;
    const desiredTop = Math.max(safeTop, Math.min(180, innerHeight * 0.22));
    if (targetRect.top < safeTop || targetRect.top > innerHeight * 0.62 ||
        targetRect.bottom > innerHeight - 20) {
      window.scrollBy(0, targetRect.top - desiredTop);
    }
  }

  function finish(state = 'stable') {
    if (generation !== searchLandingGeneration) return;
    searchLandingGeneration++;
    main.dataset.searchLandingState = state;
    observer.disconnect();
    main.removeEventListener('load', onResourceLoad, true);
    clearTimeout(deadline);
    cancelAnimationFrame(animationFrame);
    searchLandingController = undefined;
  }

  function scheduleCorrection() {
    if (generation !== searchLandingGeneration) return;
    cancelAnimationFrame(animationFrame);
    animationFrame = requestAnimationFrame(() => {
      ensurePosition();
      stableFrames++;
      if (pendingFrames.size === 0 && stableFrames >= 5) finish();
      else scheduleCorrection();
    });
  }

  function schedule() {
    stableFrames = 0;
    scheduleCorrection();
  }

  function onResourceLoad(event) {
    if (pendingFrames.has(event.target) && resourceReady(event.target)) pendingFrames.delete(event.target);
    schedule();
  }

  // Element load events reach the document tree but do not bubble to window.
  main.addEventListener('load', onResourceLoad, true);
  target.tabIndex = -1;
  target.focus({ preventScroll: true });
  searchLandingController = { cancel: () => finish('cancelled') };
  schedule();
}

function landOnSearchResult(result) {
  const sectionId = result.hash.split('/')[1];
  const heading = sectionId ? document.getElementById(sectionId) :
    document.getElementById('chapter-' + result.chapterId) ?? main.querySelector('.article-heading h1');
  if (!heading) return;
  const scope = sectionScope(heading);
  const cell = findAnswerCell(scope, result.tableMatch);
  const anchor = normalizeText(result.anchorText);
  const titleHasMatchedTerm = result.matched.some((term) =>
    normalizeText(term).length >= 2 && normalizeText(result.title).includes(normalizeText(term)));
  const anchorHasMatchedTerm = result.matched.some((term) =>
    normalizeText(term).length >= 2 && anchor.includes(normalizeText(term)));
  const target = result.isNavigation || (titleHasMatchedTerm && !anchorHasMatchedTerm) ? heading :
    cell?.closest('table') ?? findAnchorCandidate(scope, result) ?? heading;
  clearSearchLandmark();
  target.dataset.searchLandmark = '';
  if (cell) cell.dataset.searchCell = '';
  (cell ?? target).scrollIntoView({ block: 'center', inline: 'nearest' });
  stabilizeSearchLanding(result, target, cell);
}

function navigateSearchResult(result) {
  returnSearchFocus = false;
  cancelSearchLanding();
  main.dataset.searchLandingState = 'navigating';
  const navigationGeneration = ++searchNavigationGeneration;
  clearSearchLandmark();
  const sameHash = location.hash === result.hash;
  if (sameHash) renderRoute();
  else location.hash = result.hash;
  dialog.close();
  const waitForTarget = (attempt = 0) => {
    if (navigationGeneration !== searchNavigationGeneration || location.hash !== result.hash) return;
    const sectionId = result.hash.split('/')[1];
    const heading = sectionId ? document.getElementById(sectionId) :
      document.getElementById('chapter-' + result.chapterId) ?? main.querySelector('.article-heading h1');
    if (heading) {
      landOnSearchResult(result);
    } else if (attempt < 120) {
      requestAnimationFrame(() => waitForTarget(attempt + 1));
    } else {
      main.dataset.searchLandingState = 'cancelled';
    }
  };
  requestAnimationFrame(() => waitForTarget());
}

function navigateShortcut(hash) {
  returnSearchFocus = false;
  searchNavigationGeneration++;
  cancelSearchLanding();
  main.dataset.searchLandingState = 'navigating';
  clearSearchLandmark();
  if (location.hash === hash) renderRoute();
  else location.hash = hash;
  dialog.close();
}

function openSearch() {
  if (dialog.open) return;
  searchNavigationGeneration++;
  cancelSearchLanding();
  searchOpener = document.activeElement;
  returnSearchFocus = true;
  searchInput.value = '';
  searchCompositionPending = false;
  renderSearch({ reset: true });
  dialog.showModal();
  searchInput.focus();
}

navToggle.addEventListener('click', () => setNav(!document.body.classList.contains('nav-open')));
scrim.addEventListener('click', () => { setNav(false); navToggle.focus(); });
mobileNav.addEventListener('change', () => setNav(false));
sidebar.addEventListener('click', (event) => {
  const toggle = event.target.closest('.tree-toggle');
  if (toggle) {
    const id = toggle.getAttribute('aria-controls');
    const open = toggle.getAttribute('aria-expanded') === 'false';
    toggle.setAttribute('aria-expanded', open);
    document.getElementById(id).hidden = !open;
    if (open) expandedBranches.add(id);
    else expandedBranches.delete(id);
  }
  if (event.target.closest('a')?.hash === location.hash) setNav(false);
});
document.querySelector('[data-search]').addEventListener('click', openSearch);
document.querySelector('#close-search').addEventListener('click', () => dialog.close());
dialog.addEventListener('close', () => {
  if (returnSearchFocus && document.activeElement === document.body) {
    searchOpener?.focus({ preventScroll: true });
  }
  returnSearchFocus = true;
});
searchInput.addEventListener('compositionstart', () => {
  searchComposing = true;
});
searchInput.addEventListener('compositionend', () => {
  searchComposing = false;
  searchCompositionPending = true;
  requestAnimationFrame(() => {
    searchCompositionPending = false;
    renderSearch({ reset: true });
  });
});
searchInput.addEventListener('input', () => {
  if (searchComposing || searchCompositionPending) return;
  renderSearch({ reset: true });
});
searchInput.addEventListener('keydown', (event) => {
  if (searchComposing || searchCompositionPending || event.isComposing || event.keyCode === 229) {
    if (event.key === 'Enter') event.preventDefault();
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    const active = searchResults.querySelector('[role="option"][aria-selected="true"]') ??
      searchResults.querySelector('[role="option"]');
    if (active) {
      const result = searchResponse?.results[Number(active.dataset.resultIndex)];
      if (result) navigateSearchResult(result);
    }
  } else if (event.key === 'Escape') {
    event.preventDefault();
    dialog.close();
  } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    setActiveResult(activeResultIndex + (event.key === 'ArrowDown' ? 1 : -1));
  } else if (event.key === 'Home' && searchResults.querySelector('[role="option"]')) {
    event.preventDefault();
    setActiveResult(0);
  } else if (event.key === 'End' && searchResults.querySelector('[role="option"]')) {
    event.preventDefault();
    setActiveResult(searchResults.querySelectorAll('[role="option"]').length - 1);
  }
});
// Scrolling with the keyboard can fire pointerover under a stationary cursor.
// Only real pointer movement should take selection back from the keyboard.
searchResults.addEventListener('pointermove', (event) => {
  if (event.pointerType === 'touch') return;
  const link = event.target.closest('[role="option"]');
  if (link && Number(link.dataset.resultIndex) !== activeResultIndex) {
    setActiveResult(Number(link.dataset.resultIndex), false);
  }
});
searchResults.addEventListener('keydown', (event) => {
  const link = event.target.closest('[role="option"]');
  if (!link || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const links = [...searchResults.querySelectorAll('[role="option"]')];
  const current = Number(link.dataset.resultIndex);
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? links.length - 1 :
    (current + (event.key === 'ArrowDown' ? 1 : -1) + links.length) % links.length;
  setActiveResult(next);
  links[next]?.focus();
});
searchResults.addEventListener('click', async (event) => {
  const queryButton = event.target.closest('[data-search-query]');
  if (queryButton) {
    searchInput.value = queryButton.dataset.searchQuery;
    renderSearch({ reset: true });
    searchInput.focus();
    return;
  }
  const shortcut = event.target.closest('.shortcut-result');
  if (shortcut) {
    event.preventDefault();
    navigateShortcut(shortcut.hash);
    return;
  }
  const useOriginal = event.target.closest('[data-use-original]');
  if (useOriginal) {
    correctionDisabledFor = useOriginal.dataset.useOriginal;
    renderSearch({ reset: true, useCorrections: false });
    searchInput.focus();
    return;
  }
  if (event.target.closest('[data-more-results]')) {
    const preserveScroll = searchResults.scrollTop;
    searchVisible += 6;
    renderSearch({ preserveActive: activeResultIndex, preserveScroll });
    return;
  }
  const copy = event.target.closest('[data-copy-query]');
  if (copy) {
    try {
      await navigator.clipboard.writeText(copy.dataset.copyQuery);
      copy.textContent = '已复制';
    } catch {
      searchInput.select();
      copy.textContent = '已选中搜索词';
    }
    setTimeout(() => { copy.textContent = '复制未解决问题'; }, 1600);
    return;
  }
  const link = event.target.closest('[role="option"]');
  const result = link && searchResponse?.results[Number(link.dataset.resultIndex)];
  if (result) {
    event.preventDefault();
    navigateSearchResult(result);
  }
});
document.addEventListener('keydown', (event) => {
  if (searchLandingController && ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight',
    'PageDown', 'PageUp', 'Home', 'End', ' '].includes(event.key)) {
    cancelSearchLanding();
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    openSearch();
  }
  if (event.key === 'Escape' && document.body.classList.contains('nav-open')) {
    setNav(false);
    navToggle.focus();
  }
});
window.addEventListener('wheel', () => cancelSearchLanding(), { passive: true, capture: true });
window.addEventListener('touchmove', () => cancelSearchLanding(), { passive: true, capture: true });
window.addEventListener('touchstart', () => cancelSearchLanding(), { passive: true, capture: true });
document.addEventListener('pointerdown', () => cancelSearchLanding(), { passive: true, capture: true });
document.addEventListener('focusin', (event) => {
  if (searchLandingController && event.target !== document.querySelector('[data-search-landmark]')) {
    cancelSearchLanding();
  }
}, true);
document.querySelector('.skip').addEventListener('click', (event) => {
  event.preventDefault();
  main.focus();
});
main.addEventListener('click', async (event) => {
  const token = event.target.closest('[data-token]');
  if (token) updateAttention(token.closest('.attention'), Number(token.dataset.token));
  const button = event.target.closest('[data-copy]');
  if (!button) return;
  const code = button.closest('.code-block').querySelector('code');
  try {
    await navigator.clipboard.writeText(code.textContent);
    button.textContent = '已复制';
  } catch {
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(code);
    selection.removeAllRanges();
    selection.addRange(range);
    button.textContent = '已选中文本';
  }
  setTimeout(() => { button.textContent = '复制'; }, 1600);
});
window.addEventListener('hashchange', () => renderRoute());
renderRoute(true);
