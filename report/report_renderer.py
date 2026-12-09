"""The three standard factor charts and their static, offline presentation."""
import html, json, math
from pathlib import Path
from protocol_content import render_protocol, oos_end_label
HERE=Path(__file__).resolve().parent
NAME = '主文件_单因子参数回测可视化研究_正式报告.html'
SAMPLES = [
    ('sample1', '样本1（2005—2009）', '#2874af'),
    ('sample2', '样本2（2010—2018）', '#d68b36'),
    ('sample3', '样本3（2019—2024.08）', '#50916b'),
    ('oos', '样本外（2024.09—数据截止日）', '#8862aa'),
]
GRIDS = {
    'F000001': {'N': sorted(set(range(1, 482, 20)) | {20})},
    'F000004': {'N': [3, 6, 9, 12, 18, 24], 'LagMonths': [0, 1, 2]},
    'F000131': {'Fast': [6, 9, 12, 15], 'Slow': [20, 26, 35, 50], 'Signal': [5, 9, 13]},
}
METRICS = [
    ('annual_excess', 'ANER', True, 'max'),
    ('information_ratio', 'IR', False, 'max'),
    ('sortino_ratio', 'Sortino Ratio', False, 'max'),
    ('rank_ic', 'Rank IC', False, 'abs'),
    ('icir', 'ICIR', False, 'abs'),
    ('max_drawdown', 'Excess MDD', True, 'max'),
]
CHART_METRICS = METRICS[:4]


def finite(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def canonical(data):
    return json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False)


def script_json(data):
    # Parameter object order is semantic: monthly X=N/Y=Lag, table Fast/Slow/Signal.
    return json.dumps(data, ensure_ascii=False, separators=(',', ':'), allow_nan=False).replace('<', '\\u003c').replace('>', '\\u003e').replace('&', '\\u0026')


def metric_record(record, key, horizon=20):
    return record.get('ic_by_horizon', {}).get(str(horizon), {}) if key in ('rank_ic', 'icir') else record


def value(record, key, horizon=20):
    raw = metric_record(record, key, horizon).get(key)
    if not finite(raw):
        return None
    return -abs(raw) if key == 'max_drawdown' and raw != 0 else raw


def reason(record, key, horizon=20):
    rec = metric_record(record, key, horizon)
    return rec.get('missing_reasons', {}).get(key) or rec.get(key + '_reason') or rec.get('reason') or '当前回测输入未提供该指标。'


def format_value(v, percent=False):
    if not finite(v):
        return '—'
    return f'{v * 100:.2f}%' if percent else f'{v:.4f}'


def quality(v, rule):
    return abs(v) if rule == 'abs' else -v if rule == 'min' else v


def winners(family, sample, metric, horizon=20):
    key, _, _, rule = metric
    vals = [value(p['samples'][sample], key, horizon) for p in family['points']]
    usable = [quality(v, rule) for v in vals if finite(v)]
    if not usable:
        return set()
    best = max(usable)
    return {p['point'] for p, v in zip(family['points'], vals)
            if finite(v) and math.isclose(quality(v, rule), best, rel_tol=1e-10, abs_tol=1e-12)}


def sample_label(key, metadata):
    label = next(label for s, label, _ in SAMPLES if s == key)
    return label.replace('数据截止日', oos_end_label(metadata))


def daily_svg(family, metric, metadata):
    key, label, percent, _ = metric
    points = family['points']
    vals = [value(p['samples'][s], key) for p in points for s, _, _ in SAMPLES]
    vals = [v for v in vals if finite(v)]
    lo, hi = (min(0, *vals), max(0, *vals)) if vals else (-1, 1)
    span = hi - lo or max(abs(hi), .01)
    low, high = lo - span * .1, hi + span * .1
    xs = family['axes']['N']
    X = lambda n: 90 + (n - min(xs)) / (max(xs) - min(xs) or 1) * 1200
    Y = lambda v: 340 - (v - low) / (high - low) * 240
    out = [f'<svg class="daily-parameter-chart" viewBox="0 0 1380 440" role="img" aria-label="{label}参数曲线，四段独立评估">']
    for i in range(5):
        v = low + (high - low) * i / 4
        y = Y(v)
        out.append(f'<line x1="90" x2="1290" y1="{y}" y2="{y}" stroke="#e2e9f1"/><text x="78" y="{y+4}" font-size="12" fill="#63758a" text-anchor="end">{format_value(v,percent)}</text>')
    for n in xs:
        out.append(f'<text data-n="{n}" x="{X(n)}" y="365" text-anchor="middle" font-size="11" fill="#63758a">{n}</text>')
    out.append('<text x="690" y="402" text-anchor="middle" font-size="14" fill="#425d74">N（交易日）</text>')
    for i, (sample, _, color) in enumerate(SAMPLES):
        legend = sample_label(sample, metadata)
        lx = 100 + 320 * i
        out.append(f'<line x1="{lx}" x2="{lx+28}" y1="32" y2="32" stroke="{color}" stroke-width="2"/><text x="{lx+36}" y="37" font-size="12" fill="{color}">{html.escape(legend)}</text>')
        best = winners(family, sample, metric)
        segments = [[]]
        for p in points:
            v = value(p['samples'][sample], key)
            if finite(v):
                segments[-1].append(f'{X(p["parameters"]["N"])},{Y(v)}')
            else:
                segments.append([])
        for segment in segments:
            if len(segment) > 1:
                coords = ' '.join(segment)
                out.append(f'<polyline points="{coords}" fill="none" stroke="{color}" stroke-width="1.8"/>')
        for p in points:
            v = value(p['samples'][sample], key)
            if not finite(v):
                continue
            x, y, is_best = X(p['parameters']['N']), Y(v), p['point'] in best
            tip = f'{family["name"]} · N={p["parameters"]["N"]}\n{legend}\n{label}' + ('（20日）' if key == 'rank_ic' else '') + f'：{format_value(v,percent)}' + ('\n本样本最优参数' if is_best else '')
            out.append(f'<g class="observed-point" data-point="{html.escape(p["point"])}" data-sample="{sample}" data-metric="{key}" data-value="{v}" data-best="{str(is_best).lower()}" data-tip="{html.escape(tip,quote=True)}"><circle cx="{x}" cy="{y}" r="7" fill="transparent"/><circle cx="{x}" cy="{y}" r="3.7" fill="{color}"/>')
            if is_best:
                out.append(f'<circle cx="{x}" cy="{y}" r="8" fill="none" stroke="#e03131" stroke-width="2.2"/>')
            out.append('</g>')
    if not vals:
        out.append('<text x="690" y="215" text-anchor="middle" fill="#8190a0" font-size="18">无有效观测值，原因见结果表</text>')
    return ''.join(out) + '</svg>'


def static_table(family, metadata):
    out = [f'<article class="results-family" data-family="{family["id"]}"><div class="results-family-heading"><h3 class="full-family-title">{html.escape(family["name"])}</h3></div><div class="results-sample-grid">']
    params = list(family['axes'])
    for sample, _, _ in SAMPLES:
        out.append(f'<section class="results-sample-card" data-family="{family["id"]}" data-sample="{sample}"><div class="results-sample-heading"><h4 class="results-sample-title">{html.escape(sample_label(sample,metadata))}</h4></div><div class="table-wrap results-table-scroll"><table class="all-parameter-table results-table static-results" data-family="{family["id"]}" data-sample="{sample}"><thead><tr>')
        out.extend(f'<th>{html.escape(k)}</th>' for k in params)
        out.extend(f'<th>{label}</th>' for _, label, _, _ in METRICS)
        out.append('</tr></thead><tbody>')
        best = {m[0]: winners(family, sample, m) for m in METRICS}
        for point in family['points']:
            out.append(f'<tr data-point="{html.escape(point["point"])}">')
            out.extend(f'<th class="results-parameter">{point["parameters"][k]}</th>' for k in params)
            for key, label, percent, _ in METRICS:
                rec = point['samples'][sample]
                v = value(rec, key)
                is_best = point['point'] in best[key]
                cls = 'results-metric-cell' + (' results-missing' if v is None else '') + (' results-best' if is_best else '')
                title = reason(rec, key) if v is None else f'{label}：{format_value(v,percent)}' + ('；同样本最优' if is_best else '')
                val_attr = '' if v is None else f' data-value="{v}"'
                shown = format_value(v,percent) if v is not None else ('估值缺口' if rec.get('account_status') == 'incomplete_segment' and key not in ('rank_ic','icir') else '不可计算')
                out.append(f'<td class="{cls}" data-sample="{sample}" data-metric="{key}" data-best="{str(is_best).lower()}"{val_attr} title="{html.escape(title,quote=True)}">{shown}' + ('<span class="results-best-marker">◆</span>' if is_best else '') + '</td>')
            out.append('</tr>')
        out.append('</tbody></table></div></section>')
    out.append('</div></article>')
    return ''.join(out)


def render(families, metadata, output):
    head=(HERE/'templates'/'head.html').read_text(encoding='utf-8')
    test_banner = '<p class="run-test-banner">演示数据 · 仅用于展示图表和表格功能</p>' if metadata['is_test_data'] else ''
    body = [test_banner, '<main><header class="hero"><h1>单因子多参数绩效可视化</h1><nav><a href="#protocol">统一研究口径</a><a href="#daily">N日收益率</a><a href="#monthly">N月动量</a><a href="#macd">MACD柱</a><a href="#all-results">全部参数结果</a></nav></header><div class="content">', render_protocol(metadata, HERE/'assets')]
    sections = {'F000001':'daily','F000004':'monthly','F000131':'macd'}
    for family in families:
        body.append(f'<section id="{sections[family["id"]]}"><div class="family-heading"><h3>{html.escape(family["name"])}</h3></div>')
        for metric in CHART_METRICS:
            key, label, _, _ = metric
            presentation = 'class="figure"' if family['id'] == 'F000001' else 'class="figure parameter-figure" data-static="true"'
            body.append(f'<div {presentation} id="{family["id"]}_{key}"><h4>{label}</h4>')
            if family['id'] == 'F000001':
                body.append('<div class="chart-scroll">' + daily_svg(family, metric, metadata) + '</div>')
            else:
                sample = 'sample1' if family['id'] == 'F000131' else 'all'
                suffix = '-h20' if key == 'rank_ic' else ''
                body.append(f'<img class="parameter-print" src="assets/print-surfaces/{family["id"]}-{key}{suffix}-{sample}.png" alt="{html.escape(family["name"])} {label} 实测参数图"><noscript><p>交互图需要启用JavaScript；准确实测值可见下方结果表。</p></noscript>')
            body.append('</div>')
        body.append('</section>')
    body.append('<section id="all-results"><h2>全部参数结果</h2>' + ''.join(static_table(f,metadata) for f in families) + '</section></div></main><div id="tooltip"></div>')
    body.append('<script type="application/json" id="report-data">' + script_json(families) + '</script>')
    body.append('<script type="application/json" id="report-metadata">' + script_json(metadata) + '</script>')
    body.append('<script type="application/json" id="report-sortino-method">' + script_json({'benchmark':'以本次执行口径为准','return_basis':'策略扣费后日收益减同日期基准日收益','target_daily_excess_return':0,'annualization_days':252,'downside_denominator':'all_aligned_days','records':368}) + '</script>')
    for script in ('plotly/plotly-4.1.1.min.js','report-color-scale.js','report-state.js','parameter-surfaces.js','report-results.js'):
        body.append(f'<script src="assets/{script}"></script>')
    target = output / NAME
    target.write_text('<!doctype html><html lang="zh-CN"><head>' + head + '</head><body>' + '\n'.join(body) + '</body></html>',encoding='utf-8')
    return target
