# 算子研习册搜索第三轮检视修复报告

本轮以桌面《算子研习册搜索功能-第三轮代码检视报告》的 T01–T10 为范围。保留 S01、S03、S08 已通过行为，未提交、未推送、未部署。

## 基线与保护

- 分支：`pages-deploy`
- HEAD：`cdc5a87`
- 原始查询 SHA256：`A689405A6570CDA40443C8D68E6CCB1C6129061B922BC3D5AA67E484D2B35186`
- 第三轮修复前快照：[evidence/round3-before](evidence/round3-before)
- 第二轮历史证据：[evidence/round2-before](evidence/round2-before)
- 原始旧版基线：[baseline-old.json](baseline-old.json)

修复前已复制本轮结果、浏览器报告、排名、第二轮报告和全部截图，后续评估没有覆盖历史快照。

## T01–T10 修复结果

| 编号 | 根因与修复 | 主要文件 | 测试名 / 证据 | 修复后结果 |
| --- | --- | --- | --- | --- |
| T01 | 否定词依赖有限短语，`不需要/不用/不使用 NPU`、`没有板卡` 的否定片段还会残留在词项中；改为先识别“否定词 + 设备对象/上板动作”区间，再进入分词和扩展，并对“卡顿/卡片/设备报错/设备故障”等复合词设置边界 | `src/search.js`、`search-terms.json` | `S02 handles short and action-level negation without reversing device intent`；浏览器 `t01SemanticDeviceNegation`、`t01UnrelatedNegationBoundary` | 所有设备不可用问法首选 9.2.2.3；`有 NPU 怎么上板采集` 与“没有报错”仍首选 9.2.2.2；“没有卡顿”“没有设备报错”“设备故障”不再被当成离线条件，`不对齐` 保持普通技术词 |
| T02 | 原首屏多样性跨完整/部分组挑结果，导致部分项越过完整项；改为完整和部分各自做多样性，完整集合始终是结果前缀 | `src/search.js` | `T02 keeps complete matches as a prefix before partial results in every expansion`；浏览器 `t02CompletePrefixGrouping` | `msOpProf 仿真` 等查询在初排、逐次展开和全展开后都不再出现“部分 → 完整”；分隔标题全列表仅一次 |
| T03 | 型号、UB 和容量可从不同段落拼接得分；新增同段有序证据加权：型号/数字、概念和容量单位需在正文段、列表项或关联表格行中共同出现 | `src/search.js`、`src/app.js` | `T03 model and capacity answers must share one source segment`；浏览器 `t03ModelCapacityEvidence` | `910B2 UB 容量/多少` 首选 2.5.2，摘要、锚点和可视表格均显示 910B2、UB、192KB、Vector 核；合成“直接段/分散干扰段”夹具通过 |
| T04 | 浏览器硬编码“1+82”“9 条”等真实教材数量；改为解析完整/部分计数，并与全展开后的组别、唯一 hash、总数独立比对 | `tests/e2e.mjs`、`src/app.js` | 浏览器 `t04DynamicResultCounts`；受控计数夹具 `T02 ... every expansion` | 教材增删不再依赖固定命中数；错报计数、漏项或重复 hash 会导致断言失败 |
| T05 | 前缀完成候选受词频和纯代码词表限制，低频正文 API、短词及仅代码出现的词仍断档；完成候选合并正文词表和代码词表，纠错与前缀使用同一组候选，精确词仍保持边界 | `src/search.js` | `T05 low-frequency and short code identifiers remain complete while typing`；浏览器 `t05LowFrequencyApiPrefix`、`t05BackspacePrefixContinuity` | `GetTil…GetTilingData`、`gettilingdata`、`AddCustomTiling…Data`、`TQu/TQue` 正向与逐字 Backspace 均连续可用，不产生错误纠错；完整 API、未知缩写和大写宏仍受保护 |
| T06 | 小写/全大写 API 已进入 `apiTokens`，但摘要评分读取了不存在的 `normalized` 字段；改为通过 token 的全部规范变体匹配，并提高指定 API 的同段证据权重 | `src/search.js` | `T06 normalized code API is evidence for snippets at every letter case`；浏览器 `t06CaseInsensitiveApiEvidence` | 三种 `UB GetCoreMemSize` 大小写都显示 API 代码摘要，实际焦点和可见 Range 均落在 `GetCoreMemSize` 行 |
| T07 | 异步尺寸校正每帧重新聚焦目标，抢回用户 Tab/Shift+Tab；改为仅初始聚焦一次，后续只滚动，并在 focusin、点击、触摸、滚动、新搜索或路由变化时取消旧任务 | `src/app.js` | 浏览器 `t07DelayedFocusCancellation`，1.2 秒附件延迟记录在 `browser-results.json` | Tab 和 Shift+Tab 后的焦点在附件加载前后保持不变，定位状态变为 `cancelled`；无干预时仍稳定落点 |
| T08 | 自动纠错和歧义提示使用互斥分支；改为两个独立提示块，候选去重且原词恢复按钮绑定当前查询 | `src/app.js` | 浏览器 `t08CombinedSpellingHints`；现有纠错与歧义测试 | `kernal basex` 同时显示 `kernel` 自动纠正和 `basem/basen` 歧义；仅纠错、仅歧义、两者和都没有四种状态通过 |
| T09 | 原完整性与最终 `guidesData` 自洽，错误路由、交换 guide、重复小节和额外 guide 可能通过；新增从 `guides.md` 独立提取路由/原稿章节，三方对照源标题、guide 和 book | `search-validation.mjs`、`build.mjs` | `S09 integrity compares the final corpus with an independent source outline` | 错误路由、交换顺序、尾随重复小节、额外 guide、删除/等量替换 3.8.1、错父节点、重复路由均有明确错误；合法同步扩充通过 |
| T10 | 部分结果提示用第一条的命中词概括全列表；仅在所有条目命中/缺失集合完全一致时做具体概括，混合集合改为中性提示 | `src/app.js` | `T10 mixed partial-result sets cannot be summarized by the first result`；浏览器 `t10MixedPartialSummary` | `DataCopyPad msOpProf`、`TQue 910B2` 显示“未找到同时满足全部条件的结果”；错 API 且全部仅匹配 UB 时仍明确缺少该 API |

另外修正了新查询 reset 后结果区保留旧滚动位置的问题，确保计数、缺失条件和分区标题在新查询时从顶部可见。

## 排名与性能

| 指标 | 本轮结果 | 门槛 |
| --- | ---: | ---: |
| 原始 32 条前三 | 32 / 32 | ≥ 29 / 32 |
| 原始 32 条按 `k` | 32 / 32 | ≥ 29 / 32 |
| `k=1` | 6 / 6 | 全部通过 |
| 问法组前三 | 8 / 8 | ≥ 7 / 8 |
| MRR@3 | 0.969 | ≥ 0.75 |
| Node 纯查询 P95 | 24.83 ms | < 30 ms |
| 手机模拟输入到绘制 P95 | 34.70 ms | ≤ 100 ms |
| 查询期间新增请求 | 0 | 0 |

第四轮复核更正。第三轮修复前后首条命中均为 30/32，`tl.load mask` 与 `softmx` 均排第二。前三和按 `k` 保持 32/32，MRR@3 保持 0.96875。原始记录见 [第三轮完成时的逐条排名](evidence/round4-before/results-new.json)。

## 构建产物

- 发布文件：85 个
- `dist` 总量：27,758,189 字节
- `content.json`：2,520,964 字节
- `app.js`：43,456 字节
- `search.js`：43,675 字节
- `styles.css`：28,113 字节
- `index.html`：2,362 字节

相对第三轮前快照，`dist` 增加 4,571 字节。增量用于否定复合词边界、分组多样性、同段证据、动态计数标记和定位取消逻辑。

## 浏览器实测

- Chromium `159.0.8154.6`
- 桌面：`1365 × 900`
- 手机模拟：`390 × 844`、DPR 2
- 控制台、页面和手机页面异常均为 0
- 附件延迟：1.2 秒 Playwright 网络拦截
- 覆盖完整/部分分区、动态计数、键盘跨分区、型号容量落点、API 大小写、Tab/Shift+Tab 焦点、双拼写提示、混合部分提示、断网和手机

关键截图：

- [完整/部分动态计数与完整前缀](screenshots/desktop-grouped-results.png)
- [910B2 型号容量表格证据](screenshots/desktop-model-capacity.png)
- [三种大小写 API 落点](screenshots/desktop-api-landing.png)
- [低频与短 API 前缀](screenshots/desktop-low-frequency-prefix.png)
- [自动纠错与歧义双提示](screenshots/desktop-combined-spelling.png)
- [混合部分匹配中性提示](screenshots/desktop-mixed-partial.png)
- [无关否定边界](screenshots/desktop-negation-boundary.png)
- [API 退格前缀](screenshots/desktop-backspace-prefix.png)
- [延迟附件稳定落点](screenshots/desktop-delayed-layout-landing.png)
- [手机正文落点](screenshots/mobile-readable-landing.png)
- [手机部分结果](screenshots/mobile-partial-results.png)

截图均已实际查看，未发现文字遮挡、横向溢出或错误高亮。

## 实际执行命令

在 `sites/operator-foundations` 依次执行：

```powershell
node build.mjs
node verify-build.mjs
node --check dist/app.js
node --check dist/search.js
node --test --test-concurrency=1 tests/search.test.mjs tests/search-regression.test.mjs
node tests/evaluate-search.mjs
node tests/e2e.mjs
git diff --check
git status -sb -uall
```

Node 共 29 项测试通过，Playwright 桌面、手机、1.2 秒延迟和键盘焦点场景全部通过。

## 未测范围

- 未在真实手机验证触控、浏览器差异和系统输入法。
- 未执行 5 位新人的 20 条独立盲测。
- 附件延迟来自浏览器网络拦截，不等同于真实弱网、慢设备或真实 iframe 加载故障。

## 本地预览

```powershell
Set-Location 'D:\codes\AscendC_Basic_Knowledge\sites\operator-foundations'
node preview.mjs 8766
```

打开 `http://127.0.0.1:8766/AscendC_Basic_Knowledge/`。
