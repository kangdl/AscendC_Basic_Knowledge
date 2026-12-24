# 算子研习册搜索功能 · 第四轮修复与回归报告

**U01–U09 在本地验收范围内全部通过。** 本轮基于 `pages-deploy` 的现有工作区和未跟踪文件完成，HEAD 为 `cdc5a87`。没有修改教材正文、32 条原始用例、历史基线或发布门槛。没有提交、推送或部署。

## 复测结果

| 检查 | 第四轮开始前 | 修复后 |
| --- | ---: | ---: |
| Node 自动化测试 | 29 项 | 37 项全部通过，无跳过 |
| 首条命中 | 30/32 | 30/32 |
| 前三命中及按各自 k 验收 | 均为 32/32 | 均为 32/32 |
| k=1、问法组前三 | 6/6、8/8 | 6/6、8/8 |
| MRR@3 | 0.96875 | 0.96875 |
| 纯查询 P50，2560 个样本 | 9.21 ms | 1.83 ms |
| 纯查询 P95，2560 个样本 | 24.83 ms | 4.20 ms |
| 模拟手机输入至绘制 P95 | 34.70 ms | 34.40 ms |
| 查询期间新增网络请求 | 0 | 0 |
| dist | 27,758,189 字节 | 27,762,472 字节 |

32 条原始用例的首个可接受结果名次和首条摘要均未变化。`tl.load mask` 和 `softmx` 的首个可接受结果仍排第二，两条均要求进入前三。另有 4 条的第三个候选发生变化，`A2 UB 大小`、`A5 UB`、`A5的UB有多大` 现在给出 2.5.2 的规格表，`没有NPU怎么做性能采集` 现在给出 9.2.2.1 的环境检查内容。排名对照文件中的 10/32 是原始旧版首条命中数，与本轮开始前的 30/32 属于不同时间点。

## 问题与验证

下列文件路径相对 `sites/operator-foundations/`。Node 用例在 `tests/search-regression.test.mjs`，浏览器用例在 `tests/e2e.mjs`，均由既有本地和 CI 入口运行。

| 编号 | 原问题及修复 | 本轮验证 |
| --- | --- | --- |
| U01 | `src/search.js` 在词典和否定规则前识别“没有报错”等语义，区分设备不可用、不能上板及设备正常。 | “无需NPU”“NPU不可用”“没法上板”“不需要用到NPU”均首选 9.2.2.3。“没有 NPU 报错，怎么上板采集”“没有板卡故障怎么上板采集”首选 9.2.2.2。 |
| U02 | `applyInitialDiversity` 先分别排列完整和部分匹配，再拼接两组。完整项少于首屏容量时也不会被越过。 | 同一阅读页 3、6、8 条完整匹配的夹具，真实词组、多种首屏容量和同页上限均通过。另对 16×23 个组合检查分区顺序、总数和 hash 唯一性，368 个组合无异常。 |
| U03 | `search-terms.json`、`src/search.js`、`src/app.js`、`src/styles.css` 统一处理存储层级。按表头和行标签提取目标单元格，复用证据生成摘要、定位并高亮。 | 交换型号列、干扰数值及未公开值均通过。核对 5 种型号写法与 6 个存储层级的 30 个结果。A5 L1 为 512 KB，A5 L2 为 128 MB，A3 L2 按教材展示“未公开”。 |
| U04 | `tests/e2e.mjs` 按可见结果判断分隔位置，检查数量、顺序和唯一性。 | 独立浏览器页面在内存构造 6 条完整、2 条部分的场景，首屏无分隔标题，展开后仅出现一次。正式教材未改。 |
| U05 | `src/search.js` 保留完整长标识符，索引阶段建立有序候选表，二分查找后续词。 | 逐字和退格覆盖 MultiCoreMatmulTiling、LoadDataWithTranspose 及更长接口。第 20 个字符不再丢失目标。 |
| U06 | 从正文和标题收集驼峰标识符，结合代码段词表，归一大小写后使用统一 API 权重。 | 检查多种大小写的 GetCoreMemSize、SetFlag、GetCurNpuArch、AddCustomTilingData、SetTail 和 InitBuffer。浏览器检查实际焦点与可见命中行。 |
| U07 | `src/app.js` 在方向键滚动时取消待完成的自动位置校正，保留首次聚焦。 | 延迟附件 1.2 秒，分别按上下方向键，校验取消状态和实际滚动距离。Tab、Shift+Tab、滚轮及无干预的定位场景通过。 |
| U08 | 检索层返回全部确定纠错，保留首项兼容字段。界面逐项展示原词和替代词，独立显示歧义。 | `softmx kernal basex` 同时提示两处纠正和 basem、basen 选项。“按原词再搜”恢复全部原词。 |
| U09 | `tests/search-metrics.mjs` 从逐条排名计算首条、前三、按 k 和 MRR。`tests/evaluate-search.mjs` 自动列出未命中首条的查询，第三轮报告已标注更正。 | 混合名次 1、2、3、4 和无命中夹具通过。分别复算旧版、第四轮前与本轮结果，首条为 10、30、30。 |

复测时另发现快速展开列表偶发跳回顶部。已将结果重绘和滚动恢复放在同一次更新中，避免旧动画帧覆盖用户滚动。测试同时检查展开后立即读取及再过两个动画帧的位置。

## 性能与证据

普通检索跳过无关的设备判定。无法包含目标词的字段跳过正则计数。规格问题仅对满足必要条件的记录查找证据，摘要复用同一查询的证据。原始 32 条按相同测试脚本各运行 80 轮。性能为本机测量值。

- [修复前快照](evidence/round4-before/)保存原始报告、截图、排名、浏览器记录和最初 6 组新增检索测试的[失败日志](evidence/round4-before/node-regressions.txt)。
- [37 项 Node 测试](round4-node-tests.txt)、[完整排名](ranking-comparison.md)、[排名与耗时原始数据](results-new.json)、[浏览器记录](browser-results.json)。
- [桌面端 A3 L2 未公开](screenshots/desktop-unknown-capacity.png)、[模拟手机 A5 L2 单元格](screenshots/mobile-capacity-cell.png)、[910B2 UB 容量](screenshots/desktop-model-capacity.png)、[结果分区](screenshots/desktop-grouped-results.png)。

## 可复现检查

在 `sites/operator-foundations/` 执行。以下检查均通过。`git diff --check` 仅提示工作树换行符转换。

```powershell
node build.mjs
node verify-build.mjs
node --check dist/app.js
node --check dist/search.js
node --test --test-concurrency=1 tests/search.test.mjs tests/search-regression.test.mjs
node tests/evaluate-search.mjs
node tests/e2e.mjs
git diff --check
```

构建覆盖 10 个章节、363 个小节及 85 个发布文件。原始用例与桌面文件的 SHA-256 均为 `A689405A6570CDA40443C8D68E6CCB1C6129061B922BC3D5AA67E484D2B35186`。

浏览器验证使用本机 Chromium，桌面 1365×900 和模拟手机 390×844、DPR 2。输入至绘制取 10 个模拟输入样本。控制台、桌面与模拟手机页面异常均为零。没有执行远端 CI、真实手机、系统输入法和新员工独立盲测。静态词典和规则只覆盖已验证的表达及同类变体，验收集不能代表所有员工的实际命中率。
