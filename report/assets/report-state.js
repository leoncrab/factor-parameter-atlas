(function (global) {
  'use strict';
  const families = JSON.parse(document.getElementById('report-data').textContent);
  const metadata = JSON.parse(document.getElementById('report-metadata').textContent);
  const oosEndLabel = metadata.data_as_of || '数据截止日';
  const samples = [
    {key:'sample1',label:'样本1（2005—2009）',short:'样本1',color:'#2874af'},
    {key:'sample2',label:'样本2（2010—2018）',short:'样本2',color:'#d68b36'},
    {key:'sample3',label:'样本3（2019—2024.08）',short:'样本3',color:'#50916b'},
    {key:'oos',label:'样本外（2024.09—'+oosEndLabel+'）',short:'样本外',color:'#8862aa'}
  ];
  let horizon = 20;
  const icRecord = record => record?.ic_by_horizon?.[String(horizon)] || {};
  function value(record,key) {
    const raw = ['rank_ic','icir'].includes(key) ? icRecord(record)[key] : record?.[key];
    if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
    // The input stores a positive loss; the report displays a signed drawdown.
    return key === 'max_drawdown' && raw !== 0 ? -Math.abs(raw) : raw;
  }
  function reason(record,key) {
    const target = ['rank_ic','icir'].includes(key) ? icRecord(record) : record;
    return target?.missing_reasons?.[key] || target?.[key+'_reason'] || target?.reason || '暂无有效观测；未填零或补值。';
  }
  function setHorizon(next) {
    next = Number(next);
    if (![1,5,20].includes(next)) throw new Error('不支持的 IC 预测期限');
    if (next === horizon) return;
    horizon = next;
    const select = document.getElementById('ic-horizon');
    if (select) select.value = String(next);
    document.querySelectorAll('[data-current-horizon]').forEach(el=>el.textContent=String(next));
    renderDaily();
    global.dispatchEvent(new CustomEvent('report:horizon',{detail:{horizon}}));
  }
  global.ReportState = Object.freeze({families,metadata,samples,value,reason,setHorizon,
    get horizon(){return horizon;},sortState:new Map(),tableObservers:[]});
  const escape = text => String(text).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const metricDefs = [
    {key:'annual_excess',label:'ANER',percent:true},
    {key:'information_ratio',label:'IR'},
    {key:'sortino_ratio',label:'Sortino Ratio'},
    {key:'rank_ic',label:'Rank IC',absolute:true}
  ];
  function dailySVG(family,metric) {
    const points=family.points, values=points.flatMap(p=>samples.map(s=>value(p.samples[s.key],metric.key))).filter(Number.isFinite);
    const xLow=Math.min(...family.axes.N),xHigh=Math.max(...family.axes.N);
    const lo=values.length?Math.min(0,...values):-1,hi=values.length?Math.max(0,...values):1;
    const span=hi-lo||Math.max(Math.abs(hi),.01),low=lo-span*.1,high=hi+span*.1;
    const X=v=>90+(v-xLow)/(xHigh-xLow||1)*1200,Y=v=>340-(v-low)/(high-low)*240;
    const fmt=v=>metric.percent?(100*v).toFixed(2)+'%':v.toFixed(4);
    let out='<svg class="daily-parameter-chart" viewBox="0 0 1380 440" role="img" aria-label="'+escape(metric.label+' 参数曲线；四段独立评估')+'">';
    for(let i=0;i<5;i++){
      const v=low+(high-low)*i/4,y=Y(v);
      out+='<line x1="90" x2="1290" y1="'+y+'" y2="'+y+'" stroke="#e2e9f1"/><text x="78" y="'+(y+4)+'" font-size="12" fill="#63758a" text-anchor="end">'+fmt(v)+'</text>';
    }
    for (const n of family.axes.N) {
      out += '<text data-n="'+n+'" x="'+X(n)+'" y="365" text-anchor="middle" font-size="11" fill="#63758a">'+n+'</text>';
    }
    out+='<text x="690" y="402" text-anchor="middle" font-size="14" fill="#425d74">N（交易日）</text>';
    samples.forEach((sample,i)=>{
      const legendX=100+i*320;
      out+='<line x1="'+legendX+'" x2="'+(legendX+28)+'" y1="32" y2="32" stroke="'+sample.color+'" stroke-width="2"/><text x="'+(legendX+36)+'" y="37" font-size="12" fill="'+sample.color+'">'+escape(sample.label)+'</text>';
      const observed=points.map(p=>({p,v:value(p.samples[sample.key],metric.key)}));
      const q=observed.filter(o=>Number.isFinite(o.v)).map(o=>metric.absolute?Math.abs(o.v):o.v),best=q.length?Math.max(...q):null;
      let segment=[];
      const flush=()=>{if(segment.length>1)out+='<polyline points="'+segment.join(' ')+'" fill="none" stroke="'+sample.color+'" stroke-width="1.8"/>';segment=[];};
      observed.forEach(({p,v})=>{if(Number.isFinite(v))segment.push(X(p.parameters.N)+','+Y(v));else flush();});flush();
      observed.forEach(({p,v})=>{
        if(!Number.isFinite(v))return;
        const x=X(p.parameters.N),y=Y(v),quality=metric.absolute?Math.abs(v):v;
        const isBest=Number.isFinite(best)&&Math.abs(quality-best)<=1e-12+1e-10*Math.abs(best);
        const tip=family.name+' · N='+p.parameters.N+'\n'+sample.label+'\n'+metric.label+(metric.key==='rank_ic'?'（'+horizon+'日）':'')+'：'+fmt(v)+(isBest?'\n本样本最优参数':'');
        out+='<g class="observed-point" data-point="'+escape(p.point)+'" data-sample="'+sample.key+'" data-metric="'+metric.key+'" data-value="'+v+'" data-best="'+isBest+'" data-tip="'+escape(tip)+'"><circle cx="'+x+'" cy="'+y+'" r="7" fill="transparent"/><circle cx="'+x+'" cy="'+y+'" r="3.7" fill="'+sample.color+'"/>'+(isBest?'<circle cx="'+x+'" cy="'+y+'" r="8" fill="none" stroke="#e03131" stroke-width="2.2"/>':'')+'</g>';
      });
    });
    if(!values.length)out+='<text x="690" y="215" text-anchor="middle" fill="#8190a0" font-size="18">无有效观测值，原因见结果表</text>';
    return out+'</svg>';
  }
  function renderDaily() {
    const family=families.find(f=>f.id==='F000001');if(!family)return;
    metricDefs.forEach(metric=>{
      const target=document.querySelector('#'+family.id+'_'+metric.key+' .chart-scroll');
      if(target)target.innerHTML=dailySVG(family,metric);
    });
  }
  document.getElementById('ic-horizon')?.addEventListener('change',event=>setHorizon(event.target.value));
  const tooltip=document.getElementById('tooltip');
  document.addEventListener('pointermove',event=>{
    const target=event.target.closest?.('[data-tip]');
    if(!target){tooltip.style.display='none';return;}
    tooltip.textContent=target.dataset.tip;tooltip.style.display='block';
    const box=tooltip.getBoundingClientRect();
    tooltip.style.left=Math.max(8,Math.min(event.clientX+15,innerWidth-box.width-8))+'px';
    tooltip.style.top=Math.max(8,Math.min(event.clientY+15,innerHeight-box.height-8))+'px';
  });
  document.addEventListener('pointerleave',()=>{tooltip.style.display='none';});
  global.DailyCharts=Object.freeze({dailySVG,renderDaily});
})(window);
