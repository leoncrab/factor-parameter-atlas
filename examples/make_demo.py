"""Create a deterministic report input using smooth synthetic metric values."""
from __future__ import annotations

import itertools
import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "report"))
from report_renderer import GRIDS, SAMPLES

NAMES = {"F000001": "N日收益率", "F000004": "N月动量", "F000131": "MACD柱"}


def sample_metrics(coordinates, segment):
    # Smooth variation across measured grid coordinates, shifted in each period.
    x = sum((axis + 1) * value for axis, value in enumerate(coordinates))
    signal = math.sin(3 * x + 0.57 * segment) + 0.5 * math.cos(x - segment)
    return {
        "annual_excess": round(0.07 * signal, 6),
        "information_ratio": round(signal * 0.8, 6),
        "sortino_ratio": round(signal * 1.2, 6),
        "max_drawdown": round(0.2 - 0.08 * signal, 6),
        "absolute_drawdown": round(0.24 - 0.06 * signal, 6),
        "ic_by_horizon": {
            str(h): {
                "rank_ic": round(0.05 * math.sin(x + segment + h / 10), 6),
                "icir": round(0.4 * math.sin(x + segment + h / 10), 6),
            }
            for h in (1, 5, 20)
        },
    }


def build_demo():
    families = []
    for fid, axes in GRIDS.items():
        points = []
        for values in itertools.product(*axes.values()):
            coordinates = [(v - grid[0]) / (grid[-1] - grid[0]) for v, grid in zip(values, axes.values())]
            points.append({
                "parameters": dict(zip(axes, values)),
                "samples": {key: sample_metrics(coordinates, index) for index, (key, _, _) in enumerate(SAMPLES)},
            })
        families.append({"id": fid, "name": NAMES[fid], "points": points})
    return {
        "metadata": {
            "run_id": "synthetic-grid-v1",
            "data_as_of": "2025-12-31",
            "is_test_data": True,
            "strict_pit_eligible": False,
            "protocol_rows": [
                ["数据来源", "合成演示。用平滑函数生成各参数、各样本的指标，未使用行情或证券账户。"],
                ["研究用途", "检验读表、排序、曲面绘制与离线导出。截止日期仅为标签示例。"],
            ],
        },
        "families": families,
    }


if __name__ == "__main__":
    print(json.dumps(build_demo(), ensure_ascii=False, indent=2))
