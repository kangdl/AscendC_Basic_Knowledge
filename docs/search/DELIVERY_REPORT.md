# 算子研习册静态搜索 R01–R11 修复交付报告

> 第二轮代码检视及其 S01–S10 修复见 [ROUND2_REPORT.md](ROUND2_REPORT.md)。

报告中的路径均相对于仓库根目录。本次未提交、未推送、未发布，也未触发 GitHub Pages 部署。

## 基线与保护

- 分支：`pages-deploy`
- 起始 HEAD：`cdc5a87`（与 `origin/pages-deploy`、`origin/main` 一致）
- 教材规模：10 个章节入口、363 个小节、373 条可定位记录、最高 5 级标题
- 起始工作区：仅存在用户提供的未跟踪目录 `docs/search/`；未执行清理、重置或强制切换
- 旧版快照：[baseline-old.json](baseline-old.json)
- 旧版快照脚本：[tests/baseline-search.mjs](../../sites/operator-foundations/tests/baseline-search.mjs) 仅允许在旧版语料上运行，新版构建上会拒绝覆盖

## 交付内容

| 文件 | 改动 |
| --- | --- |
| `sites/operator-foundations/build.mjs` | 复用 Markdown 块解析，生成带段落边界的 `searchText`、表格/代码/图注分段元数据、完整 hash 与内容状态；构建期校验词表、意图条件和推荐目标 |
| `sites/operator-foundations/search-terms.json` | 21 个等价概念、8 组问法意图、7 组条件扩展、14 组推荐规则；源文件不发布 |
| `sites/operator-foundations/search-validation.mjs` | 页面结构、完整 hash、父子关系、同章后代和推荐目标校验，可独立用于小型夹具测试 |
| `sites/operator-foundations/src/search.js` | 完整结果集、阅读页分组、数字/型号/单位、设备极性和 API 硬约束、连续前缀、有效纠错、按需摘要物化、分字段 BM25、推荐分组与原文摘要 |
| `sites/operator-foundations/src/app.js` | 全量可展开结果、稳定展开滚动、快捷链接统一跳转、纠错原词恢复、安全高亮、标题/正文精确落点与键盘交互 |
| `sites/operator-foundations/src/index.html` | 搜索输入补充 combobox APG 关联属性 |
| `sites/operator-foundations/src/styles.css` | 扩展搜索对话框、结果摘要、手机近全屏布局、按钮和空状态；保留现有设计语言 |
| `sites/operator-foundations/resource-path.mjs` | 登记发布的 `search.js` |
| `sites/operator-foundations/package.json` | 声明 ESM，并加入构建、检查、评估、Node 测试和 Playwright 脚本入口 |
| `.github/workflows/deploy.yml` | CI 增加 `search.js` 语法检查、Node 回归和 Playwright 实测 |
| `sites/operator-foundations/tests/search.test.mjs` | 正式指标、反例、泛化改写、高亮映射和 30 ms 纯查询预算 |
| `sites/operator-foundations/tests/search-regression.test.mjs` | R01、R02、R03、R05、R06、R07、R09、R10、R11 的独立夹具与真实教材回归 |
| `sites/operator-foundations/tests/evaluate-search.mjs` | 新旧排名、MRR、纯查询耗时和新版结果快照 |
| `sites/operator-foundations/tests/e2e.mjs` | 自启动预览的桌面/手机 Playwright 回归与截图 |
| `docs/search/ranking-comparison.md` | 32 条查询的旧版前三、新版前三、首个相关名次与通过状态 |
| `docs/search/results-new.json` | 新版逐条结构化结果与指标 |
| `docs/search/browser-results.json` | 浏览器、视口、断言、耗时、网络请求和限制说明 |

构建产物的内容状态为：`content` 314、`directory` 27、`outline` 22。目录节点保留导航价值，末级无正文节点显示“仅提纲”，推荐目标不能指向无内容提纲。

## 检视意见落实

| 编号 | 修复结果 | 回归证据 |
| --- | --- | --- |
| R01 | `chapterId` 与真实 `pageId` 分离，页内锚点归属最近 `isPage`；仅首屏 6 条做多样性限制，导航结果豁免且不占用普通结果名额，后续完整结果不截断、不重排 | Node 75 条合成结果、同页两个导航结果加正文结果、83 条 UB 和 9 条 msOpProf 全量展开；Playwright 校验总数、唯一 hash、顺序和滚动位置 |
| R02 | 架构号、数字型号、`32B`/`192KB` 等数值单位及独立“容量”意图进入词项；原编号导航语义保留 | `2201`、`3510`、`910B`、`910C`、`32B`、`容量`、`192KB`、`256KB`、`2.50` Node 回归 |
| R03 | 同一片段去除概念/受保护词重复；无卡与有卡成为极性硬约束；型号和 API 必须具有真实证据，不能单独命中 UB 就进入精确组 | 无卡采集、有卡上板、A2/A5 大小写、A5+UB+API、未知 API 与 UB 组合测试 |
| R04 | 页面和锚点标题具有稳定 ID；定位从标题开始限定本小节，优先匹配段落、列表、表格行或代码，整篇 article 不再作为命中段落 | Playwright 实测 `msOpProf`、`7.1`、`camodel`、`ai_core-Ascend910_9362` 的落点、可视位置和焦点 |
| R05 | 原词存在或前缀已有候选时不再纠错；纠错词真正参与检索；界面显示实际替换并允许按原词重搜；歧义只提示 | `triton`、`kernal`、`tritn`、`softmx`、歧义合成夹具与 UI 原词恢复 |
| R06 | 末尾至少 3 字母的普通英文词在 NFKC 和小写归一后连续启用前缀，支持大写和尾随标点，完整词停用；裸全大写宏仍优先保护；前缀高亮复用相同边界规则 | 小写与大写连续输入、全角标点、`MAXUBSIZE` 保护、高亮及 Cube/double/public 反例 |
| R07 | 精确推荐要求没有额外主题词；一般推荐要求当前结果覆盖全部核心概念、型号、API 和内容词 | `UB 是什么`、`UB bank 冲突`、`UB GetCoreMemSize`、`A5 UB GetCoreMemSize` |
| R08 | 快捷链接、搜索结果共用关闭和跳转流程；同 hash 重新渲染；示例问法按钮只填词不关闭 | Playwright 鼠标、键盘、触摸快捷入口，同章重复跳转和示例按钮 |
| R09 | 构建移除章节数和词表数硬上限；完整 hash、父子关系、状态和引用由独立校验模块负责 | 新增小节、31 个概念、补全内容和跨章同号合法；重复 hash、冲突词和坏目标仍失败 |
| R10 | 摘要按定义/容量/接口意图优选原文段；表格行与列头关联；行内代码与数学先保护再清理 Markdown | UB 定义、A2/A5 容量、5.6.1 型号归属、调换列序夹具、粗体残留与移动端截图 |
| R11 | 校验统一使用 `contentStatus`；目录后代只在同一章查找；合法章节、正文、目录及提纲分别处理 | 跨章同号目录、提纲目标、空目录、缺失路由和同章合法后代夹具 |

## 验收指标

| 指标 | 旧版 | 新版 | 门槛 | 结果 |
| --- | ---: | ---: | ---: | --- |
| 32 条前三命中 | 12 / 32 | 32 / 32 | ≥ 29 / 32 | 通过 |
| 按各自 `k` 命中 | 11 / 32 | 32 / 32 | ≥ 29 / 32 | 通过 |
| `k=1` 命中 | 3 / 6 | 6 / 6 | 全部通过 | 通过 |
| 问法组前三 | 0 / 8 | 8 / 8 | ≥ 7 / 8 | 通过 |
| MRR@3 | 0.339 | 0.969 | ≥ 0.75 | 通过 |
| Node 纯查询 P95 | 未用旧排序作同口径对比 | 13.60 ms | < 30 ms | 通过 |
| 手机视口输入到绘制 P95 | 未测 | 33.80 ms | ≤ 100 ms | 通过 |
| 查询期间新增网络请求 | 0 | 0 | 0 | 通过 |

分组前三：导航 `8/8`、术语 `8/8`、问法 `8/8`、代码与容错 `8/8`。全部 32 条原始用例的逐项新旧排名见 [ranking-comparison.md](ranking-comparison.md)，无隐藏或移除项。

未纳入固定验收集的泛化检查：

- `片上统一缓冲区主要负责什么` → `#ascendc/s-4.2.1`
- `A5 的统一缓冲区域有多大` → `#architecture/s-5.5.5` / `#architecture/s-5.6.1`
- `没有昇腾卡如何做 profiling` → `#tools/s-9.2.2.3`
- `搬运最后一块数据越界怎么办` → 前三包含 `#tiling/s-7.3.3`
- `softmx 稳定吗` → `#transformer/s-2.2.4`

反例检查：`Cube` 前三不因 `UB` 子串误入定义页；`public`、`double` 不把其中的 `ub` 当作独立 UB 标识符；`A5` 不纠成 A2；`2.50` 不导航到 `2.5`；未知完整 API 不退化搜索其中的 `AscendC`；裸 `2.1` 同时返回 Transformer 与数学附录；仅提纲节点显示状态。

## 构建产物体积

旧 `content.json` 使用与本仓库 `cdc5a87` 教材一致的公开站点文件测量，其余旧文件读取起始 Git 对象。

| 产物 | 旧版字节 | 新版字节 | 变化 |
| --- | ---: | ---: | ---: |
| `content.json` | 2,280,717 | 2,520,665 | +239,948（+10.52%） |
| `app.js` | 22,966 | 35,064 | +12,098 |
| `styles.css` | 24,615 | 27,852 | +3,237 |
| `index.html` | 2,212 | 2,362 | +150 |
| `search.js` | 0 | 37,275 | +37,275 |
| 四项核心总量（content/app/styles/search） | 2,328,298 | 2,620,856 | +292,558（+12.56%） |

新版 `dist/` 共 85 个文件、27,742,837 字节。本轮新增体积主要来自表格行与列头的关联文本、数字/型号词项和完整结果元数据；没有单独的搜索 JSON、测试数据、截图或词表源文件进入发布清单。Mermaid 产物会随样式表 hash 改名，但图表内容本身未重构。

## 浏览器实测

- Chromium `159.0.8154.6`
- 桌面视口：`1365 × 900`
- 手机视口：`390 × 844`、DPR 2、移动端与触控模拟
- 控制台错误、页面异常、手机页面异常均为 0
- 查询期网络请求为 0
- 覆盖：83 条 UB 和 9 条 msOpProf 的全量展开、展开顺序与滚动保持、快捷入口鼠标/键盘/触摸、数字与型号查询、无卡/有卡相反条件、API 约束、纠错与原词恢复、连续前缀、UB bank 与 GetCoreMemSize 具体主题、标题和正文精确落点、裸 `2.1`、全角编号、安全高亮、输入法、断网搜索

代表性截图：

- [桌面 UB 结果](screenshots/desktop-ub-results.png)
- [桌面前缀输入结果](screenshots/desktop-prefix-results.png)
- [桌面全量展开结果](screenshots/desktop-expanded-results.png)
- [桌面五级锚点](screenshots/desktop-five-level-anchor.png)
- [桌面断网结果](screenshots/desktop-offline-results.png)
- [手机结果](screenshots/mobile-results.png)
- [手机零结果](screenshots/mobile-zero-results.png)

已实际查看截图并据此修正摘要从 API 中间截断的问题。手机为 Chromium 设备模拟，输入法测试为浏览器合成组字事件，不等同于真机系统输入法。首版未完成 5 位新人的 20 条盲测，不能据此外推整体成功率。

## 复现命令

在 Windows PowerShell 中执行：

```powershell
Set-Location 'D:\codes\AscendC_Basic_Knowledge\sites\operator-foundations'
npm ci
node build.mjs
node verify-build.mjs
node --check dist/app.js
node --check dist/search.js
node --test --test-concurrency=1 tests/search.test.mjs tests/search-regression.test.mjs
node tests/evaluate-search.mjs
node tests/e2e.mjs
```

本机当前 Codex 运行时未把 `npm.cmd` 放入 PATH，因此本次依赖准备使用了运行时随附包管理器并设置 `--lockfile=false`；仓库 `package-lock.json` 未被改写。标准 Node 环境按上面的 `npm ci` 可复现 CI 路径。

本地预览：

```powershell
Set-Location 'D:\codes\AscendC_Basic_Knowledge\sites\operator-foundations'
node preview.mjs 8765
```

打开 `http://127.0.0.1:8765/AscendC_Basic_Knowledge/`。

## 词表维护

1. 编辑 `sites/operator-foundations/search-terms.json`。
2. 等价概念放入 `aliases`；问法词放入 `intents`；条件扩展放入 `rules`；可点击入口放入 `recommendations`。
3. 条件格式为 `concept:<alias-id>`、`intent:<intent-id>` 或 `model:a2|a3|a5`，不要写整句查询到固定路由。
4. 每次新增规则至少补一条正例和一条误召反例到 `tests/search.test.mjs`。
5. 依次运行 `node build.mjs`、Node 回归、排名评估和 Playwright；构建会拒绝重复词组、无效条件和缺失/提纲推荐目标。

`search-terms.json`、测试和验收数据均在 `sites/operator-foundations` 外或构建不复制的位置，仅合并后的紧凑词表数据进入 `content.json`。浏览器查询不读取测试文件。
