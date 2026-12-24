# 算子研习册搜索功能 · 第六轮修复与复验

**W01–W03 在本地复验范围内已闭环。** 原始 32 条查询全部首条命中。使用第五轮交付后的实际工作区做对照，保留桌面验收原件、项目用例、历史基线与既有推荐配置。未提交、推送或部署。

## W03 教材依据与订正

先核对 [Ascend C 核间通信指南](https://asc.gitcode.com/guide/programming_guide/advanced_programming/inter_core_communication/ssbuffer_inter_core_memory_feature.html) 和 [昇腾 CANN 9.1 GetSsbufBaseAddr 文档](https://www.hiascend.com/document/detail/en/CANNCommunityEdition/910/API/ascendcopapi/docs/en/api/SIMD-API/basic_api/tool_interface/system_resources_and_variables/GetSsbufBaseAddr.md)。Ascend 950PR / 950DT 使用 3510 架构，每个 AI Core 内的一组 AIC、AIV0、AIV1 共 3 KB SSBuffer。MIX 1:2 模式共享 3 KB，非 MIX 时每核独占 1 KB。32 字节是读写对齐要求。

[3510 新增数据通路说明](https://asc.gitcode.com/guide/cross_gen_migration_guide/instructions_for_new_features/3510_new_features.html)给出了 Fixpipe 从 L0C 搬运矩阵结果到 UB 的使用方式。SSBuffer 适合传递控制消息、地址、长度等少量标量。

已修订[第 5 章正文及出处](../../AscendC算子学习指导.md#L6072)、[第 7 章术语表](../../AscendC算子学习指导.md#L7202)、[规格表和示意图](../../AscendC算子学习指导.md#L7237)，同步订正 FlashAttention 与 GEMM 示例中的数据流。清除了此前 SSBuffer 的“未公布”和“256 KB”两种错误说法。UB、L0C 的容量数据保持原样。

## W01 容量证据

- [词表](../../sites/operator-foundations/search-terms.json)用 `memory` 标志声明 13 类存储概念。[配置校验](../../sites/operator-foundations/search-validation.mjs)检查标志类型。新增存储同义词不必修改排序代码。
- [检索逻辑](../../sites/operator-foundations/src/search.js)从原文分句、规格表的型号列或实际查询接口调用中取证。对齐、带宽、其他型号的括注、其他单元的数值单独处理。允许“未公布”“未公开”“未披露”等明确说明。
- 带“怎么查”的问题也须有对应证据。教材没有给出 BT 的容量时，相关说明留在部分匹配区。查询“UB 大小 怎么查”可以直接读到 `GetCoreMemSize(CoreMemType::UB)`。
- 150 组 SSBuffer 变体覆盖型号、全角、简称、大小写和查询意图。另用 5 种型号写法、5 种 BT / FP 名称、3 种容量问法交叉抽查 75 组，未发现把当前教材中的非容量说明提升为完整答案的情况。原有 240 组容量问法全部复测。

## W02 排序与防回归

输入 API 和概念时，优先考虑标题讲解该概念、代码片段同时展示两个条件的页面。单独输入术语或纠正后的拼写时，优先考虑以该词为主题的标题。词表没有新增指向验收目标的推荐。关闭全部推荐和扩展规则后，两条目标查询仍排在第一。还用虚构存储名、另一组 API 示例和另一组拼写错误验证了规则。

| 查询 | 第五轮首条 | 本轮首条 |
| --- | --- | --- |
| `tl.load mask` | 3.4.5 层归一化 | 3.3.4 掩码与越界保护 |
| `softmx` | 7.5.2 两遍扫描与在线累积 | 2.2.4 softmax 的数值稳定性 |
| `UB 大小 怎么查` | 5.7.2 容量公式 | 5.7.2 查询接口代码 |

最后一项的第二、三名由 4.4、4.8.1 变成 7.1.3、5.5.5。其余 29 题的前三名链接与摘要均未改变。桌面验收原件与仓库用例的 SHA-256 相同。

## 最终检查

| 指标 | 本轮修复前快照 | 最终构建 |
| --- | ---: | ---: |
| 首条命中 | 30/32 | 32/32 |
| 前三命中及各题 k 验收 | 32/32 | 32/32 |
| MRR@3 | 0.96875 | 1.00000 |
| Node 测试 | 46 项 | 53 项通过，0 跳过 |
| 纯查询 P95，2560 个样本 | 4.33 ms | 5.48 ms |
| 模拟手机输入至绘制 P95，10 个样本 | 34.00 ms | 34.80 ms |
| 输入期间新增请求 | 0 | 0 |

性能数字来自本机单批次采样，会随负载变化。两项均低于原有 30 ms 和 100 ms 门槛。项目构建及 85 个发布文件校验通过，发布版检索代码与源码哈希一致。浏览器核对了真实摘要、键盘回车、正文与单元格落点、来源链接、延迟附件、移动布局。控制台和桌面、模拟手机页面异常均为零。未验证远端 CI、真实手机、系统输入法和新员工盲测，验收集不能代表所有真实问法。

[上轮快照与修改前复现](evidence/round6-before/) · [自动化测试](round6-node-tests.txt) · [逐题结果](results-new.json) · [排名对照](ranking-comparison.md) · [浏览器报告](browser-results.json) · [SSBuffer 落点截图](screenshots/desktop-ssbuffer-source.png)

在 `sites/operator-foundations` 下复验。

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
