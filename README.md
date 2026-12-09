# Factor Parameter Atlas · 单因子定参图

从一份参数回测结果 JSON 生成可离线阅读的中文 HTML 报告。用四段样本回答同一个问题：某个参数是否只在一个区间表现突出，相邻参数在样本外还能否保持相似表现？

![合成示例中的月动量年化超额收益曲面，四个面板对应四段样本](docs/monthly-preview.png)

| 因子 | 参数 | 在报告里怎么看 |
| --- | --- | --- |
| N 日收益率 | 26 个回看窗口 | 一张折线图比较四段样本，在相同 N 处对齐读数 |
| N 月动量 | 6 个回看月数 × 3 个跳过月数 | 四段样本各占一个面，共用色阶与高度范围 |
| MACD 柱 | 4 个快线期 × 4 个慢线期 × 3 个信号期 | 选择样本，比较同一组快慢线在三个信号期切片上的表现 |

曲面上的红点对应输入中的参数组合。红点之间的曲面来自插值。报告末尾的 12 张表保留 368 条参数样本记录，可按指标排序并核对精确值。报告接收上游已经计算好的分段绩效和 IC 指标，示例中的数字由确定性函数生成，无需行情、账户或数据库。

[下载完整示例报告（ZIP）](https://github.com/leoncrab/factor-parameter-atlas/releases/latest/download/factor-parameter-atlas-demo.zip)，解压后打开主 HTML，即可离线浏览四段样本的曲线、曲面和参数表。

## 快速运行

在仓库根目录执行。校验 JSON 只需 Python 3.10+ 标准库。

```sh
python3 report/report_api.py --input examples/demo.json --check
```

生成完整报告需要 Node.js 20+、npm 和支持 WebGL 的 Chromium。首次安装时需要联网。

```sh
npm ci
npx playwright install chromium
python3 report/report_api.py --input examples/demo.json --output build/demo
```

在 Linux 新环境可使用 `npx playwright install --with-deps chromium` 安装浏览器及系统依赖。若已有本机 Chrome，可以跳过下载，用 `REPORT_CHROMIUM` 指定可执行文件路径。`REPORT_NODE`、`REPORT_PLAYWRIGHT_MODULE` 可分别指定 Node 和 Playwright 模块路径。

生成完毕后，命令会打印主 HTML 的路径。打开主文件时保留旁边的 `assets/` 文件夹。下次生成请选新目录或空目录，以保留之前的报告。

| 生成内容 | 用途 |
| --- | --- |
| 主 HTML | 四项指标图（ANER、IR、Sortino、Rank IC）、参数表、口径与公式 |
| `assets/print-surfaces/` | 6 张月动量及 24 张 MACD 曲面 PNG，含 1、5、20 日 Rank IC，供打印及静态阅读 |
| `生成记录.json`、`assets/print-surfaces/snapshots.json` | 记录数据截止日、输入摘要、图表数量、实测点数量、文件 SHA-256 |

## 接入自己的结果

1. 参照 [输入字段与缺失值约定](docs/input-format.md) 填写 JSON。用 [完整合成示例](examples/demo.json) 对照字段。要更改示例形状，可编辑 [生成脚本](examples/make_demo.py)，运行 `python3 examples/make_demo.py > my-results.json`。
2. 在元数据里写明实际股票池、基准、成本、信号与成交时点。四段取同一连续账户的分段结果，各自评估段内 1、5、20 日 IC。因子定义、滚动训练和分段绩效算法见 [研究口径](docs/methodology.md)。
3. 将快速运行命令里的 `examples/demo.json` 换成自己的文件。表格默认显示 20 日 IC。Excess MDD 在 JSON 中用正损失比例表示，在表格中显示为负数。IC 和 ICIR 的最优标记取绝对值，排序保留符号。

### Python 接口

```python
import sys
sys.path.insert(0, "report")
from report_api import generate_report, validate_results

result = validate_results("examples/demo.json")  # 也接受已解析的 dict
main_html = generate_report(result, "build/from-python")
print(main_html)
```

### 本机 HTTP 接口

```sh
python3 report/http_api.py --port 8765
```

在另一个终端从仓库根目录执行。生成成功时返回包含全部资源的 ZIP。

```sh
curl --fail http://127.0.0.1:8765/health
curl --fail -H 'Content-Type: application/json' --data-binary @examples/demo.json \
  http://127.0.0.1:8765/reports -o report.zip
```

服务仅监听回环地址，一次处理一份报告。`POST /reports` 接受带 Content-Length 的 UTF-8 JSON，最大 64 MiB。校验错误返回 400，生成错误返回 500，详情见响应的 `error` 字段。

## 代码导航

- [输入校验](report/report_input.py) 负责完整网格、分段、期限和缺失原因。[页面渲染器](report/report_renderer.py) 生成页面、折线和参数表。
- [前端图表](report/assets/) 负责样本选择、排序和三维交互。[快照导出器](report/export_snapshots.cjs) 用离线浏览器校验网格处的数值并导出 PNG。
- [持续集成](.github/workflows/demo.yml) 生成完整合成报告并验证文件摘要；可下载运行记录里的报告压缩包进行浏览。
- 本项目代码采用 [MIT 许可](LICENSE)。随附的 [Plotly.js](report/assets/plotly/) 和 [KaTeX](report/assets/katex/) 保留各自的许可证和来源记录。

同系列的 [Factor Performance Report](https://github.com/leoncrab/factor-performance-report) 用于评估单个因子的预测能力、分组收益、换手和净值。
