#!/usr/bin/env node
'use strict';
// Build print/fallback PNGs from the live report. No database or prior images are read.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const {pathToFileURL} = require('node:url');
const MAIN = '主文件_单因子参数回测可视化研究_正式报告.html';
const sha = buffer => crypto.createHash('sha256').update(buffer).digest('hex');
const exists = file => Boolean(file && fs.existsSync(file));
function browserRuntime() {
  let modulePath = process.env.REPORT_PLAYWRIGHT_MODULE;
  if (!modulePath) { try { modulePath = require.resolve('playwright'); } catch {} }
  if (!modulePath) throw new Error('缺少 Playwright。请在项目根目录运行 npm install，或设置 REPORT_PLAYWRIGHT_MODULE。');
  const {chromium} = require(modulePath);
  const selected = process.env.REPORT_CHROMIUM;
  if (selected && !exists(selected)) throw new Error('REPORT_CHROMIUM 指定的浏览器不存在：'+selected);
  const localCandidates = process.platform === 'darwin' ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium'] : process.platform === 'win32' ? [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean).map(d=>path.join(d, 'Google/Chrome/Application/chrome.exe')) : ['/usr/bin/chromium','/usr/bin/chromium-browser','/usr/bin/google-chrome'];
  const executablePath = selected || [chromium.executablePath(), ...localCandidates].find(exists);
  if (!executablePath) throw new Error('找不到 Chromium。请运行 npx playwright install chromium，或通过 REPORT_CHROMIUM 指定本地 Chrome/Chromium。');
  return {chromium, executablePath};
}

// Executed inside the browser. Read the coordinates and value of every rendered marker
// and the matching grid node, rather than assuming a changed selector means a new plot.
function checkView({id, sample, horizon}) {
  const s = ParameterSurfaces.states.find(item=>item.div.id===id);
  if (s?.div.dataset.ready==='error') throw new Error(id+'：'+s.div.dataset.error);
  if (!s || !s.rendered || !s.visible || s.dirty || s.div.dataset.ready!=='true' || ReportState.horizon!==horizon || (s.axes.c && s.sample!==sample)) return false;
  const panels = s.axes.c ? s.family.axes[s.axes.c].map(c=>({sample,c})) : ReportState.samples.map(t=>({sample:t.key,c:null}));
  const traces = s.div.data || [], annotations = s.div.layout.annotations || [];
  let markers=0, surfaces=0, empty=0;
  for (let i=0;i<panels.length;i++) {
    const panel=panels[i], scene=i?'scene'+(i+1):'scene';
    const points=s.family.points.filter(p=>!s.axes.c || p.parameters[s.axes.c]===panel.c);
    const value=p=>ReportState.value(p.samples[panel.sample],s.metric.key);
    const observed=points.filter(p=>Number.isFinite(value(p)));
    const scatter=traces.find(t=>t.type==='scatter3d' && (t.scene||'scene')===scene);
    const surface=traces.find(t=>t.type==='surface' && (t.scene||'scene')===scene);
    if (!observed.length) { if(scatter || surface) return false; empty++; continue; }
    if (!scatter || !surface || scatter.mode!=='markers' || scatter.z.length!==observed.length || surface.connectgaps!==false || surface.hoverinfo!=='skip') return false;
    const plot = s.div._fullLayout?.[scene]?._scene?.glplot;
    if (!plot || plot.gl?.isContextLost?.()) throw new Error(id+' / '+scene+' 的 WebGL 曲面未能绘制。');
    const sampleLabel=ReportState.samples.find(x=>x.key===panel.sample).label;
    for(let j=0;j<observed.length;j++) {
      const p=observed[j],x=p.parameters[s.axes.x],y=p.parameters[s.axes.y];
      if(scatter.x[j]!==x || scatter.y[j]!==y || scatter.z[j]!==value(p) || !scatter.hovertext[j].startsWith(sampleLabel)) return false;
    }
    // A blank input or absent parameter combination must still be blank on the surface.
    for(const y of s.family.axes[s.axes.y]) for(const x of s.family.axes[s.axes.x]) {
      const p=points.find(t=>t.parameters[s.axes.x]===x && t.parameters[s.axes.y]===y);
      const ix=surface.x.indexOf(x), iy=surface.y.indexOf(y);
      if (ix<0 || iy<0) return false;
      const z=surface.z[iy][ix], input=p ? value(p) : null;
      if (Number.isFinite(input) ? z!==input : z!==null) return false;
    }
    markers+=observed.length;surfaces++;
  }
  if (traces.length!==2*surfaces || annotations.filter(a=>a.text==='无有效观测值').length!==empty) return false;
  return {panels:panels.length,surfaces,empty,markers,relative:ParameterSurfaces.snapshotPath(s)};
}

function decodePng(url) {
  const m=/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(url);
  if (!m) throw new Error('绘图引擎未返回 PNG。');
  const b=Buffer.from(m[1],'base64');
  if(b.length<33 || !b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) || !b.readUInt32BE(16) || !b.readUInt32BE(20)) throw new Error('无效的 PNG 图像。');
  return b;
}

async function exportSnapshots(directory) {
  const root=fs.realpathSync(directory), html=path.join(root,MAIN), assets=path.join(root,'assets');
  if(!fs.statSync(html).isFile() || !fs.statSync(assets).isDirectory()) throw new Error('输出目录中需要主 HTML 和 assets/。');
  const {chromium,executablePath}=browserRuntime();
  // Source copy is intentionally made without old print images, even for re-exports.
  const isolated=fs.mkdtempSync(path.join(os.tmpdir(),'factor-snapshot-source-'));
  const staging=fs.mkdtempSync(path.join(assets,'.snapshot-export-'));
  const fresh=path.join(staging,'new'), previous=path.join(staging,'previous'), destination=path.join(assets,'print-surfaces');
  let browser, keepRollback=false;
  try {
    const sourceHtml=fs.readFileSync(html); fs.writeFileSync(path.join(isolated,MAIN),sourceHtml);
    fs.cpSync(assets,path.join(isolated,'assets'),{recursive:true,filter:src=>src!==destination && !path.basename(src).startsWith('.snapshot-export-')});
    fs.mkdirSync(fresh);
    browser=await chromium.launch({headless:true,executablePath});
    const context=await browser.newContext({viewport:{width:1440,height:1000},deviceScaleFactor:1,offline:true});
    const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(pathToFileURL(path.join(isolated,MAIN)).href);
    await page.waitForFunction(()=>window.ParameterSurfaces && window.ReportState && window.Plotly);
    await page.evaluate(()=>document.fonts.ready.then(()=>true));
    const {states,samples,expected}=await page.evaluate(()=>({states:ParameterSurfaces.states.map(s=>({id:s.div.id,family:s.family.id,metric:s.metric.key,sliced:Boolean(s.axes.c)})),samples:ReportState.samples.map(s=>s.key),expected:ReportState.families.filter(f=>Object.keys(f.axes).length>=2).length*4}));
    if(states.length!==expected) throw new Error('报告包含的三维指标区域不完整。');
    const views=[];
    for(const s of states) {
      for(const horizon of s.metric==='rank_ic'?[1,5,20]:[20]) for(const sample of s.sliced?samples:['all']) {
        const req={id:s.id,horizon,sample};
        await page.evaluate(({id,horizon,sample})=>{
          ReportState.setHorizon(horizon);
          const state=ParameterSurfaces.states.find(s=>s.div.id===id);
          state.div.scrollIntoView({block:'center'});
          if (state.axes.c && state.sample!==sample) ParameterSurfaces.selectSample(state,sample);
        },req);
        const handle=await page.waitForFunction(checkView,req,{timeout:45000});
        const check=await handle.jsonValue();await handle.dispose();
        const name=path.posix.basename(check.relative);
        if(check.relative!=='assets/print-surfaces/'+name || !/^[A-Za-z0-9_-]+\.png$/.test(name) || fs.existsSync(path.join(fresh,name))) throw new Error('不支持或重复的快照名称：'+check.relative);
        const url=await page.evaluate(async id=>{const d=document.getElementById(id);return Plotly.toImage(d,{format:'png',width:d.clientWidth,height:d.clientHeight,scale:2});},s.id);
        const png=decodePng(url);fs.writeFileSync(path.join(fresh,name),png,{flag:'wx'});
        views.push({image:name,family:s.family,metric:s.metric,sample,ic_horizon:s.metric==='rank_ic'?horizon:null,panels:check.panels,surfaces:check.surfaces,empty_panels:check.empty,measured_points:check.markers,width:png.readUInt32BE(16),height:png.readUInt32BE(20),sha256:sha(png)});
      }
      console.error('已导出 '+s.family+' / '+s.metric);
    }
    if(errors.length) throw new Error('报告运行出错：'+errors.join('; '));
    await browser.close();browser=null;
    const result={report_sha256:sha(sourceHtml),snapshot_count:views.length,panels:views.reduce((n,v)=>n+v.panels,0),surfaces:views.reduce((n,v)=>n+v.surfaces,0),empty_panels:views.reduce((n,v)=>n+v.empty_panels,0),views};
    fs.writeFileSync(path.join(fresh,'snapshots.json'),JSON.stringify(result,null,2)+'\n');
    // Refuse to replace an unrelated directory. Publish only after every view verified.
    const old=fs.existsSync(destination);
    if(old){
      if(!fs.lstatSync(destination).isDirectory()) throw new Error('print-surfaces 不是普通目录。');
      const allowed=new Set(['snapshots.json','.DS_Store',...views.map(v=>v.image)]);
      if(fs.readdirSync(destination,{withFileTypes:true}).some(e=>!e.isFile()||!allowed.has(e.name))) throw new Error('print-surfaces 含有非本次报告的文件；请改用新的报告输出目录。');
      fs.renameSync(destination,previous);
    }
    try {fs.renameSync(fresh,destination);} catch(e) {if(old){keepRollback=true;fs.renameSync(previous,destination);keepRollback=false;}throw e;}
    return result;
  } finally {
    if(browser) await browser.close().catch(()=>{});
    fs.rmSync(isolated,{recursive:true,force:true});
    if(!keepRollback) fs.rmSync(staging,{recursive:true,force:true});
  }
}
module.exports={exportSnapshots};
if(require.main===module){
  if(process.argv.length!==3 || ['-h','--help'].includes(process.argv[2])) {console.log('用法：node export_snapshots.cjs <含主HTML和assets的报告输出目录>');process.exitCode=process.argv.length===3?0:2;}
  else exportSnapshots(process.argv[2]).then(r=>console.log(JSON.stringify({snapshot_count:r.snapshot_count,panels:r.panels,surfaces:r.surfaces,empty_panels:r.empty_panels}))).catch(e=>{console.error('快照导出失败：'+e.message);process.exitCode=1;});
}
