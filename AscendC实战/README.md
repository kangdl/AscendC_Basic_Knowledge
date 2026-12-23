# AscendC 算子实战

[阅读《AscendC算子学习指导》第四章 AscendC算子](../AscendC算子学习指导.md#第四章-ascendc算子)

天气模型预测气温为 21 度，传感器实测为 18 度。打开图4.7-1，选择“温度”，把观察下标调到 1，看看实测值减去预测值得到的 −3 怎样变成绝对差 3。

## 交互图

| 章节与图解 | 动手试一试 |
| --- | --- |
| [图4.3-1 元素去向](../resources/chapter4/chapter4.3-add_element_trace.html) | 把下标从 2047 调到 2048，看看核号和槽位怎样变化。 |
| [图4.4-1 队列交接](../resources/chapter4/chapter4.4-tque_lifecycle.html) | 在空队列上尝试提前出队，再单步执行到入队后重试。 |
| [图4.5-1 尾块边界](../resources/chapter4/chapter4.5-tail_copy_pad.html) | 把元素总数设为 19，比较三种搬法各读了多少字节。 |
| [图4.6-1 分核、短块与 UB](../resources/chapter4/chapter4.6-absdiff_partition.html) | 给 37 对实测值和预测值分核，把核数上限从 3 改为 1，看看每个核要算几轮。 |
| [图4.7-1 绝对差与首错定位](../resources/chapter4/chapter4.7-absdiff_debug.html) | 在默认的 129 项数据中模拟漏写，点击“跳到首错”，找出负责写回的核和轮次。 |
| [图4.8-1 单双缓冲与性能对照](../resources/chapter4/chapter4.8-absdiff_pipeline.html) | 每核算四轮时切换单双缓冲，对照流水时间线和 UB 占用。 |

在本地打开 resources/chapter4 文件夹，双击任一 HTML 文件即可在浏览器中离线操作，无需安装软件、运行脚本或连接 NPU。
