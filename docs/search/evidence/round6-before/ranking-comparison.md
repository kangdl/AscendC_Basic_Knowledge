# 32 条搜索验收用例排名对照

该文件由 `node tests/evaluate-search.mjs` 生成，排序顺序与界面最终去重展示顺序一致。

当前索引含 10 章、363 节、373 条记录。各记录 text 合计 298150 个字符（UTF-16 计数）。旧版基线的提取规则不同，语料统计另存于 baselineCorpus。

- 首条命中从基线 10/32 变为 30/32
- 未命中首条的查询为 tl.load mask（2）、softmx（2）
- 基线前三：12/32
- 新版前三：32/32
- 新版按 k：32/32
- 新版 MRR@3：0.96875

| 分组 | 查询 | 可接受结果 | 旧版前三 | 新版前三 | 首个相关名次 | 通过（前三 / k） |
| --- | --- | --- | --- | --- | ---: | --- |
| 导航 | `2.5` | `#transformer/s-2.5` | 1. `#models/s-1.2.5`<br>2. `#transformer/s-2.2.5`<br>3. `#transformer/s-2.5` | 1. `#transformer/s-2.5` | 1 | ✓ / ✓ |
| 导航 | `２．５．４` | `#transformer/s-2.5.4` | 无 | 1. `#transformer/s-2.5.4` | 1 | ✓ / ✓ |
| 导航 | `9.2.2.3` | `#tools/s-9.2.2.3` | 1. `#tools/s-9.2.2.3`<br>2. `#tools/s-9.2.2.1` | 1. `#tools/s-9.2.2.3` | 1 | ✓ / ✓ |
| 导航 | `数学 2.1` | `#math/s-2.1` | 1. `#transformer/s-2.10.5`<br>2. `#transformer/s-2.1.5`<br>3. `#transformer/s-2.5.4` | 1. `#math/s-2.1`<br>2. `#math`<br>3. `#math/s-1` | 1 | ✓ / ✓ |
| 导航 | `Tiling` | `#tiling`<br>`#tiling/s-7.1` | 1. `#transformer/s-2.5.3`<br>2. `#ascendc/s-4.10.1`<br>3. `#architecture/s-5.7.2` | 1. `#tiling`<br>2. `#tiling/s-7.1`<br>3. `#tiling/s-7.4` | 1 | ✓ / ✓ |
| 导航 | `msOpProf` | `#tools/s-9.2` | 1. `#tools/s-9.2`<br>2. `#tools`<br>3. `#tools/s-9.2.1` | 1. `#tools/s-9.2`<br>2. `#tools/s-9.2.2.3`<br>3. `#tools` | 1 | ✓ / ✓ |
| 导航 | `msOpGen` | `#tools/s-9.1` | 1. `#tools/s-9.1`<br>2. `#tools`<br>3. `#tools/s-9.1.1` | 1. `#tools/s-9.1`<br>2. `#tools/s-9.1.1`<br>3. `#tools` | 1 | ✓ / ✓ |
| 导航 | `注意力机制` | `#transformer/s-2.1.2`<br>`#transformer/s-2.2` | 1. `#models/s-1.3.4`<br>2. `#transformer/s-2.1.2` | 1. `#transformer/s-2.1.2`<br>2. `#transformer/s-2.10`<br>3. `#transformer/s-2.4.1` | 1 | ✓ / ✓ |
| 术语 | `UB` | `#ascendc/s-4.2.1`<br>`#transformer/s-2.5.2` | 1. `#ascendc/s-4.4`<br>2. `#ascendc/s-4.8.1`<br>3. `#architecture/s-5.3.2` | 1. `#ascendc/s-4.2.1`<br>2. `#ascendc/s-4.4`<br>3. `#ascendc/s-4.8.1` | 1 | ✓ / ✓ |
| 术语 | `统一缓冲区` | `#ascendc/s-4.2.1`<br>`#transformer/s-2.5.2` | 无 | 1. `#ascendc/s-4.2.1`<br>2. `#ascendc/s-4.4`<br>3. `#ascendc/s-4.8.1` | 1 | ✓ / ✓ |
| 术语 | `unified buffer` | `#ascendc/s-4.2.1` | 1. `#ascendc/s-4.2.1`<br>2. `#architecture/s-5.3.4`<br>3. `#architecture/s-5.9` | 1. `#ascendc/s-4.2.1`<br>2. `#ascendc/s-4.4`<br>3. `#ascendc/s-4.8.1` | 1 | ✓ / ✓ |
| 术语 | `double buffer` | `#ascendc/s-4.4.2`<br>`#ascendc/s-4.8` | 1. `#ascendc/s-4.4.2`<br>2. `#ascendc/s-4.6.5`<br>3. `#architecture/s-5.7.2` | 1. `#ascendc/s-4.8`<br>2. `#ascendc/s-4.4.2`<br>3. `#architecture/s-5.7.2` | 1 | ✓ / ✓ |
| 术语 | `向量核` | `#architecture/s-5.3.3`<br>`#ascendc/s-4.3`<br>`#architecture/s-5.1.1` | 无 | 1. `#ascendc/s-4.3`<br>2. `#architecture/s-5.3.3`<br>3. `#architecture/s-5.5.2` | 1 | ✓ / ✓ |
| 术语 | `量化 零点` | `#quantization/s-6.3.1` | 1. `#quantization/s-6.3.3` | 1. `#quantization/s-6.3.1`<br>2. `#quantization/s-6.3.3`<br>3. `#quantization/s-6.6.4` | 1 | ✓ / ✓ |
| 术语 | `A2 UB 大小` | `#architecture/s-5.3.3`<br>`#architecture/s-5.6.1` | 1. `#architecture/s-5.4.2`<br>2. `#architecture/s-5.5.3`<br>3. `#architecture/s-5.7.2` | 1. `#architecture/s-5.3.3`<br>2. `#architecture/s-5.6.1`<br>3. `#transformer/s-2.5.2` | 1 | ✓ / ✓ |
| 术语 | `A5 UB` | `#architecture/s-5.5.5`<br>`#architecture/s-5.6.1` | 1. `#ascendc/s-4.9.5`<br>2. `#architecture/s-5.3.3`<br>3. `#architecture/s-5.5.3` | 1. `#architecture/s-5.5.5`<br>2. `#architecture/s-5.6.1`<br>3. `#transformer/s-2.5.2` | 1 | ✓ / ✓ |
| 问法 | `A5的UB有多大` | `#architecture/s-5.5.5`<br>`#architecture/s-5.6.1` | 无 | 1. `#architecture/s-5.5.5`<br>2. `#architecture/s-5.6.1`<br>3. `#transformer/s-2.5.2` | 1 | ✓ / ✓ |
| 问法 | `UB 大小 怎么查` | `#architecture/s-5.7.2` | 无 | 1. `#architecture/s-5.7.2`<br>2. `#ascendc/s-4.4`<br>3. `#ascendc/s-4.8.1` | 1 | ✓ / ✓ |
| 问法 | `TQue深度为1为什么还能双缓冲` | `#ascendc/s-4.4.2` | 无 | 1. `#ascendc/s-4.4.2`<br>2. `#ascendc/s-4.8`<br>3. `#tiling/s-7.3.2` | 1 | ✓ / ✓ |
| 问法 | `双缓冲有必要吗` | `#ascendc/s-4.8`<br>`#ascendc/s-4.8.1`<br>`#ascendc/s-4.8.2` | 无 | 1. `#ascendc/s-4.8`<br>2. `#ascendc/s-4.4.2`<br>3. `#ascendc/s-4.8.6` | 1 | ✓ / ✓ |
| 问法 | `尾块怎么处理` | `#tiling/s-7.3.3`<br>`#ascendc/s-4.5.2`<br>`#tiling/s-7.4.6` | 无 | 1. `#tiling/s-7.3.3`<br>2. `#architecture/s-5.7.1`<br>3. `#tiling/s-7.1.3` | 1 | ✓ / ✓ |
| 问法 | `没有NPU怎么做性能采集` | `#tools/s-9.2.2.3` | 无 | 1. `#tools/s-9.2.2.3`<br>2. `#tools/s-9.2.3`<br>3. `#tools/s-9.2.2.1` | 1 | ✓ / ✓ |
| 问法 | `Softmax为什么要减最大值` | `#transformer/s-2.2.4` | 无 | 1. `#transformer/s-2.2.4`<br>2. `#triton/s-3.4.2`<br>3. `#triton/s-3.11.3` | 1 | ✓ / ✓ |
| 问法 | `怎么创建算子工程` | `#tools/s-9.1.3`<br>`#tools/s-9.1.3.2` | 无 | 1. `#tools/s-9.1.3`<br>2. `#tools/s-9.1.3.2`<br>3. `#tools/s-9.2.2` | 1 | ✓ / ✓ |
| 代码与容错 | `__NPU_ARCH__` | `#architecture/s-5.2.2` | 1. `#architecture/s-5.2.2`<br>2. `#architecture/s-5.2.1`<br>3. `#architecture/s-5.4.2` | 1. `#architecture/s-5.2.2`<br>2. `#architecture/s-5.8.3`<br>3. `#architecture/s-5.2.1` | 1 | ✓ / ✓ |
| 代码与容错 | `AscendC::DataCopyPad` | `#ascendc/s-4.5.2` | 1. `#ascendc/s-4.5.2` | 1. `#ascendc/s-4.5.2` | 1 | ✓ / ✓ |
| 代码与容错 | `tl.load mask` | `#triton/s-3.3.4` | 1. `#triton/s-3.3.4`<br>2. `#triton/s-3.3.6`<br>3. `#triton/s-3.4.1` | 1. `#triton/s-3.4.5`<br>2. `#triton/s-3.3.4`<br>3. `#triton/s-3.11.2` | 2 | ✓ / ✓ |
| 代码与容错 | `GetCoreMemSize` | `#architecture/s-5.7.2` | 1. `#architecture/s-5.2.2`<br>2. `#architecture/s-5.3.1`<br>3. `#architecture/s-5.3.4` | 1. `#architecture/s-5.7.2`<br>2. `#architecture/s-5.8.3`<br>3. `#architecture/s-5.2.2` | 1 | ✓ / ✓ |
| 代码与容错 | `softmax 数值稳定` | `#transformer/s-2.2.4` | 1. `#transformer/s-2.2.4`<br>2. `#triton/s-3.4.2`<br>3. `#triton/s-3.11.3` | 1. `#transformer/s-2.2.4`<br>2. `#triton/s-3.4.2`<br>3. `#triton/s-3.11.3` | 1 | ✓ / ✓ |
| 代码与容错 | `softmx 数值稳定` | `#transformer/s-2.2.4` | 无 | 1. `#transformer/s-2.2.4`<br>2. `#triton/s-3.4.2`<br>3. `#triton/s-3.11.3` | 1 | ✓ / ✓ |
| 代码与容错 | `til` | `#tiling`<br>`#tiling/s-7.1`<br>`#transformer/s-2.5.3` | 1. `#transformer/s-2.5.3`<br>2. `#ascendc/s-4.10.1`<br>3. `#architecture/s-5.7.2` | 1. `#tiling`<br>2. `#tiling/s-7.1`<br>3. `#tiling/s-7.4` | 1 | ✓ / ✓ |
| 代码与容错 | `softmx` | `#transformer/s-2.2.4`<br>`#transformer/s-2.5.4`<br>`#triton/s-3.4.2`<br>`#tiling/s-7.5` | 无 | 1. `#tiling/s-7.5.2`<br>2. `#triton/s-3.4.2`<br>3. `#tiling/s-7.5` | 2 | ✓ / ✓ |
