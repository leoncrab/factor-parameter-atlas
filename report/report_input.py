"""Validate an upstream backtest result; never compute or impute performance."""
from __future__ import annotations
import copy
import itertools
import json
import math
from datetime import date
from pathlib import Path
from report_renderer import GRIDS, SAMPLES, METRICS


class InputError(ValueError):
    """The result is not an instance of this report's input contract."""


def require(condition, message):
    if not condition:
        raise InputError(message)


def obj(value, location):
    require(isinstance(value, dict), location + ' 必须为对象。')
    return value


def strict_json(text):
    def pairs(items):
        out = {}
        for k, v in items:
            require(k not in out, 'JSON 字段重复：' + k)
            out[k] = v
        return out
    def bad_constant(v):
        raise InputError('不接受 NaN 或 Infinity：' + v)
    return json.loads(text, object_pairs_hook=pairs, parse_constant=bad_constant)


def check_metric(rec, key, path):
    loc = f'{path}/{key}'
    require(key in rec, loc + ' 缺字段；缺失结果请显式写 null 并说明原因。')
    val = rec[key]
    if val is None:
        reason = obj(rec.get('missing_reasons', {}), path+'/missing_reasons').get(key) or rec.get(key+'_reason') or rec.get('reason')
        require(isinstance(reason, str) and reason.strip(), loc+' 为 null 时须给出缺失原因。')
    else:
        require(type(val) in (int,float) and math.isfinite(val), loc + ' 须为有限数字或 null。')
        if key=='rank_ic': require(-1 <= val <= 1, loc+' 不在 [-1,1]。')
        if key in ('max_drawdown','absolute_drawdown'): require(0 <= val <= 1, loc+' 须用 [0,1] 的正损失比例。')


def validate_results(result):
    """Accept a JSON path or decoded dict. Return a validated, independent copy."""
    if isinstance(result, (str, Path)):
        raw = strict_json(Path(result).read_text(encoding='utf-8-sig'))
    else:
        raw = result
    obj(raw, '根节点'); meta=copy.deepcopy(obj(raw.get('metadata'), 'metadata'))
    require(type(meta.get('is_test_data')) is bool, 'metadata.is_test_data 必须是布尔值。')
    require(type(meta.get('strict_pit_eligible')) is bool, 'metadata.strict_pit_eligible 必须是布尔值。')
    require(isinstance(meta.get('run_id'), str) and meta['run_id'].strip(), 'metadata.run_id 不能为空。')
    try:
        as_of=date.fromisoformat(meta['data_as_of'])
        require(as_of.isoformat()==meta['data_as_of'] and as_of>=date(2024,9,2), '截止日需为 YYYY-MM-DD，且不早于样本外起点。')
    except (KeyError,TypeError,ValueError) as exc:
        raise InputError('metadata.data_as_of 需要有效的样本外截止日期 YYYY-MM-DD。') from exc
    require(isinstance(meta.get('protocol_rows'),list) and meta['protocol_rows'] and all(isinstance(row,list) and len(row)==2 and all(isinstance(s,str) and s.strip() for s in row) for row in meta['protocol_rows']), 'metadata.protocol_rows 需要非空的 [项目, 口径] 字符串对列表。')
    require(meta.setdefault('ic_horizons',[1,5,20])==[1,5,20] and meta.setdefault('default_ic_horizon',20)==20,'本模板采用 1/5/20 日 IC，默认显示 20 日。')
    sample_keys={s[0] for s in SAMPLES}; families=copy.deepcopy(raw.get('families'))
    require(isinstance(families,list) and len(families)==len(GRIDS) and all(isinstance(f,dict) and isinstance(f.get('id'),str) for f in families) and {f['id'] for f in families}==set(GRIDS),'须恰好包含 F000001、F000004、F000131 三个因子。')
    families.sort(key=lambda f:list(GRIDS).index(f['id']))
    for f in families:
        fid=f['id']; axes=GRIDS[fid];points=f.get('points'); expected=set(itertools.product(*axes.values())); seen=set(); identifiers=set()
        require(isinstance(f.get('name'),str) and f['name'].strip(),fid+' 缺少因子名称。')
        if 'axes' in f: require(f['axes']==axes, fid+' 的 axes 与标准网格不符。')
        f['axes']=copy.deepcopy(axes);require(isinstance(points,list) and len(points)==len(expected),f'{fid} 需要 {len(expected)} 个参数点。')
        for p in points:
            obj(p,fid+'/points');pars=obj(p.get('parameters'),fid+'/parameters');require(set(pars)==set(axes) and all(type(v) is int for v in pars.values()),fid+' 参数字段或类型错误。')
            coord=tuple(pars[k] for k in axes);require(coord in expected and coord not in seen,f'{fid} 非法或重复的参数组合：{coord}');seen.add(coord)
            p['parameters']={k:pars[k] for k in axes};pid=p.setdefault('point',fid+'_'+'_'.join(f'{k}{pars[k]}' for k in axes));require(isinstance(pid,str) and pid.strip() and pid not in identifiers,f'{fid} 参数点名称缺失或重复。');identifiers.add(pid)
            samples=obj(p.get('samples'),pid+'/samples');require(set(samples)==sample_keys,pid+' 必须提供且仅提供四个样本。')
            for sample,rec in samples.items():
                loc=f'{pid}/{sample}';obj(rec,loc)
                for key,*_ in METRICS:
                    if key not in ('rank_ic','icir'): check_metric(rec,key,loc)
                if 'absolute_drawdown' in rec:
                    check_metric(rec, 'absolute_drawdown', loc)
                horizons=obj(rec.get('ic_by_horizon'),loc+'/ic_by_horizon');require(set(horizons)=={'1','5','20'},loc+' 必须提供独立的 1/5/20 日 IC。')
                for h,v in horizons.items():
                    obj(v,loc+'/'+h);check_metric(v,'rank_ic',loc+'/'+h);check_metric(v,'icir',loc+'/'+h)
                for key in ('rank_ic','icir'): rec[key]=horizons['20'][key]
        points.sort(key=lambda p:tuple(p['parameters'][k] for k in axes))
    normalized={'metadata':meta, 'families':families}
    try: json.dumps(normalized,allow_nan=False)
    except (ValueError,TypeError,OverflowError) as err: raise InputError('输入必须能编码为标准 JSON：'+str(err)) from err
    return normalized
