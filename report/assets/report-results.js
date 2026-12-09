(function (global) {
  'use strict';

  const SAMPLES = global.ReportState.samples;
  const sampleOrders = new Map();
  const METRICS = [
    { key: 'annual_excess', label: 'ANER', percent: true },
    { key: 'information_ratio', label: 'IR' },
    { key: 'sortino_ratio', label: 'Sortino Ratio' },
    { key: 'rank_ic', label: 'Rank IC', absolute: true },
    { key: 'icir', label: 'ICIR', absolute: true },
    { key: 'max_drawdown', label: 'Excess MDD', percent: true }
  ];
  const DIRECTIONS = { asc: '数值升序 ↑', desc: '数值降序 ↓' };
  const finite = value => typeof value === 'number' && Number.isFinite(value);

  function metricQuality(metric, value) {
    if (!finite(value)) return null;
    if (metric.absolute) return Math.abs(value);
    return metric.lower ? -value : value;
  }

  function buildFields(family, sampleKey) {
    const parameters = Object.keys(family.axes || family.points[0]?.parameters || {});
    const shortNames = { LagMonths: 'Lag', Signal: 'Sig.' };
    const fields = parameters.map(key => ({ key: 'param:' + key, parameter: key, label: key, short: shortNames[key] || key }));
    SAMPLES.filter(sample => !sampleKey || sample.key === sampleKey).forEach(sample => METRICS.forEach(metric => fields.push({
      key: sample.key + ':' + metric.key, sample: sample.key, metric,
      label: metric.label, short: metric.label
    })));
    return fields;
  }

  function valueFor(point, field) {
    return field.parameter ? point.parameters?.[field.parameter] : global.ReportState.value(point.samples?.[field.sample], field.metric.key);
  }

  // Nulls always follow valid numbers, regardless of direction. Original order resolves ties.
  function sortPoints(points, criteria, fields) {
    const byKey = new Map(fields.map(field => [field.key, field]));
    return points.map((point, index) => ({ point, index })).sort((a, b) => {
      for (const criterion of criteria) {
        const field = byKey.get(criterion.key);
        if (!field || !Object.hasOwn(DIRECTIONS, criterion.direction)) continue;
        const av = valueFor(a.point, field), bv = valueFor(b.point, field);
        const aValid = finite(av), bValid = finite(bv);
        if (!aValid || !bValid) {
          if (aValid !== bValid) return aValid ? -1 : 1;
          continue;
        }
        const sign = criterion.direction === 'desc' ? -1 : 1;
        if (av !== bv) return (av < bv ? -1 : 1) * sign;
      }
      return a.index - b.index;
    }).map(row => row.point);
  }

  // Match each factor/metric's surface palette and pooled range across samples.
  function computeRanges(points) {
    const ranges = {};
    METRICS.forEach(metric => {
      const values = points.flatMap(point => SAMPLES.map(sample => global.ReportState.value(point.samples?.[sample.key], metric.key)));
      ranges[metric.key] = global.ReportColorScale.parameterScale(values, metric.key);
    });
    return ranges;
  }

  function heatColor(metric, value, range) {
    if (!finite(value) || !range) return null;
    return global.ReportColorScale.create({}).colorAt(value, range);
  }

  function formatValue(value, metric) {
    if (!finite(value)) return ['rank_ic','icir'].includes(metric.key) ? '不可计算' : '估值缺口';
    return metric.percent ? (value * 100).toFixed(2) + '%' : value.toFixed(4);
  }

  function headerLines(field) {
    return ['annual_excess', 'sortino_ratio', 'max_drawdown', 'absolute_drawdown'].includes(field.metric?.key)
      ? field.short.split(/\s+/) : [field.short];
  }

  // Measure the exact displayed strings. Headers and sort indicators may set the
  // minimum width, while every cell keeps one Arial space on either side.
  function measureColumns(family, fields, measure) {
    const regular = '400 12px Arial', bold = '700 12px Arial';
    const space = measure(' ', regular);
    const indicator = Math.max(...['↑', '↓'].map(arrow => measure(arrow + ' ' + fields.length, '700 11px Arial')));
    const widths = fields.map((field, index) => {
      const header = Math.max(...field.short.split(/\s+/).map(word => measure(word, bold)));
      const data = Math.max(...family.points.map(point => {
        const value = valueFor(point, field);
        const text = field.parameter ? (finite(value) ? String(value) : '—') : formatValue(value, field.metric);
        return Math.max(measure(text, bold), measure(text, regular));
      }));
      const content = Math.max(header, data, indicator);
      // Round upward only to the browser's subpixel precision, never truncate.
      return Math.ceil((content + 2 * space + (index < fields.length - 1 ? 1 : 0)) * 64) / 64;
    });
    return { widths, space, total: widths.reduce((sum, width) => sum + width, 0) };
  }

  let textMeasureContext;
  function measureText(text, font) {
    if (!textMeasureContext) textMeasureContext = document.createElement('canvas').getContext('2d');
    textMeasureContext.font = font;
    return textMeasureContext.measureText(text).width;
  }

  function missingReason(record, metric) {
    return global.ReportState.reason(record, metric.key) ||
      (metric.key === 'sortino_ratio' ? '当前数据未提供可核验的 Sortino Ratio；需要对应收益序列及下行风险口径。' : '该项指标暂无有效数值。');
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(text, label, handler, className) {
    const node = element('button', className, text);
    node.type = 'button';
    if (label) node.setAttribute('aria-label', label);
    node.addEventListener('click', handler);
    return node;
  }

  function createSampleTable(family, sample, ranges) {
    const fields = buildFields(family, sample.key), paramFields = fields.filter(field => field.parameter);
    const sizing = measureColumns(family, fields, measureText);
    const byKey = new Map(fields.map(field => [field.key, field]));
    const defaultCriteria = () => paramFields.map(field => ({ key: field.key, direction: 'asc' }));
    let criteria = global.ReportState.sortState.get(family.id + ':' + sample.key) || defaultCriteria();
    const root = element('section', 'results-sample-card');
    root.dataset.family = family.id;
    root.dataset.sample = sample.key;
    const heading = element('div', 'results-sample-heading is-movable');
    const title = element('h4', 'results-sample-title');
    title.id = 'results-' + family.id + '-' + sample.key + '-title';
    const handle = element('button', 'results-move-handle', sample.label);
    handle.type = 'button';
    handle.draggable = false;
    handle.title = '拖到同一因子的另一张表上交换位置，也可依次点击两个样本标题';
    handle.setAttribute('aria-label', sample.label + '，交换位置');
    handle.setAttribute('aria-pressed', 'false');
    title.append(handle);
    heading.append(title);
    root.append(heading);

    const controls = element('details', 'results-sort-panel');
    controls.dataset.family = family.id;
    controls.dataset.sample = sample.key;
    const controlsSummary = element('summary', 'results-sort-summary', '高级排序');
    controls.append(controlsSummary);
    const controlsHeading = element('div', 'results-sort-panel-heading');
    controlsHeading.append(element('strong', '', '排序优先级'));
    const actions = element('div', 'results-sort-actions');
    const add = button('＋ 添加条件', null, () => {
      const next = fields.find(field => !criteria.some(criterion => criterion.key === field.key));
      if (!next) return;
      criteria.push({ key: next.key, direction: next.metric ? 'desc' : 'asc' });
      refresh(true, { index: criteria.length - 1, control: 'field' });
    });
    const reset = button('恢复默认', null, () => { criteria = defaultCriteria(); refresh(true); });
    actions.append(add, reset);
    controlsHeading.append(actions);
    const priorityList = element('ol', 'results-priority-list');
    controls.append(controlsHeading, priorityList);
    root.append(controls);

    const status = element('p', 'results-sr-only');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    status.setAttribute('aria-atomic', 'true');
    root.append(status);

    const scroll = element('div', 'table-wrap results-table-scroll');
    scroll.tabIndex = 0;
    scroll.setAttribute('role', 'region');
    scroll.setAttribute('aria-labelledby', title.id);
    scroll.setAttribute('aria-label', family.name + ' · ' + sample.label + '全部参数结果');
    const table = element('table', 'all-parameter-table results-table');
    table.dataset.family = family.id;
    table.dataset.sample = sample.key;
    table.style.width = '100%';
    table.style.minWidth = sizing.total + 'px';
    table.style.setProperty('--results-cell-space', sizing.space + 'px');
    table.dataset.minimumWidths = JSON.stringify(sizing.widths);
    table.dataset.parameterCount = String(paramFields.length);
    const caption = element('caption', 'results-sr-only', family.name + ' · ' + sample.label + '全部参数结果。各列可独立排序；Sortino Ratio 列紧随 IR。');
    table.append(caption);
    const colgroup = element('colgroup');
    fields.forEach((field, index) => {
      const col = element('col');
      if (field.parameter) col.className = 'results-parameter-col';
      col.style.width = sizing.widths[index] + 'px';
      colgroup.append(col);
    });
    table.append(colgroup);
    const thead = element('thead'), labels = element('tr');
    const headerMap = new Map();

    function makeHeader(field) {
      const th = element('th', field.parameter ? 'results-parameter' : 'results-metric-header');
      th.scope = 'col';
      th.dataset.sortKey = field.key;
      th.id = 'results-' + family.id + '-' + sample.key + '-' + field.key.replace(':', '-');
      th.setAttribute('aria-sort', 'none');
      const control = button('', null, event => {
        const previous = criteria.find(criterion => criterion.key === field.key);
        const direction = previous?.direction === 'asc' ? 'desc' : 'asc';
        if (event.shiftKey) {
          if (previous) previous.direction = direction;
          else criteria.push({ key: field.key, direction });
        } else criteria = [{ key: field.key, direction }];
        refresh(true);
      }, 'results-column-button');
      const text = element('span', 'results-header-label');
      const lines = headerLines(field);
      if (lines.length > 1) lines.forEach(line => text.append(element('span', 'results-header-word', line)));
      else text.textContent = field.short;
      const indicator = element('span', 'results-sort-indicator', '↕');
      indicator.setAttribute('aria-hidden', 'true');
      control.append(text, indicator);
      th.append(control);
      headerMap.set(field.key, { th, control, indicator });
      return th;
    }

    fields.forEach(field => labels.append(makeHeader(field)));
    thead.append(labels);
    const tbody = element('tbody');
    table.append(thead, tbody);
    scroll.append(table);
    root.append(scroll);

    const rows = new Map();
    const bestValues = new Map();
    fields.filter(field => field.metric).forEach(field => {
      const values = family.points.map(point => metricQuality(field.metric, valueFor(point, field))).filter(finite);
      bestValues.set(field.key, values.length ? Math.max(...values) : null);
    });
    family.points.forEach(point => {
      const tr = element('tr');
      tr.dataset.point = point.point;
      fields.forEach((field, index) => {
        const value = valueFor(point, field);
        const cell = element(field.parameter ? 'th' : 'td', field.parameter ? 'results-parameter' : 'results-metric-cell');
        if (field.parameter) {
          cell.scope = 'row';
          cell.dataset.parameter = field.parameter;
          cell.textContent = finite(value) ? String(value) : '—';
        } else {
          const metric = field.metric, record = point.samples?.[field.sample];
          cell.dataset.sample = field.sample;
          cell.dataset.metric = metric.key;
          cell.setAttribute('headers', headerMap.get(field.key).th.id);
          cell.textContent = formatValue(value, metric);
          if (finite(value)) {
            cell.dataset.value = String(value);
            cell.style.backgroundColor = heatColor(metric, value, ranges[metric.key]);
            cell.style.color = global.ReportColorScale.textColor(cell.style.backgroundColor);
            const quality = metricQuality(metric, value), bestValue = bestValues.get(field.key);
            const best = Number.isFinite(bestValue) && Math.abs(quality - bestValue) <= 1e-12 + 1e-10 * Math.abs(bestValue);
            cell.dataset.best = String(best);
            cell.title = field.label + '：' + formatValue(value, metric) + (best ? '；同样本最优' : '');
            if (best) {
              cell.classList.add('results-best');
              const marker = element('span', 'results-best-marker', '◆');
              marker.setAttribute('aria-label', '同样本最优');
              cell.append(marker);
            }
          } else {
            cell.classList.add('results-missing');
            const reason = missingReason(record, metric);
            if (record?.account_status !== 'incomplete_segment') cell.textContent = '不可计算';
            cell.title = reason;
            cell.setAttribute('aria-label', '缺失：' + reason);
            cell.dataset.best = 'false';
          }
        }
        tr.append(cell);
      });
      rows.set(point, tr);
    });

    function renderPriorities(focus) {
      priorityList.replaceChildren();
      criteria.forEach((criterion, index) => {
        const row = element('li', 'results-priority-row');
        const number = element('span', 'results-priority-number', String(index + 1));
        number.setAttribute('aria-hidden', 'true');
        const fieldSelect = element('select', 'results-priority-field');
        fieldSelect.setAttribute('aria-label', '第 ' + (index + 1) + ' 优先级排序字段');
        fields.forEach(field => {
          const option = element('option', '', field.label);
          option.value = field.key;
          option.disabled = field.key !== criterion.key && criteria.some(item => item.key === field.key);
          fieldSelect.append(option);
        });
        fieldSelect.value = criterion.key;
        fieldSelect.dataset.control = 'field';
        fieldSelect.addEventListener('change', () => {
          criterion.key = fieldSelect.value;
          refresh(true, { index, control: 'field' });
        });
        const directionSelect = element('select', 'results-priority-direction');
        directionSelect.setAttribute('aria-label', '第 ' + (index + 1) + ' 优先级排序方向');
        Object.entries(DIRECTIONS).forEach(([key, label]) => {
          const option = element('option', '', label);
          option.value = key;
          directionSelect.append(option);
        });
        directionSelect.value = criterion.direction;
        directionSelect.dataset.control = 'direction';
        directionSelect.addEventListener('change', () => {
          criterion.direction = directionSelect.value;
          refresh(false);
        });
        const move = delta => {
          const target = index + delta;
          [criteria[index], criteria[target]] = [criteria[target], criteria[index]];
          refresh(true, { index: target, control: 'field' });
        };
        const up = button('上移', '提高第 ' + (index + 1) + ' 项排序优先级', () => move(-1));
        const down = button('下移', '降低第 ' + (index + 1) + ' 项排序优先级', () => move(1));
        up.disabled = index === 0;
        down.disabled = index === criteria.length - 1;
        const remove = button('移除', '移除第 ' + (index + 1) + ' 项排序条件', () => {
          criteria.splice(index, 1);
          refresh(true, { index: Math.max(0, index - 1), control: 'field' });
        }, 'results-remove');
        const rowActions = element('span', 'results-priority-actions');
        rowActions.append(up, down, remove);
        row.append(number, fieldSelect, directionSelect, rowActions);
        priorityList.append(row);
      });
      if (!criteria.length) priorityList.append(element('li', 'results-empty-sort', '暂无排序条件，按原始数据顺序展示。'));
      add.disabled = criteria.length >= fields.length;
      if (focus) {
        const target = priorityList.children[focus.index]?.querySelector('[data-control="' + focus.control + '"]');
        (target || add).focus({ preventScroll: true });
      }
    }

    function refresh(renderControls, focus) {
      const sorted = sortPoints(family.points, criteria, fields);
      global.ReportState.sortState.set(family.id + ':' + sample.key, criteria.map(c => ({...c})));
      root.dataset.sortCriteria = JSON.stringify(criteria);
      table.dataset.sortCriteria = root.dataset.sortCriteria;
      controlsSummary.textContent = '高级排序';
      const fragment = document.createDocumentFragment();
      sorted.forEach(point => fragment.append(rows.get(point)));
      tbody.append(fragment);
      fields.forEach(field => {
        const index = criteria.findIndex(criterion => criterion.key === field.key);
        const criterion = criteria[index], header = headerMap.get(field.key);
        let ariaSort = 'none';
        // aria-sort identifies the primary column; labels and numbered arrows explain subsequent priorities.
        if (index === 0) ariaSort = criterion.direction === 'asc' ? 'ascending' : 'descending';
        header.th.setAttribute('aria-sort', ariaSort);
        if (criterion) header.th.dataset.sortPriority = String(index + 1);
        else delete header.th.dataset.sortPriority;
        header.th.classList.toggle('results-sorted', index >= 0);
        const symbol = criterion ? { asc: '↑', desc: '↓' }[criterion.direction] : '↕';
        header.indicator.textContent = symbol + (criterion && criteria.length > 1 ? ' ' + (index + 1) : '');
        const current = criterion ? '；第 ' + (index + 1) + ' 优先级：' + DIRECTIONS[criterion.direction] : '；未排序';
        header.control.setAttribute('aria-label', field.label + current + '。点击切换数值升序或降序；Shift 点击追加条件。');
        header.control.title = field.label + current;
      });
      status.textContent = criteria.length ? '当前排序：' + criteria.map((criterion, i) =>
        (i + 1) + '. ' + byKey.get(criterion.key).label + '（' + DIRECTIONS[criterion.direction] + '）').join(' → ') + '。缺失值始终置后。' : '当前按原始数据顺序展示。';
      if (renderControls) renderPriorities(focus);
    }
    refresh(true);
    return root;
  }

  function allowSampleSwaps(grid, familyId) {
    let picked = null, target = null, gesture = null, cancelGesture = null, suppressClick = false;
    const settling = new WeakMap();
    const summary = grid.parentElement.querySelector('.results-move-status');
    const cardOf = node => node?.closest?.('.results-sample-card');
    const handleOf = card => card.querySelector('.results-move-handle');
    const labelOf = card => SAMPLES.find(s => s.key === card.dataset.sample).short;
    function markTarget(next) {
      if (target === next) return;
      target?.classList.remove('is-swap-target'); target = next;
      target?.classList.add('is-swap-target');
    }
    function clear() {
      if (picked) { picked.classList.remove('is-move-source'); handleOf(picked).setAttribute('aria-pressed','false'); }
      picked = null; markTarget(null);
      summary.textContent = '';
    }
    function swap(a, b) {
      if (!a || !b || a === b || a.parentNode !== grid || b.parentNode !== grid) return;
      clear();
      // Move the live cards, including their sort controls, listeners and row order.
      const slot = document.createComment('sample position');
      a.replaceWith(slot); b.replaceWith(a); slot.replaceWith(b);
      sampleOrders.set(familyId, Array.from(grid.children, c => c.dataset.sample));
      summary.textContent = labelOf(a) + '与' + labelOf(b) + '已交换位置';
    }
    function resetOrder() {
      cancelGesture?.();
      clear();
      suppressClick = false;
      const cards = new Map(Array.from(grid.children, card => [card.dataset.sample, card]));
      SAMPLES.forEach(sample => {
        const card = cards.get(sample.key);
        settling.get(card)?.cancel();
        // Reuse each live table so its row sorting and controls stay intact.
        grid.append(card);
      });
      sampleOrders.delete(familyId);
      summary.textContent = '样本表已恢复初始顺序';
    }
    function settle(card, before) {
      if (!card.isConnected || !card.animate || global.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      settling.get(card)?.cancel();
      const after = card.getBoundingClientRect(), dx = before.left-after.left, dy = before.top-after.top;
      if (Math.abs(dx)+Math.abs(dy) < 1) return;
      settling.set(card, card.animate([{transform:'translate('+dx+'px,'+dy+'px)'},{transform:'none'}],
        {duration:180,easing:'cubic-bezier(.2,.75,.25,1)'}));
    }
    grid.addEventListener('pointerdown', start => {
      const handle = start.target.closest('.results-move-handle');
      if (!handle || gesture || !start.isPrimary || start.button !== 0) return;
      const card = cardOf(handle), id = start.pointerId, events = new AbortController();
      const on = (node, type, fn) => node.addEventListener(type, fn, {signal:events.signal});
      settling.get(card)?.cancel();
      const box = card.getBoundingClientRect(), origin = grid.getBoundingClientRect();
      const slotX = box.left-origin.left, slotY = box.top-origin.top;
      const gripX = start.clientX-box.left, gripY = start.clientY-box.top;
      let x=start.clientX, y=start.clientY, moving=false, frame=0, lastTime=0;
      gesture = events; suppressClick = false;
      // Pointer capture keeps the gesture alive outside the title. The actual
      // card stays in grid flow, so all other slots stay still until release.
      handle.setPointerCapture(id);
      function paint() {
        const r = grid.getBoundingClientRect();
        card.style.transform = 'translate3d('+(x-gripX-r.left-slotX)+'px,'+(y-gripY-r.top-slotY)+'px,0)';
        const under = cardOf(document.elementFromPoint(x,y));
        markTarget(under && under !== card && under.parentNode === grid ? under : null);
      }
      function tick(time) {
        if (!grid.isConnected) { end(false); return; }
        const dt=Math.min(32,time-(lastTime||time)); lastTime=time;
        const edge=64, h=global.innerHeight, r=grid.getBoundingClientRect();
        let speed=0;
        if (y<edge && r.top<0) speed=-Math.min(1,(edge-y)/edge);
        else if (y>h-edge && r.bottom>h) speed=Math.min(1,(y-h+edge)/edge);
        if (speed) global.scrollBy(0,speed*dt*.85);
        paint(); frame=requestAnimationFrame(tick);
      }
      function end(commit) {
        if (gesture !== events) return;
        events.abort(); gesture=null; cancelGesture=null; cancelAnimationFrame(frame);
        if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id);
        suppressClick=moving || !commit;
        if (!moving) return;
        if (grid.isConnected) paint();
        const dest=commit ? target : null, before=card.getBoundingClientRect(), other=dest?.getBoundingClientRect();
        card.classList.remove('is-card-dragging'); card.style.removeProperty('transform');
        grid.classList.remove('has-moving-card');
        for (const key of ['--slot-x','--slot-y','--slot-w','--slot-h']) grid.style.removeProperty(key);
        if (dest) swap(card,dest); else clear();
        settle(card,before); if (dest) settle(dest,other);
      }
      cancelGesture = () => end(false);
      on(handle,'pointermove',e=>{
        if (e.pointerId!==id) return;
        x=e.clientX; y=e.clientY;
        if (!moving && Math.hypot(x-start.clientX,y-start.clientY)>=5) {
          clear(); moving=true;
          for (const [key,v] of [['x',slotX],['y',slotY],['w',box.width],['h',box.height]]) grid.style.setProperty('--slot-'+key,v+'px');
          grid.classList.add('has-moving-card'); card.classList.add('is-card-dragging');
          paint(); frame=requestAnimationFrame(tick);
        }
      });
      on(handle,'pointerup',e=>{ if(e.pointerId===id){x=e.clientX;y=e.clientY;end(true);} });
      on(handle,'pointercancel',e=>{if(e.pointerId===id)end(false);});
      on(handle,'lostpointercapture',e=>{if(e.pointerId===id)end(false);});
      on(global,'blur',()=>end(false));
      on(document,'keydown',e=>{if(e.key==='Escape')end(false);});
    });
    grid.addEventListener('click', e => {
      if (suppressClick && e.detail>0) { suppressClick=false; return; }
      const handle = e.target.closest('.results-move-handle');
      if (!handle) return;
      const card = cardOf(handle);
      if (picked === card) { clear(); return; }
      if (picked) { const source = picked; swap(source, card); handleOf(source).focus({preventScroll:true}); return; }
      picked = card; card.classList.add('is-move-source'); handle.setAttribute('aria-pressed','true');
      summary.textContent = '已选中' + labelOf(card) + '，请选择同一因子的另一张表';
    });
    grid.addEventListener('keydown', e => { if (e.key === 'Escape') clear(); });
    return resetOrder;
  }

  function createFamily(family) {
    const root = element('article', 'results-family');
    root.dataset.family = family.id;
    const heading = element('div', 'results-family-heading');
    const title = element('h3', 'full-family-title', family.name);
    title.id = 'results-' + family.id + '-title';
    heading.append(title);
    const moveStatus = element('span','results-move-status results-sr-only');
    moveStatus.setAttribute('role','status');
    heading.append(moveStatus);
    root.append(heading);
    const grid = element('div', 'results-sample-grid');
    const ranges = computeRanges(family.points);
    const order = sampleOrders.get(family.id) || SAMPLES.map(s => s.key);
    order.forEach(key => grid.append(createSampleTable(family, SAMPLES.find(s=>s.key===key), ranges)));
    root.append(grid);
    const resetOrder = allowSampleSwaps(grid, family.id);
    heading.append(button('重置', family.name + '：恢复样本表初始顺序', resetOrder, 'results-reset-order'));
    return root;
  }

  // Pool the three samples' content minima so matching columns stay aligned.
  // Use all available width; only parameter columns may be narrower when needed.
  function fitFamilyTables(root) {
    const grid = root.querySelector('.results-sample-grid');
    const tables = Array.from(grid.querySelectorAll('.results-table'));
    const parameterCount = Number(tables[0].dataset.parameterCount);
    const metricCount = METRICS.length;
    const minima = tables.map(table => JSON.parse(table.dataset.minimumWidths));
    const parameterMin = Math.ceil(Math.max(...minima.flatMap(widths => widths.slice(0, parameterCount))));
    const metricMin = Math.ceil(Math.max(...minima.flatMap(widths => widths.slice(parameterCount))));
    const minimum = parameterCount * parameterMin + metricCount * metricMin;
    let previousWidth = -1, frame = 0;

    function fit() {
      frame = 0;
      const width = grid.getBoundingClientRect().width;
      if (!width || Math.abs(width - previousWidth) < 0.1) return;
      previousWidth = width;
      const gap = parseFloat(getComputedStyle(grid).columnGap) || 0;
      const border = 2; // The scrolling wrapper has a one-pixel border on each side.
      let columns = SAMPLES.length;
      while (columns > 1 && (width - gap * (columns - 1)) / columns - border < minimum) columns--;
      if (SAMPLES.length === 4 && columns === 3) columns = 2;
      grid.style.gridTemplateColumns = 'repeat(' + columns + ', minmax(0, 1fr))';
      grid.dataset.columns = String(columns);
      const available = Math.max(minimum, (width - gap * (columns - 1)) / columns - border);
      const equal = available / (parameterCount + metricCount);
      let parameterWidth = equal, metricWidth = equal;
      if (equal < metricMin) {
        metricWidth = metricMin;
        parameterWidth = (available - metricCount * metricWidth) / parameterCount;
      } else if (equal < parameterMin) {
        parameterWidth = parameterMin;
        metricWidth = (available - parameterCount * parameterWidth) / metricCount;
      }
      tables.forEach(table => {
        const widths = Array.from({ length: parameterCount + metricCount }, (_, index) =>
          index < parameterCount ? parameterWidth : metricWidth);
        table.style.minWidth = minimum + 'px';
        table.dataset.columnWidths = JSON.stringify(widths);
        table.dataset.widthMode = Math.abs(parameterWidth - metricWidth) < 0.1 ? 'equal' : 'compact-parameters';
        Array.from(table.querySelectorAll('col')).forEach((col, index) => {
          col.style.width = widths[index] + 'px';
        });
      });
    }
    function scheduleFit() {
      if (!frame) frame = requestAnimationFrame(fit);
    }
    fit();
    if (typeof ResizeObserver !== 'undefined') { const observer = new ResizeObserver(scheduleFit); observer.observe(grid); global.ReportState.tableObservers.push(observer); }
    else global.addEventListener('resize', scheduleFit);
  }

  function init(data) {
    if (typeof document === 'undefined') return;
    const section = document.getElementById('all-results');
    if (!section) return;
    data = data || global.ReportState.families;
    global.ReportState.tableObservers.forEach(observer => observer.disconnect());
    global.ReportState.tableObservers.length = 0;
    const heading = element('h2', '', '全部参数结果');
    const replacements = data.map(createFamily);
    section.replaceChildren(heading, ...replacements);
    replacements.forEach(fitFamilyTables);
    section.dataset.resultsEnhanced = 'true';
  }
  global.addEventListener?.('report:horizon', () => init());

  global.ReportResults = Object.freeze({ init, buildFields, sortPoints, computeRanges, heatColor, metricQuality, formatValue, headerLines, measureColumns, metrics: METRICS });
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => init(), { once: true });
    else init();
  }
})(typeof window === 'undefined' ? globalThis : window);
