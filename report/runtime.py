"""Find Node for local KaTeX rendering and PNG export."""
import os
import shutil


def find_node():
    name = os.environ.get('REPORT_NODE')
    candidates = [name] if name else ['node']
    for candidate in candidates:
        path = shutil.which(candidate)
        if path:
            return path
    raise RuntimeError('生成报告需要 Node.js 20 或更新版本；请将 node 放入 PATH，或设置 REPORT_NODE 为其完整路径。')
