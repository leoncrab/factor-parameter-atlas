#!/usr/bin/env python3
"""Local POST /reports service. Input JSON -> complete offline ZIP response."""
import argparse
import json
import shutil
import subprocess
import tempfile
import zipfile
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from report_api import generate_report
from report_input import InputError, strict_json

class Handler(BaseHTTPRequestHandler):
    def reply(self,status,data):
        body=json.dumps(data,ensure_ascii=False).encode();self.send_response(status);self.send_header('Content-Type','application/json; charset=utf-8');self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)

    def do_GET(self):
        if self.path=='/health': self.reply(200,{'status':'ok','contract':'single-factor-parameter-report/v1'})
        else: self.reply(404,{'error':'使用 POST /reports 生成报告，GET /health 查看状态。'})

    def do_POST(self):
        if self.path!='/reports':return self.reply(404,{'error':'未知路径'})
        if self.headers.get_content_type()!='application/json':return self.reply(415,{'error':'Content-Type 需要 application/json'})
        try: n=int(self.headers.get('Content-Length',''))
        except ValueError:return self.reply(411,{'error':'需要 Content-Length'})
        if n<=0 or n>64*1024*1024:return self.reply(413,{'error':'请求体须为非空 JSON，最大 64 MiB。'})
        try:
            obj=strict_json(self.rfile.read(n).decode('utf-8-sig'))
            if not isinstance(obj,dict): raise InputError('请求体必须是 JSON 对象。')
            with tempfile.TemporaryDirectory(prefix='factor-report-') as tmp:
                out=Path(tmp)/'report';generate_report(obj,out);archive=Path(tmp)/'report.zip'
                with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED) as z:
                    for f in sorted(out.rglob('*')):
                        if f.is_file():z.write(f,f.relative_to(out))
                self.send_response(200);self.send_header('Content-Type','application/zip');self.send_header('Content-Disposition','attachment; filename="report.zip"');self.send_header('Content-Length',str(archive.stat().st_size));self.end_headers()
                with archive.open('rb') as f:shutil.copyfileobj(f,self.wfile)
        except (BrokenPipeError,ConnectionResetError): return
        except (InputError,ValueError,UnicodeError) as exc:self.reply(400,{'error':str(exc)})
        except (OSError,RuntimeError,subprocess.SubprocessError) as exc:self.reply(500,{'error':str(exc)})

if __name__=='__main__':
    parser=argparse.ArgumentParser(description='只在本机监听的离线报告 API');parser.add_argument('--port',type=int,default=8765);args=parser.parse_args()
    with HTTPServer(('127.0.0.1',args.port),Handler) as server:
        print(f'POST http://127.0.0.1:{server.server_port}/reports',flush=True)
        try:server.serve_forever()
        except KeyboardInterrupt:pass
