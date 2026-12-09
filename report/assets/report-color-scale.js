(function (global) {
  'use strict';
  // One signed scale for parameter surfaces and their result tables.
  const parameterPalette = ['#426dbc','#9cafd9','#f7f7f7','#d59094','#ad3742'].map((color,i)=>Object.freeze([i/4,color]));
  Object.freeze(parameterPalette);
  const neutralThreshold = metric => metric === 'rank_ic' ? .02 : metric === 'icir' ? .3 : 0;
  function parameterRange(rawValues, intervals=4) {
    const values=rawValues.filter(Number.isFinite);
    if(!values.length)return null;
    const minimum=Math.min(...values), maximum=Math.max(...values);
    const span=maximum-minimum || Math.max(Math.abs(minimum)*.1,.001);
    const rough=span/intervals,base=10**Math.floor(Math.log10(rough));
    const step=[1,2,2.5,5,10].map(n=>n*base).find(n=>n>=rough);
    const low=Number((Math.floor(minimum/step)*step).toPrecision(12));
    const high=Number((Math.ceil(maximum/step)*step).toPrecision(12));
    const ticks=[];
    for(let v=low;v<=high+step*1e-6;v+=step)ticks.push(Number(v.toPrecision(12)));
    return {minimum,maximum,low,high:high===low?high+step:high,ticks};
  }
  function parameterColorRange(rawValues, metric = '') {
    const values=rawValues.filter(Number.isFinite);
    if(!values.length)return null;
    const threshold=neutralThreshold(metric);
    // Keep both colored tails visible even if every observation is neutral.
    const bound=Math.max(...values.map(Math.abs),threshold*2)||.001;
    const range=parameterRange([-bound,bound]);
    const rawTicks=threshold ? [range.low,-threshold,0,threshold,range.high] : [...range.ticks,0];
    const ticks=[...new Set(rawTicks.map(v=>Math.abs(v)<range.high*1e-12?0:v))].sort((a,b)=>a-b);
    return {...range,ticks,minimum:Math.min(...values),maximum:Math.max(...values)};
  }
  // Signed values use one symmetric, linear scale shared by charts and tables.
  // IC metrics have a neutral band; both tails start continuously at its edges.
  function parameterScale(values, metric = '') {
    const range=parameterColorRange(values,metric);
    if(!range)return null;
    const threshold=neutralThreshold(metric),bound=range.high;
    const position=value=>(value-range.low)/(range.high-range.low);
    const colorscale=threshold ? [
      [0,parameterPalette[0][1]],
      [position(-(bound+threshold)/2),parameterPalette[1][1]],
      [position(-threshold),parameterPalette[2][1]],
      [.5,parameterPalette[2][1]],
      [position(threshold),parameterPalette[2][1]],
      [position((bound+threshold)/2),parameterPalette[3][1]],
      [1,parameterPalette[4][1]]
    ] : parameterPalette;
    return {cmin:range.low,cmax:range.high,colorscale};
  }
  function create(palettes) {
    const valueFor = (metric, value) => value;
    function build(metric, rawValues) {
      return parameterScale(rawValues,metric);
    }
    function colorAt(value, scale) {
      if (!Number.isFinite(value) || !scale) return null;
      const {colorscale, cmin, cmax} = scale;
      const t = Math.max(0, Math.min(1, (value - cmin) / (cmax - cmin || 1)));
      let i = 0;
      while (i < colorscale.length - 2 && t > colorscale[i + 1][0]) i++;
      const [left, a] = colorscale[i], [right, b] = colorscale[i + 1];
      const weight = (t - left) / (right - left || 1);
      const rgb = hex => [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16));
      const low = rgb(a), high = rgb(b);
      return `rgb(${low.map((v, j) => Math.round(v + (high[j] - v) * weight)).join(',')})`;
    }
    function buildForMACD(metric, points) {
      const samples = ['sample1', 'sample2', 'sample3', 'oos'];
      const values = points.flatMap(point => samples.map(sample =>
        global.ReportState ? global.ReportState.value(point.samples[sample],metric) : point.samples[sample]?.[metric]));
      return build(metric, values);
    }
    return { build, buildForMACD, valueFor, colorAt };
  }
  function textColor(background) {
    const rgb = background.match(/\d+/g).map(Number);
    const luminance = rgb.map(v => { const c = v / 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; });
    const l = luminance[0] * .2126 + luminance[1] * .7152 + luminance[2] * .0722;
    return (l + .05) / .05 >= 1.05 / (l + .05) ? '#000000' : '#ffffff';
  }
  global.ReportColorScale = Object.freeze({ create, textColor, parameterPalette, parameterRange, parameterColorRange, parameterScale });
})(typeof window === 'undefined' ? globalThis : window);
