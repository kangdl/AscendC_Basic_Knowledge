# Ascend C 实验交接方案 · FP32 绝对差

## 目标、约束与模块

Linux、CANN 社区版 9.0.0、A2（`dav-2201`），用 `bisheng` 直编。仅交付以下两项。

- `AscendC实战/lab/abs_diff.asc` 单文件含 Host 与 SIMD Kernel，计算连续一维 FP32 的 `z[i] = abs(x[i] - y[i])`。
- `AscendC实战/lab/check_partition.py` 仅用标准库打印、校验分核和分块数学模型，不模拟 NPU。

## 接口约定

两端共用 `--n N --cores C --tile T`。教学范围为 N 取 0 至 2²²，核数上限 C 取 1 至 32，T 取 8 至 4096 且为 8 的倍数，单位为元素。Host 另收 `--buffers B`（1 或 2，默认 1）、`--warmup`（0–100，默认 0）、`--repeat`（1–1000，默认 1）。拒绝非法值和溢出后再窄化。

- Kernel 签名为 `abs_diff(GM_ADDR x, GM_ADDR y, GM_ADDR z, uint32_t units, uint32_t tile, uint32_t buffers)`，核号及总核数取自 `GetBlockIdx()/GetBlockNum()`。
- Python 用 `partition(n, cores, tile) -> 各核半开区间及其 tile 区间`，按全局元素下标打印。

## 数据流、取舍与风险

1. N 为 0 时 Host 直接报空输入通过，跳过 ACL，Python 返回空划分。否则按 32 B 即 8 个 FP32 补齐。令 `U=ceil(N/8)`、物理长度 `P=8U`、启动核数 `K=min(C,U)`。传入 `units=U`，以 `blockDim=K` 启动。
2. `q,r=divmod(U,K)`。核 b 从 `8*(b*q+min(b,r))` 开始，长度 `8*(q+[b<r])`。每次取 `m=min(T,本核剩余元素)`，两次搬入、两次计算和搬出均用 m。均衡误差最多 8 个元素，尾块仍对齐，禁止按整 T 越界搬运。
3. `TPipe` 管理两个 VECIN 和一个 VECOUT 的 `TQue`。每轮依次 CopyIn、Compute、CopyOut，配对分配、入队、出队、释放。队列深度固定为 1，靠 [InitBuffer](https://www.hiascend.com/doc_center/source/en/CANNCommunityEdition/900/API/ascendcopapi/atlasascendc_api_07_0110.html) 的块数 B 切换单双缓冲，每块 `T*sizeof(float)` 字节，三队列合计最多 96 KiB。
4. 片上计算用 `Sub(zL,xL,yL,m) → PipeBarrier<PIPE_V>() → Abs(zL,zL,m)`。显式标出[同流水依赖](https://www.hiascend.com/doc_center/source/en/CANNCommunityEdition/900/API/ascendcopapi/atlasascendc_api_07_0271.html)。Sub 三段互异，Abs 仅同型同址全重叠，各次迭代处理独立元素，省去临时块。
5. 对逻辑下标 i 取 `t=(i+1)/65536.0f`，`x=2t`，偶数位 `y=3t`，奇数位 `y=t`。差有正负，期望 t 精确且全局唯一，可检出跨核错位。补齐区 x、y 清零。预热同步后将设备输出全置为 -1，再同流正式启动并同步。回读逐项精确核对全部 P 项，补齐区期望 0，仅前 N 项对外有效。
6. 逐项检查 ACL 调用和同步结果，失败也要先处理在途任务、逆序释放已获资源。打印参数与 PASS/FAIL，首个差异附下标、期望和实值，失败返回非零。

## 实现与审查清单

- [ ] 先验 Python。运行 `python check_partition.py --n 37 --cores 3 --tile 16`，应得 `[0,16) [16,32) [32,40)`，末 3 项为补齐。断言区间对齐、连续无重叠、完整覆盖 P 且块长不超 T。
- [ ] 验 Host 边界。N 为 0 不触发设备调用，非法 T、B、超范围输入均失败。核对补齐与输出哨兵。
- [ ] 直编后在 A2 分别以 B=1、2 验证上例及 `N=37,C=1,T=16`（块长 16、16、8），再测 `N=7,C=3` 缩核及带预热的多次启动。均须全长通过。
- [ ] 只读复核偏移、同步、资源释放、业务常量命名及仓库 clang-format 校验结果。记录实际运行环境与未验项。
