# 算子研习册搜索第二轮检视修复报告

> 第三轮代码检视及 T01–T10 修复见 [ROUND3_REPORT.md](ROUND3_REPORT.md)。

本轮以桌面《算子研习册搜索功能-第二轮代码检视报告》为范围，修复 S01–S10。保留 R01、R07、R08 已通过行为，不提交、不推送、不部署。

## 基线与证据

- 分支：`pages-deploy`
- HEAD：`cdc5a87`
- 原始查询 SHA256：`A689405A6570CDA40443C8D68E6CCB1C6129061B922BC3D5AA67E484D2B35186`
- 修复前结果、报告与截图快照：[evidence/round2-before](evidence/round2-before)
- 原始旧版基线：[baseline-old.json](baseline-old.json)
- 教材规模：10 个章节、363 个小节、373 条检索记录

本轮开始时已将第二轮修复前的 `results-new.json`、`browser-results.json`、排名表、交付报告和截图复制到独立目录，后续评估没有覆盖这些历史证据。

## S01–S10 修复结果

| 编号 | 关联 | 根因与修复 | 主要文件 | 回归测试 | 修复前 → 修复后 |
| --- | --- | --- | --- | --- | --- |
| S01 | R02 | 数字词项存在重叠区间和单位拆分；改为最长完整区间消费，支持 `910B1/B2`、`Ascend` 前缀、裸数字和空格单位 | `src/search.js` | `S01 consumes complete model and unit spans without partial-token scoring` | `910B2` 只命中 PyTorch `b2` → 11 条硬件证据；`192 KB` 30 条 → 16 条，与 `192KB` 一致 |
| S02 | R03、S10 | “没 NPU/没卡/不上板/非 NPU”未完整进入离线意图，否定动作与正向设备意图同时计分；补短否定和明确“非”短语，并让明确否定动作优先 | `search-terms.json`、`src/search.js` | `S02 handles short and action-level negation without reversing device intent` | “不上板怎么采集性能”“没NPU怎么采集”“没卡怎么采集”“非NPU怎么采集”曾置顶上板 → 均首选 9.2.2.3；“有 NPU 但不想上板”也首选仿真；`不对齐` 仍按技术术语检索 |
| S03 | R04 | 三级页 H1 位于 header 内，原作用域只遍历其兄弟；改为从 header 父级之后继续收集实际正文容器 | `src/app.js` | `S03/S04` Playwright 断言 | `Formats`、`Quantization` 曾只聚焦 H1 → 桌面和手机均聚焦真实列表项/段落，顶部位于固定栏下方 |
| S04 | R04 | 附件 iframe 异步改变高度，原固定两个动画帧过早结束定位；改为等待目标 DOM、附件加载和尺寸稳定，并支持重定位、取消和命中 Range | `src/app.js` | Playwright 延迟附件、首次跨章、同 hash、跨章返回、快速切换、用户滚动取消 | 5.5.5 目标曾在约 962 px 不可见 → 延迟 300 ms 附件加载后仍将 `A5 UB` 命中行保持在视口内 |
| S05 | R05 | 零结果分支在拼写歧义提示之前提前返回；抽取统一提示函数，使有/无结果两种状态都显示候选 | `src/app.js` | Node 歧义夹具、Playwright `basex` | 仅显示“未找到 basex” → 同时显示 `basem`、`basen` 候选 |
| S06 | R06 | 完整词判断和严格保护过早截断驼峰/词典子串；允许末词前缀，同时完整 API、未知 API 和裸全大写宏仍受保护；完整代码标识符不再因存在更长词而解除边界 | `src/search.js` | `S06 CamelCase and dictionary substrings remain available as unfinished prefixes`、浏览器逐字输入 | `regis → regist → registe → register` 6/0/5/3 → 6/6/5/3；`FlashAtt` 0 → 37；`DataCopyPa`、`GetCoreMem` 连续可用；完整 `DataCopyPad` 首条证据不再误选 `DataCopyPadExtParams` |
| S07 | R10 | 通用词频压过受保护 API，型号查询未默认启用容量意图；API 证据提高摘要权重，型号无显式意图时按容量选择同段原文 | `src/search.js` | `S07 API and model evidence drives both snippet and landing anchor`、Playwright API 落点 | `UB GetCoreMemSize` 摘要为容量公式 → 摘要、焦点和可见行均包含 `GetCoreMemSize`；`A3 UB` 摘要显示 A2/A3 的 192 KB，不再以 GPU 对比为主 |
| S08 | R11 | 目录后代按字符串前缀推断，构建状态用全书裸 ID 计数；改为章内 `parentId` 图和同一状态计算函数 | `build.mjs`、`search-validation.mjs` | `S08 directory descendants follow per-chapter parent chains` | 独立阅读页或跨章同号节点可能被当作目录后代 → 只认可同章真实父子链；跨章同号不串扰 |
| S09 | R09 | 原结构校验和最终产物来自同一次解析，无法独立发现丢节；新增第二卷独立标题提取，对照预期 hash、层级、父节点和路由 | `build.mjs`、`search-validation.mjs` | `S09 integrity compares the final corpus with an independent source outline` | 从测试产物移除或同数量替换 3.8.1 可能通过 → 均明确报错 `#triton/s-3.8.1`；错父节点、重复路由和代码围栏假标题均有测试 |
| S10 | R03 | 搜索接口有 `group/missingRequired`，界面仍只显示统一“找到”列表；增加完整/相关计数、缺失条件提示、分区标签和部分匹配文案 | `src/search.js`、`src/app.js`、`src/styles.css` | `S10 exposes complete and partial result counts with missing core evidence`、Playwright 四种状态 | 错 API 时显示“找到 83 条” → 显示“0 条完整、83 条部分”，明确缺少 `AscendC::DataCopyPadd`，且不标重点推荐 |

## 排名与性能

| 指标 | 本轮修复后 | 门槛 |
| --- | ---: | ---: |
| 原始 32 条前三 | 32 / 32 | ≥ 29 / 32 |
| 原始 32 条按 `k` | 32 / 32 | ≥ 29 / 32 |
| `k=1` | 6 / 6 | 全部通过 |
| 问法组前三 | 8 / 8 | ≥ 7 / 8 |
| MRR@3 | 0.969 | ≥ 0.75 |
| Node 纯查询 P95 | 14.57 ms | < 30 ms |
| 手机模拟输入到绘制 P95 | 34.90 ms | ≤ 100 ms |
| 查询期间新增请求 | 0 | 0 |

原始 32 条相对第二轮前保持 `32/32`、MRR@3 `0.96875`，没有名次退化。逐项排名见 [ranking-comparison.md](ranking-comparison.md)。

## 构建产物

- 发布文件：85 个
- `dist` 总量：27,753,618 字节
- `content.json`：2,520,955 字节
- `app.js`：42,802 字节
- `search.js`：39,767 字节
- `styles.css`：28,113 字节
- `index.html`：2,362 字节

相对第二轮修复前快照，`dist` 增加 10,781 字节。主要增量来自数字最长区间、否定意图、完整/部分结果计数、独立完整性校验、稳定定位控制和完整 API 边界保护。

## 浏览器实测

- Chromium `159.0.8154.6`
- 桌面：`1365 × 900`
- 手机模拟：`390 × 844`、DPR 2
- 控制台、页面和移动页面异常均为 0
- 附件延迟通过 Playwright 网络拦截增加 300 ms，不是固定等待定位结果
- 覆盖首次跨章、同 hash 重复、跨章返回、快速连续跳转、用户主动滚动取消、三级正文、API 行、手机正文、歧义提示和部分结果

关键截图：

- [数字、型号与空格单位](screenshots/desktop-numeric-model.png)
- [反向设备问法](screenshots/desktop-negation.png)
- [三级正文落点](screenshots/desktop-readable-landing.png)
- [延迟附件后的代码落点](screenshots/desktop-delayed-layout-landing.png)
- [API 证据落点](screenshots/desktop-api-landing.png)
- [歧义拼写提示](screenshots/desktop-ambiguous-spelling.png)
- [桌面部分结果分区](screenshots/desktop-partial-results.png)
- [手机正文落点](screenshots/mobile-readable-landing.png)
- [手机部分结果分区](screenshots/mobile-partial-results.png)

截图均已实际查看，没有发现文本遮挡、溢出或错误高亮。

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
```

全部通过。Node 共 24 项测试，Playwright 桌面、手机和延迟附件场景全部通过。

## 未测范围

- 未在真实手机验证触控、浏览器差异和系统输入法。
- 未执行 5 位新人的 20 条独立盲测。
- 附件延迟是浏览器网络拦截模拟，不等同于真实弱网或慢设备。

本地预览：

```powershell
Set-Location 'D:\codes\AscendC_Basic_Knowledge\sites\operator-foundations'
node preview.mjs 8766
```

打开 `http://127.0.0.1:8766/AscendC_Basic_Knowledge/`。
