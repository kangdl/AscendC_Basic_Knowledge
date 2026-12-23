"""用全局元素下标检查 Ascend C 绝对差实验的分核、分块，不模拟 NPU。"""

import argparse
from typing import List, NamedTuple, Tuple


ALIGN_BYTES = 32
FP32_BYTES = 4
UNIT = ALIGN_BYTES // FP32_BYTES

MIN_N, MAX_N, DEFAULT_N = 0, 4_194_304, 37
MIN_CORES, MAX_CORES, DEFAULT_CORES = 1, 32, 3
MIN_TILE, MAX_TILE, DEFAULT_TILE = UNIT, 4096, 16
EXTRA_UNIT = 1
HEAD_TILES, TAIL_TILES = 2, 1
N_FLAG, CORES_FLAG, TILE_FLAG = "--n", "--cores", "--tile"
LIMITS = {
    N_FLAG: (MIN_N, MAX_N),
    CORES_FLAG: (MIN_CORES, MAX_CORES),
    TILE_FLAG: (MIN_TILE, MAX_TILE),
}


class Core(NamedTuple):
    start: int
    end: int
    tiles: List[Tuple[int, int]]


def check_value(name: str, value: int) -> None:
    low, high = LIMITS[name]
    if type(value) is not int or not low <= value <= high:
        raise ValueError(f"{name} 必须是 [{low}, {high}] 范围内的整数")
    if name == TILE_FLAG and value % UNIT:
        raise ValueError(f"{TILE_FLAG} 必须是 {UNIT} 的倍数")


def validate(n: int, cores: int, tile: int) -> None:
    """命令行和直接导入 partition() 都遵守同一组限制。"""
    check_value(N_FLAG, n)
    check_value(CORES_FLAG, cores)
    check_value(TILE_FLAG, tile)


def partition(n: int, cores: int, tile: int) -> List[Core]:
    """返回按核号排列的半开区间，每个 tile 也使用全局下标。"""
    validate(n, cores, tile)
    if n == MIN_N:
        return []

    # 先补齐到整份的 32 B，再分给实际启动的 K 个核。
    units = (n + UNIT - 1) // UNIT
    k = min(cores, units)
    q, r = divmod(units, k)
    result = []
    for b in range(k):
        # 前 r 个核各多领一份。min(b, r) 是本核之前多分出去的份数。
        start = UNIT * (b * q + min(b, r))
        count = UNIT * (q + EXTRA_UNIT if b < r else q)
        end = start + count
        tiles = []
        pos = start
        while pos < end:
            m = min(tile, end - pos)
            tiles.append((pos, pos + m))
            pos += m
        result.append(Core(start, end, tiles))
    return result


def check_coverage(n: int, cores: int, tile: int, blocks: List[Core]) -> None:
    """从 0 逐块走到 P。显式抛错，在 python -O 下也会检查所有区间。"""
    validate(n, cores, tile)
    units = (n + UNIT - 1) // UNIT
    physical = units * UNIT
    k = min(cores, units)
    if len(blocks) != k:
        raise AssertionError(f"实际核数 {len(blocks)}，预期 {k}")
    if not k:
        return

    q, r = divmod(units, k)
    cursor = 0
    for b, block in enumerate(blocks):
        expected = (q + EXTRA_UNIT if b < r else q) * UNIT
        if block.start != cursor or block.end - block.start != expected:
            raise AssertionError(f"核 {b} 的起点应为 {cursor}，长度应为 {expected}")
        for left, right in block.tiles:
            # 起点必须紧接上一块的终点。结合终点检查即可排除重叠和空洞。
            if left != cursor or left % UNIT or right % UNIT:
                raise AssertionError(f"核 {b} 的 [{left},{right}) 不连续或未对齐")
            if not left < right <= block.end or right - left > tile:
                raise AssertionError(f"核 {b} 的 [{left},{right}) 长度非法或越界")
            if right < block.end and right - left != tile:
                raise AssertionError(f"核 {b} 的非尾块 [{left},{right}) 未取满")
            cursor = right
        if cursor != block.end:
            raise AssertionError(f"核 {b} 只覆盖到 {cursor}，预期到 {block.end}")
    if cursor != physical:
        raise AssertionError(f"覆盖终点 {cursor}，预期 P={physical}")


def preview(tiles: List[Tuple[int, int]]) -> str:
    """显示首尾块，省略号只影响打印。"""

    def intervals(items):
        return " ".join(f"[{left},{right})" for left, right in items)

    if len(tiles) <= HEAD_TILES + TAIL_TILES:
        return intervals(tiles)
    return intervals(tiles[:HEAD_TILES]) + " ... " + intervals(tiles[-TAIL_TILES:])


def decimal_for(name: str):
    """每次读到参数就检查，避免后一次赋值掩盖先前的非法输入。"""

    def parse(text: str) -> int:
        if not text.isascii() or not text.isdecimal():
            raise argparse.ArgumentTypeError("请使用非负十进制整数")
        try:
            value = int(text)
            check_value(name, value)
        except ValueError as error:
            raise argparse.ArgumentTypeError(str(error)) from error
        return value

    return parse


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument(
        N_FLAG, type=decimal_for(N_FLAG), default=DEFAULT_N,
        help=f"有效元素数 {MIN_N} 至 {MAX_N}，默认 {DEFAULT_N}",
    )
    parser.add_argument(
        CORES_FLAG, type=decimal_for(CORES_FLAG), default=DEFAULT_CORES,
        help=f"核数上限 {MIN_CORES} 至 {MAX_CORES}，默认 {DEFAULT_CORES}",
    )
    parser.add_argument(
        TILE_FLAG, type=decimal_for(TILE_FLAG), default=DEFAULT_TILE,
        help=f"块长 {MIN_TILE} 至 {MAX_TILE} 个元素，须为 {UNIT} 的倍数，默认 {DEFAULT_TILE}",
    )
    args = parser.parse_args()
    n, cores, tile = args.n, args.cores, args.tile
    try:
        blocks = partition(n, cores, tile)
        check_coverage(n, cores, tile, blocks)
    except (ValueError, AssertionError) as error:
        parser.error(f"FAIL: {error}")

    units = (n + UNIT - 1) // UNIT
    physical = units * UNIT
    print(f"N={n} C={cores} T={tile}  U={units} P={physical} K={len(blocks)}")
    print(f"有效 [0,{n})  补齐 [{n},{physical}) 共 {physical - n} 项")
    for b, block in enumerate(blocks):
        print(f"核 {b} [{block.start},{block.end})  tiles={len(block.tiles)}  {preview(block.tiles)}")
    total = sum(len(block.tiles) for block in blocks)
    print(f"PASS  检查 {total} 块，完整覆盖 [0,{physical})")


if __name__ == "__main__":
    main()
