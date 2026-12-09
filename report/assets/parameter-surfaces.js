(function (global) {
  'use strict';
  const families = global.ReportState.families;
  const samples = global.ReportState.samples;
  const metrics = [
    {key:'annual_excess',label:'ANER',axis:'ANER',percent:true},
    {key:'information_ratio',label:'IR',axis:'IR'},
    {key:'sortino_ratio',label:'Sortino Ratio',axis:'Sortino Ratio'},
    {key:'rank_ic',label:'Rank IC',axis:'Rank IC'}
  ];
  const camera = {eye:{x:1.55,y:1.55,z:1.12},up:{x:0,y:0,z:1},center:{x:0,y:0,z:0},projection:{type:'orthographic'}};
  const baseCamera = () => ({...clone(camera),center:{x:.10,y:-.10,z:0}});
  const baseAspect = () => ({x:1,y:1,z:1.25});
  const config = {responsive:false,displayModeBar:false,scrollZoom:true,displaylogo:false};
  const states = [];
  const clone = x => structuredClone(x);
  const sceneName = i => i ? 'scene' + (i+1) : 'scene';
  const format = (value,metric) => metric.percent ? (100*value).toFixed(2)+'%' : value.toFixed(4);
  function colorbarLabels(ticks,metric) {
    // Preserve tick values exactly enough to show thresholds and fractional steps.
    const values=ticks.map(value=>metric.percent?100*value:value);
    let digits=metric.percent?0:2,labels;
    do {
      labels=values.map(value=>Number(value.toFixed(digits)).toFixed(digits));
      if(new Set(labels).size===ticks.length && values.every((value,i)=>Math.abs(Number(labels[i])-value)<=Math.max(1e-12,Math.abs(value)*1e-9)))
        return labels.map(label=>label+(metric.percent?'%':''));
      digits++;
    } while(digits<=12);
    return values.map(value=>String(value)+(metric.percent?'%':''));
  }
  const axisLabel = key => key==='LagMonths'?'Lag':key;
  const axisTick = (value,format) => Math.abs(value)<1e-12?'':format(value);
  function parameterAxes(family) {
    const keys = Object.keys(family.axes);
    if (keys.length === 2) return {x:keys[0],y:keys[1],c:null};
    // Stable ties retain the original parameter order. Use actual observed values.
    const c = keys.reduce((best,key) => new Set(family.points.map(p=>p.parameters[key])).size < new Set(family.points.map(p=>p.parameters[best])).size ? key : best, keys[0]);
    const xy = keys.filter(key=>key!==c);
    return {x:xy[0],y:xy[1],c};
  }
  function metricRange(family,metric) {
    const values=family.points.flatMap(p=>samples.map(s=>global.ReportState.value(p.samples[s.key],metric.key)));
    const range = global.ReportColorScale.parameterColorRange(values,metric.key);
    return range ? {...range,colorscale:global.ReportColorScale.parameterScale(values,metric.key).colorscale} : {low:-1,high:1,ticks:[],colorscale:global.ReportColorScale.parameterPalette,empty:true};
  }
  function rangeFromValues(values,intervals=4) {
    return global.ReportColorScale.parameterRange(values,intervals) || {low:-1,high:1,ticks:[]};
  }
  function pchipSlopes(grid,values) {
    const n=grid.length,h=grid.slice(1).map((v,i)=>v-grid[i]),d=h.map((v,i)=>(values[i+1]-values[i])/v),slopes=Array(n).fill(0);
    if(n===2)slopes.fill(d[0]);
    else if(n>2){
      for(let i=1;i<n-1;i++)if(d[i-1]*d[i]>0){const w1=2*h[i]+h[i-1],w2=h[i]+2*h[i-1];slopes[i]=(w1+w2)/(w1/d[i-1]+w2/d[i]);}
      const edge=(h0,h1,d0,d1)=>{let v=((2*h0+h1)*d0-h0*d1)/(h0+h1);if(v*d0<=0)return 0;if(d0*d1<0&&Math.abs(v)>3*Math.abs(d0))return 3*d0;return v;};
      slopes[0]=edge(h[0],h[1],d[0],d[1]);slopes[n-1]=edge(h[n-2],h[n-3],d[n-2],d[n-3]);
    }
    return slopes;
  }
  function hermiteBasis(t) {
    const t2=t*t,t3=t2*t;
    return {v:[2*t3-3*t2+1,-2*t3+3*t2],d:[t3-2*t2+t,t3-t2]};
  }
  function quinticHermiteBasis(t) {
    const t2=t*t,t3=t2*t,t4=t3*t,t5=t4*t;
    return {v:[1-10*t3+15*t4-6*t5,10*t3-15*t4+6*t5],d:[t-6*t3+8*t4-3*t5,-4*t3+7*t4-3*t5]};
  }
  function pchip(grid,values,x) {
    if(grid.length===1)return values[0];
    const slopes=pchipSlopes(grid,values);let i=0;while(i<grid.length-2&&x>grid[i+1])i++;
    const h=grid[i+1]-grid[i],b=hermiteBasis((x-grid[i])/h);
    return b.v[0]*values[i]+b.v[1]*values[i+1]+h*(b.d[0]*slopes[i]+b.d[1]*slopes[i+1]);
  }
  function boundedSurfaceModel(xgrid,ygrid,nodes) {
    const nx=xgrid.length,ny=ygrid.length;
    const dx=nodes.map(row=>pchipSlopes(xgrid,row));
    const dy=Array.from({length:ny},()=>Array(nx).fill(0));
    for(let i=0;i<nx;i++){const slopes=pchipSlopes(ygrid,nodes.map(row=>row[i]));for(let j=0;j<ny;j++)dy[j][i]=slopes[j];}
    // Biquintic patches share measured values and limited first derivatives.
    // Shared second and mixed derivatives are zero, giving C2 joins and a
    // softer shoulder at measured extrema. All 36 Bezier control values stay
    // inside the local corner range: no clipping or new out-of-range peaks.
    for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
      const value=nodes[j][i];let scale=1;
      for(const a of [i-1,i])for(const b of [j-1,j]){
        if(a<0||b<0||a>=nx-1||b>=ny-1)continue;
        const corners=[nodes[b][a],nodes[b][a+1],nodes[b+1][a],nodes[b+1][a+1]],lo=Math.min(...corners),hi=Math.max(...corners);
        const sx=(i===a?1:-1)*(xgrid[a+1]-xgrid[a])*2/5,sy=(j===b?1:-1)*(ygrid[b+1]-ygrid[b])*2/5;
        const u=sx*dx[j][i],v=sy*dy[j][i];
        for(const delta of [u,v,u+v])if(delta>0)scale=Math.min(scale,(hi-value)/delta);else if(delta<0)scale=Math.min(scale,(lo-value)/delta);
      }
      scale=Math.max(0,Math.min(1,scale));dx[j][i]*=scale;dy[j][i]*=scale;
    }
    function evaluate(x,y) {
      let i=0,j=0;while(i<nx-2&&x>xgrid[i+1])i++;while(j<ny-2&&y>ygrid[j+1])j++;
      const hx=xgrid[i+1]-xgrid[i],hy=ygrid[j+1]-ygrid[j],bx=quinticHermiteBasis((x-xgrid[i])/hx),by=quinticHermiteBasis((y-ygrid[j])/hy);
      let value=0;
      for(let b=0;b<2;b++)for(let a=0;a<2;a++)value+=bx.v[a]*by.v[b]*nodes[j+b][i+a]+hx*bx.d[a]*by.v[b]*dx[j+b][i+a]+hy*bx.v[a]*by.d[b]*dy[j+b][i+a];
      return value;
    }
    return {evaluate};
  }
  const dense = grid => grid.flatMap((v,i)=>i===grid.length-1?[v]:Array.from({length:64},(_,j)=>v+(grid[i+1]-v)*j/64));
  function surfaceGrid(family,axes,points,sample,metric) {
    const xgrid=family.axes[axes.x],ygrid=family.axes[axes.y];
    const nodes=ygrid.map(yv=>xgrid.map(xv=>{
      const p=points.find(p=>p.parameters[axes.x]===xv&&p.parameters[axes.y]===yv);
      const value=global.ReportState.value(p?.samples[sample],metric.key);
      return Number.isFinite(value) ? value : null;
    }));
    if(nodes.some(row=>row.some(v=>v===null)))return {x:xgrid,y:ygrid,z:nodes};
    const model=boundedSurfaceModel(xgrid,ygrid,nodes),x=dense(xgrid),y=dense(ygrid);
    return {x,y,z:y.map(yv=>x.map(xv=>model.evaluate(xv,yv)))};
  }
  function panels(state) {
    return state.axes.c ? state.family.axes[state.axes.c].map(value=>({sample:state.sample,c:value,title:state.axes.c+' = '+value})) : samples.map(s=>({sample:s.key,c:null,title:s.label}));
  }
  function surfaceContours(grid) {
    const mesh=values=>({show:true,start:values[0],end:values.at(-1),size:(values.at(-1)-values[0])/28,
      usecolormap:false,color:'#86a2ac',width:1,highlight:false,project:{x:false,y:false,z:false}});
    return {x:mesh(grid.x),y:mesh(grid.y),z:{show:false,highlight:false}};
  }
  function traceData(state) {
    const {family,axes,metric,range}=state;
    let showScale = true;
    return panels(state).flatMap((panel,i)=>{
      const scene=sceneName(i),points=family.points.filter(p=>!axes.c||p.parameters[axes.c]===panel.c);
      const observed=points.filter(p=>Number.isFinite(global.ReportState.value(p.samples[panel.sample],metric.key)));
      if(!observed.length)return [];
      const firstVisible=showScale; showScale=false;
      const grid=surfaceGrid(family,axes,points,panel.sample,metric);
      const context=samples.find(s=>s.key===panel.sample).label+(axes.c?' · '+axes.c+'='+panel.c:'');
      const title=metric.label+(metric.percent?'（%）':'');
      return [
        {type:'surface',scene,...grid,connectgaps:false,colorscale:range.colorscale,cmin:range.low,cmax:range.high,cauto:false,showscale:firstVisible,showlegend:false,
          colorbar:{orientation:'h',title:{text:title,side:'top',font:{size:14}},x:.5,xanchor:'center',y:-.035,yanchor:'top',len:.64,thickness:12,outlinewidth:0,tickmode:'array',tickvals:range.ticks,ticktext:colorbarLabels(range.ticks,metric),tickfont:{size:13}},
          lighting:{ambient:.85,diffuse:.42,roughness:.94,specular:.035},lightposition:{x:1000,y:1500,z:2500},contours:surfaceContours(grid),hoverinfo:'skip'},
        {type:'scatter3d',scene,mode:'markers',x:observed.map(p=>p.parameters[axes.x]),y:observed.map(p=>p.parameters[axes.y]),z:observed.map(p=>global.ReportState.value(p.samples[panel.sample],metric.key)),
          marker:{size:1.5,symbol:'circle',color:'#d62728',line:{width:0},opacity:1},
          hovertext:observed.map(p=>`${context}<br>${axisLabel(axes.x)}=${p.parameters[axes.x]} · ${axisLabel(axes.y)}=${p.parameters[axes.y]}<br>${metric.label}=${format(global.ReportState.value(p.samples[panel.sample],metric.key),metric)}`),hovertemplate:'%{hovertext}<extra></extra>',showlegend:false}
      ];
    });
  }
  function plotLayout(state) {
    const width=state.div.clientWidth||1200,items=panels(state),cols=items.length===4?(width>=1120?4:width>=570?2:1):(width>=880?3:width>=570?2:1),rows=Math.ceil(items.length/cols);
    const macd=Boolean(state.axes.c);
    // The three Signal slices share this sample's range; color limits stay global.
    const axisValues=state.family.points.flatMap(p=>macd?[global.ReportState.value(p.samples[state.sample],state.metric.key)]:samples.map(s=>global.ReportState.value(p.samples[s.key],state.metric.key)));
    const axisRange=rangeFromValues(axisValues,macd?5:4);
    // A taller viewport enlarges the orthographic drawing without clipping tick labels.
    const panelHeight=(width/cols<360?1.20:1.24)*Math.max(280,Math.min(390,width/cols*.90));
    const height=Math.round(rows*(panelHeight+26)+80);
    const fontSize=width/cols>=360?14:13;
    const layout={width,height,margin:{l:8,r:8,t:30,b:58},paper_bgcolor:'#fff',font:{family:'-apple-system, PingFang SC, Microsoft YaHei, sans-serif',color:'#425d74',size:14},showlegend:false,annotations:[],uirevision:state.family.id+state.metric.key,
      // With no traces Plotly creates Cartesian axes; no measured scale exists.
      xaxis:{visible:false},yaxis:{visible:false}};
    const common={tickfont:{size:fontSize},showgrid:true,gridcolor:'#aeb8c3',gridwidth:1.3,backgroundcolor:'#f5f6f7',showbackground:true,showspikes:false,showline:true,linecolor:'#7d8a97',linewidth:1.2,zeroline:false,ticks:''};
    items.forEach((panel,i)=>{
      const col=i%cols,row=Math.floor(i/cols),x0=col/cols+.008,x1=(col+1)/cols-.008,y0=1-(row+1)/rows+.025,y1=1-row/rows-.04;
      const axis=(key)=>{const values=state.family.axes[key],pad=(values.at(-1)-values[0])*.045;return {...common,title:{text:axisLabel(key),font:{size:fontSize+1}},range:[values[0]-pad,values.at(-1)+pad],tickmode:'array',tickvals:values,ticktext:values.map(v=>axisTick(v,n=>n.toFixed(0)))};};
      const zpad=(axisRange.high-axisRange.low)*(macd?.08:.12);
      layout[sceneName(i)]={domain:{x:[x0,x1],y:[y0,y1]},camera:clone(state.cameras?.[sceneName(i)]||baseCamera(state)),aspectmode:'manual',aspectratio:clone(state.aspects?.[sceneName(i)]||baseAspect(state)),
        xaxis:axis(state.axes.x),yaxis:axis(state.axes.y),zaxis:{...common,title:{text:state.metric.axis,font:{size:fontSize+1}},range:[axisRange.low-zpad,axisRange.high+zpad],tickmode:'array',tickvals:axisRange.ticks,ticktext:axisRange.ticks.map(v=>axisTick(v,n=>state.metric.percent?(n*100).toFixed(macd?1:0)+'%':n.toFixed(state.metric.key==='rank_ic'?3:2)))}};
      layout.annotations.push({text:panel.title,xref:'paper',yref:'paper',x:(x0+x1)/2,y:y1+.025,xanchor:'center',yanchor:'bottom',showarrow:false,font:{size:15,color:'#254b72'}});
      const hasData=state.family.points.some(p=>(!state.axes.c||p.parameters[state.axes.c]===panel.c)&&Number.isFinite(global.ReportState.value(p.samples[panel.sample],state.metric.key)));
      if(!hasData)layout.annotations.push({text:'无有效观测值',xref:'paper',yref:'paper',x:(x0+x1)/2,y:(y0+y1)/2,showarrow:false,font:{size:15,color:'#8190a0'}});
    });
    state.width=width;state.div.style.height=height+'px';
    return layout;
  }
  function snapshotPath(state) {return 'assets/print-surfaces/'+state.family.id+'-'+state.metric.key+(state.metric.key==='rank_ic'?'-h'+global.ReportState.horizon:'')+'-'+(state.axes.c?state.sample:'all')+'.png';}
  function saveCameras(state) {
    if(!state.rendered)return;
    state.cameras={};state.aspects={};
    panels(state).forEach((_,i)=>{const key=sceneName(i),scene=state.div._fullLayout[key];if(scene){state.cameras[key]=clone(scene.camera);state.aspects[key]=clone(scene.aspectratio);}});
  }
  function orientTitles(state) {
    panels(state).forEach((_,i)=>{
      const scene=state.div._fullLayout?.[sceneName(i)]?._scene,axes=scene?.glplot?.axes;
      if(!axes?.labelAngle)return;
      const angles=[axes.labelAngle[0],axes.labelAngle[1],Math.PI];
      scene.axesOptions.labelAngle=angles;axes.labelAngle=angles.slice();
      scene.axesOptions.labelPad=[48,48,30];axes.labelPad=[48,48,30];
      scene.glplot.update();
    });
  }
  function updateStaticNote(state) {
    if (state.figure.dataset.static !== 'true') return;
    state.note.hidden = false;
    if (!state.print.complete) state.note.textContent = '三维交互暂不可用，正在加载静态图。';
    else state.note.textContent = state.print.naturalWidth
      ? '三维交互暂不可用，显示相同数据的静态图。'
      : '三维交互暂不可用，静态图未能加载。可在下方结果表查看实测值。';
  }
  function release(state) {
    if(!state.rendered)return;
    saveCameras(state);
    const contexts=Array.from(state.div.querySelectorAll('.gl-container canvas'),c=>c.getContext('webgl')||c.getContext('webgl2')).filter(Boolean);
    Plotly.purge(state.div);
    contexts.forEach(gl=>gl.getExtension('WEBGL_lose_context')?.loseContext());
    state.rendered=false;state.div.dataset.ready='idle';
  }
  let refreshing=false,queued=false;
  async function refresh() {
    queued=true;if(refreshing)return;
    refreshing=true;
    try {
      while(queued){
        queued=false;
        states.filter(s=>!s.visible).forEach(release);
        for(const state of states){
          if(queued)break;
          if(!state.visible||(state.rendered&&!state.dirty))continue;
          state.div.dataset.ready='loading';state.dirty=false;
          try {
            const data=traceData(state),layout=plotLayout(state);
            if(state.rendered)await Plotly.react(state.div,data,layout,config);
            else {await Plotly.newPlot(state.div,data,layout,config);state.div.on('plotly_afterplot',()=>orientTitles(state));}
            for (const trace of data) {
              if (trace.type !== 'surface') continue;
              const plot = state.div._fullLayout?.[trace.scene]?._scene?.glplot;
              if (!plot || plot.gl?.isContextLost?.()) throw new Error('浏览器未能绘制 WebGL 曲面。');
            }
            orientTitles(state);
            state.rendered=true;state.div.dataset.ready='true';delete state.div.dataset.error;
            delete state.figure.dataset.static;state.note.textContent='';state.note.hidden=true;
            if(!state.visible)release(state);
          } catch(error) {
            state.div.dataset.ready='error';state.div.dataset.error=error.message;
            state.figure.dataset.static='true';
            updateStaticNote(state);
            state.rendered=false;
            if (state.div._fullLayout) Plotly.purge(state.div);
            console.error('三维图加载失败',error);
          }
        }
      }
    } finally {refreshing=false;}
  }
  function selectSample(state,sample) {
    saveCameras(state);state.sample=sample;state.dirty=true;
    state.figure.querySelectorAll('[data-sample]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.sample===sample)));
    state.context.textContent=contextText(state);
    state.print.src=snapshotPath(state);state.print.alt=state.context.textContent;
    state.div.setAttribute('aria-label',state.family.name+' '+state.metric.label+' '+state.context.textContent);
    void refresh();
  }
  function contextText(state) {
    const axes=state.axes,parameterLabel=key=>axisLabel(key)+(['N','LagMonths'].includes(key)?'（月）':'');
    const prefix=axes.c?[samples.find(s=>s.key===state.sample).label]:[];
    if(state.metric.key==='rank_ic')prefix.push('IC期限 '+global.ReportState.horizon+' 日');
    return [...prefix,'X：'+parameterLabel(axes.x),'Y：'+parameterLabel(axes.y),'Z：'+state.metric.label+(state.metric.percent?'（%）':'')].join(' · ');
  }
  function element(tag,className,text) {const e=document.createElement(tag);if(className)e.className=className;if(text!==undefined)e.textContent=text;return e;}
  families.filter(f=>Object.keys(f.axes).length>=2).forEach(family=>{
    const axes=parameterAxes(family);
    metrics.forEach(metric=>{
      const figure=document.getElementById(family.id+'_'+metric.key);if(!figure)return;
      figure.classList.add('parameter-figure');figure.replaceChildren();delete figure.dataset.static;
      const heading=element('div','parameter-heading'),title=element('h4','',metric.label),actions=element('div','parameter-actions');
      const div=element('div','parameter-viewport');div.id=(axes.c?'surface-':'monthly-surface-')+metric.key;div.dataset.ready='idle';div.setAttribute('role','img');
      const context=element('p','parameter-context'),note=element('p','surface-note');note.hidden=true;
      const print=element('img','parameter-print');print.loading='eager';
      const state={family,axes,metric,figure,div,context,note,print,sample:'sample1',range:metricRange(family,metric),visible:false,rendered:false,dirty:true,cameras:null,aspects:null};
      print.addEventListener('error',()=>{print.style.display='none';updateStaticNote(state);});
      print.addEventListener('load',()=>{print.style.display='';updateStaticNote(state);});
      if(axes.c){
        const buttons=element('div','parameter-samples');buttons.setAttribute('role','group');buttons.setAttribute('aria-label','选择样本期');
        samples.forEach((s,i)=>{const b=element('button','', s.short);b.type='button';b.dataset.sample=s.key;b.title=s.label;b.setAttribute('aria-pressed',String(i===0));b.addEventListener('click',()=>selectSample(state,s.key));buttons.append(b);});actions.append(buttons);
      }
      const reset=element('button','parameter-reset','重置视角');reset.type='button';reset.addEventListener('click',()=>{
        state.cameras=null;state.aspects=null;
        if(state.rendered)void Plotly.relayout(div,Object.fromEntries(panels(state).flatMap((_,i)=>[[sceneName(i)+'.camera',baseCamera(state)],[sceneName(i)+'.aspectratio',baseAspect(state)]])));
        else {state.dirty=true;void refresh();}
      });actions.append(reset);heading.append(title,actions);
      context.textContent=contextText(state);print.src=snapshotPath(state);print.alt=context.textContent;div.setAttribute('aria-label',family.name+' '+metric.label+' '+context.textContent);
      figure.append(heading,context,div,print,note);states.push(state);plotLayout(state);
    });
  });
  const observer=new IntersectionObserver(entries=>{entries.forEach(entry=>{const s=states.find(s=>s.div===entry.target);if(s)s.visible=entry.isIntersecting;});void refresh();},{rootMargin:'0px',threshold:0});
  states.forEach(s=>observer.observe(s.div));
  let scrollFrame=0;
  global.addEventListener('scroll',()=>{if(!scrollFrame)scrollFrame=requestAnimationFrame(()=>{scrollFrame=0;void refresh();});},{passive:true});
  const resize=new ResizeObserver(entries=>{entries.forEach(entry=>{const s=states.find(s=>s.div===entry.target);if(s&&Math.abs(s.width-entry.contentRect.width)>2){saveCameras(s);plotLayout(s);s.dirty=true;}});void refresh();});
  states.forEach(s=>resize.observe(s.div));
  global.addEventListener('report:horizon',()=>{
    states.filter(s=>s.metric.key==='rank_ic').forEach(state=>{
      state.range=metricRange(state.family,state.metric);state.dirty=true;
      state.context.textContent=contextText(state);state.print.src=snapshotPath(state);
    });void refresh();
  });
  global.ParameterSurfaces=Object.freeze({states,parameterAxes,metricRange,pchip,boundedSurfaceModel,surfaceGrid,selectSample,traceData,plotLayout,refresh,snapshotPath});
})(window);
