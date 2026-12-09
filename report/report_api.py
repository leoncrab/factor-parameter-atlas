#!/usr/bin/env python3
"""Public API: validate_results(result); generate_report(result, output_dir) -> Path."""
from __future__ import annotations
import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from report_input import InputError, validate_results
from report_renderer import NAME, METRICS, render
from runtime import find_node

HERE = Path(__file__).resolve().parent


def fingerprint(data):
    return hashlib.sha256(json.dumps(data,sort_keys=True,ensure_ascii=False,separators=(',',':'),allow_nan=False).encode()).hexdigest()


def generate_report(result, output_dir) -> Path:
    """Build an offline bundle in a new/empty directory, returning its main HTML path.

    result: decoded dict or path to a UTF-8 JSON file. Never changes its contents.
    The destination is installed only after all charts have been rendered successfully.
    """
    payload=validate_results(result)
    output=Path(output_dir).expanduser().absolute()
    if output.is_symlink(): raise ValueError('输出目录不能是符号链接。')
    output=output.resolve()
    if output==HERE or HERE in output.parents: raise ValueError('请在代码目录之外选择独立的输出目录。')
    if output.exists() and (not output.is_dir() or any(output.iterdir())):
        raise FileExistsError(f'输出目录非空或已是文件，未覆盖：{output}')
    node=find_node(); output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.report-build-',dir=output.parent) as tmp:
        stage=Path(tmp)/'bundle';stage.mkdir();shutil.copytree(HERE/'assets',stage/'assets',ignore=shutil.ignore_patterns('.DS_Store','print-surfaces','__pycache__'))
        render(payload['families'],payload['metadata'],stage)
        subprocess.run([node,str(HERE/'export_snapshots.cjs'),str(stage)],check=True,timeout=1200)
        images=sorted((stage/'assets'/'print-surfaces').glob('*.png'))
        if len(images)!=30: raise RuntimeError(f'三维静态图应为 30 张，实际 {len(images)} 张；未交付半成品。')
        counts=[len(f['points']) for f in payload['families']]
        manifest={'contract':'single-factor-parameter-report/v1','run_id':payload['metadata']['run_id'],'data_as_of':payload['metadata']['data_as_of'],'is_test_data':payload['metadata']['is_test_data'],'normalized_result_sha256':fingerprint(payload),'html_sha256':hashlib.sha256((stage/NAME).read_bytes()).hexdigest(),'parameter_counts':counts,'sample_tables':4*len(counts),'parameter_samples':4*sum(counts),'default_metric_cells':len(METRICS)*4*sum(counts),'curve_images':len(images)}
        (stage/'生成记录.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
        if output.exists(): output.rmdir()  # only succeeds if it is still empty
        stage.rename(output)
    return output/NAME


def main():
    parser=argparse.ArgumentParser(description='由已计算的回测结果生成可离线打开的主报告')
    parser.add_argument('--input',required=True,help='研究员提供的 JSON 结果')
    mode=parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--output',help='新的或空的输出目录');mode.add_argument('--check',action='store_true',help='只校验输入，不启动浏览器')
    args=parser.parse_args()
    try:
        if args.check:
            payload=validate_results(args.input);print('通过：'+payload['metadata']['run_id']+'，92 个参数组合，4 个样本。')
        else: print(generate_report(args.input,args.output))
        return 0
    except (InputError, ValueError, OSError, RuntimeError, subprocess.SubprocessError) as err:
        print('生成失败：'+str(err),file=sys.stderr);return 1


if __name__=='__main__': raise SystemExit(main())
