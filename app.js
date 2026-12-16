'use strict';

const $ = id => document.getElementById(id);
const years = Array.from({length: 11}, (_, index) => 2015 + index);
const metrics = {
  ndmi: {label: 'NDMI · влажность', short: 'NDMI', unit: '', digits: 4, source: 'Landsat, летние композиты v3. Безразмерный индекс, чувствительный к содержанию влаги в растительности.'},
  ndvi: {label: 'NDVI · растительность', short: 'NDVI', unit: '', digits: 4, source: 'Landsat, летние композиты v3. Безразмерный индекс состояния растительного покрова.'},
  bsi: {label: 'BSI · открытая почва', short: 'BSI', unit: '', digits: 4, source: 'Landsat, летние композиты v3. Безразмерный индекс открытой почвы.'},
  lst: {label: 'Температура поверхности', short: 'Температура поверхности', unit: ' °C', digits: 1, source: 'Landsat, летние композиты v3. Средняя температура поверхности района, °C.'},
  precip: {label: 'Летние осадки', short: 'Летние осадки', unit: ' мм', digits: 1, source: 'ERA5-Land, районная выгрузка v3. Средняя по району сумма летних осадков, мм.'}
};
const ramp = ['#dcb277', '#e7ca8e', '#e4dfab', '#b3ce9c', '#76b399', '#3a8b7b', '#26645d'];
const siteColors = ['#f0c040', '#f59340', '#e85c5c', '#9b72e8', '#90ee90', '#32cd32', '#006400', '#003d00'];
const siteLevels = ['Слабый', 'Умеренный', 'Сильный', 'Очень сильный'];
function siteClassLabel(id) {
  return siteLevels[(id - 1) % 4] || 'Класс не указан';
}
const changeRamp = ['#9e3e1e', '#ca653d', '#edb194', '#ecebe4', '#a8d1d0', '#4b9298', '#23616f'];
const state = {display: 'year', metric: 'ndmi', year: 2025, a: 2016, b: 2025, district: null, site: null, sites: false};
const format = (value, {digits, unit}) => Number.isFinite(value)
  ? value.toLocaleString('ru-RU', {minimumFractionDigits: digits, maximumFractionDigits: digits}) + unit
  : 'Нет данных';

let map, districtLayer, outlineLayer, siteLayer, regions, regionBounds, chart, sitesPromise, mapPromise, savedView, basemap;
let siteFeatures;
const featureStyles = new Map();
const districtOptions = new Map();
const ranges = {};
const changeLimits = {};
const baseStyle = {color: '#52685f', weight: 1, fillOpacity: .74};

function option(select, value, label) {
  select.append(new Option(label, value));
}

function loadSites() {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'assets/sites.js';
    script.onload = () => {
      if (window.NIR_SITES) resolve(window.NIR_SITES);
      else reject(new Error('Не найдены данные участков'));
      script.remove();
    };
    script.onerror = () => {
      script.remove();
      reject(new Error('Не удалось загрузить данные участков'));
    };
    document.head.append(script);
  });
}

function districtValue(feature, year) {
  return regions.series[state.metric][feature.properties.id]?.[year];
}

function districtChange(feature) {
  const first = districtValue(feature, state.a);
  const second = districtValue(feature, state.b);
  return Number.isFinite(first) && Number.isFinite(second) ? second - first : null;
}

function signed(value, meta) {
  return (value > 0 ? '+' : '') + format(value, meta);
}

function changeColor(value) {
  if (!Number.isFinite(value)) return '#d6d8d2';
  if (value === 0) return changeRamp[3];
  const level = Math.min(3, Math.ceil(3 * Math.abs(value) / changeLimits[state.metric]));
  return changeRamp[3 + Math.sign(value) * level];
}

function districtStyle(feature) {
  if (state.sites) {
    return {color: '#52685f', weight: .8, opacity: .35, fillColor: '#ffffff', fillOpacity: 0};
  }
  const value = districtValue(feature, state.year);
  const [min, max] = ranges[state.metric];
  const index = Math.floor((value - min) / (max - min || 1) * ramp.length);
  const selected = feature === state.district;
  return {...baseStyle, color: selected ? '#254e61' : baseStyle.color,
    weight: selected ? 2 : 1,
    fillColor: state.display === 'change' ? changeColor(districtChange(feature))
      : Number.isFinite(value) ? ramp[Math.max(0, Math.min(index, ramp.length - 1))] : '#d6d8d2',
    fillOpacity: selected ? .88 : state.district ? .48 : baseStyle.fillOpacity};
}

function renderLegend() {
  $('regional-change').hidden = state.sites || state.display !== 'change';
  if (state.sites) {
    $('legend').innerHTML = '<div class="site-legend"><span class="outline-key">Граница Волгоградской области</span><strong>Классы спада NDMI · v3</strong>'
      + ['Природный покров', 'Пашня'].map((cover, group) =>
        '<div class="site-legend-row"><b>' + cover + '</b><span class="site-legend-levels">'
        + siteLevels.map((level, index) => {
          const color = siteColors[group * 4 + index];
          return '<span><i class="key" style="background:' + color + '"></i>' + level + '</span>';
        }).join('') + '</span></div>'
      ).join('') + '</div>';
    return;
  }
  const meta = metrics[state.metric];
  if (state.display === 'change') {
    const limit = changeLimits[state.metric];
    const colors = changeRamp.map(color => '<i style="background:' + color + '"></i>');
    $('legend').innerHTML = '<strong>' + meta.short + ' · ' + state.b + ' − ' + state.a + '</strong>'
      + '<span class="legend-scale"><span>Снижение ' + signed(-limit, meta) + '</span>'
      + '<span class="ramp" aria-hidden="true">' + colors.slice(0, 3).join('') + '</span>'
      + '<span>0</span><span class="ramp" aria-hidden="true">' + colors.slice(4).join('') + '</span>'
      + '<span>Рост ' + signed(limit, meta) + '</span></span><span><i class="key missing"></i>Нет данных</span>';
    const counts = {up: 0, down: 0, equal: 0, missing: 0};
    for (const feature of regions.geometry.features) {
      const value = districtChange(feature);
      counts[!Number.isFinite(value) ? 'missing' : value > 0 ? 'up' : value < 0 ? 'down' : 'equal']++;
    }
    $('regional-change').textContent = 'Районы · рост: ' + counts.up + ' · снижение: ' + counts.down
      + ' · без разницы: ' + counts.equal + ' · нет данных: ' + counts.missing
      + '. Цвет показывает разницу между двумя годами.';
    return;
  }
  const [min, max] = ranges[state.metric];
  const colors = ramp.map(color => '<i style="background:' + color + '"></i>').join('');
  $('legend').innerHTML = '<strong>' + meta.short + ' · ' + state.year + '</strong>'
    + '<span class="legend-scale">' + format(min, meta) + '<span class="ramp" aria-hidden="true">' + colors
    + '</span>' + format(max, meta) + '</span><span><i class="key missing"></i>Нет данных</span>';
}

function seriesChart(rows, title, labels, highlighted, meta) {
  $('chart-wrap').hidden = !rows.some(row => row.values.some(Number.isFinite));
  if ($('chart-wrap').hidden) return;
  $('chart-title').textContent = title;
  $('chart').setAttribute('aria-label', title + '. Таблица значений доступна под графиком.');
  const header = $('series-head').insertRow();
  for (const text of ['Год', ...labels]) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = text;
    header.append(th);
  }
  for (const row of rows) {
    const line = $('series-body').insertRow();
    line.insertCell().textContent = row.year;
    for (const value of row.values) line.insertCell().textContent = format(value, meta);
  }
  chart = new Chart($('chart'), {
    type: 'line',
    data: {labels: years, datasets: labels.map((label, index) => ({
      label, data: rows.map(row => row.values[index] ?? null),
      borderColor: index ? '#a64c27' : '#226854',
      backgroundColor: index ? '#a64c27' : '#226854',
      borderDash: index ? [5, 4] : [],
      pointRadius: rows.map(row => highlighted.includes(row.year) ? 5 : row.year === state.year ? 4 : 2),
      spanGaps: false
    }))},
    options: {maintainAspectRatio: false, animation: false, plugins: {legend: {display: labels.length > 1}},
      scales: {x: {ticks: {maxTicksLimit: 6}}}}
  });
}

function renderFacts(id, rows) {
  $(id).replaceChildren(...rows.map(([label, value]) => {
    const row = document.createElement('div');
    const term = document.createElement('dt');
    const description = document.createElement('dd');
    term.textContent = label;
    description.textContent = value;
    row.append(term, description);
    return row;
  }));
}

function renderSiteDetails(site) {
  const values = window.NIR_SITE_DETAILS?.[site.id];
  if (!values) return;
  const first = site.observed?.[0], last = site.observed?.[years.length - 1];
  const change = Number.isFinite(first) && Number.isFinite(last) ? last - first : null;
  const index = value => format(value, metrics.ndmi);
  const decimal = (value, unit = '') => format(value, {digits: 1, unit});
  $('site-summary').hidden = false;
  $('site-details').hidden = false;
  renderFacts('site-key-values', [
    ['Изменение NDMI, 2025 минус 2015', (change > 0 ? '+' : '') + index(change)],
    ['Амплитуда спада по v3', index(values.decline_magnitude)]
  ]);
  $('site-summary-note').textContent = 'Первая строка сравнивает два крайних года. Спад по v3 относится к выделенному интервалу внутри ряда.';
  renderFacts('site-area-facts', [
    ['Площадь контура', decimal(values.geometryArea, ' га')],
    ['Площадь в выгрузке v3', decimal(site.area, ' га')]
  ]);
  renderFacts('site-facts', [
    ['NDMI · влажность растительности', index(values.mean_ndmi)],
    ['NDVI · зелёность растительности', index(values.mean_ndvi)],
    ['Индекс открытой почвы (BSI)', index(values.mean_bsi)],
    ['Температура поверхности', format(values.mean_lst, metrics.lst)],
    ['Летняя сумма осадков', format(values.mean_precip_mm, metrics.precip)]
  ]);
  renderFacts('site-decline-values', [
    ['Начало спада, средний год', decimal(values.decline_start_year)],
    ['Конец спада, средний год', decimal(values.decline_end_year)],
    ['Средняя длительность', decimal(values.decline_duration, ' лет')],
    ['Скорость спада', format(values.decline_slope, {digits: 4, unit: ' NDMI/год'})],
    ['Изменение NDMI в выгрузке v3', index(values.ndmi_total_change)]
  ]);
}

function renderClassCounts(id, natural, crop) {
  const table = $(id);
  table.replaceChildren();
  siteLevels.forEach((level, index) => {
    const row = table.insertRow();
    const label = document.createElement('th');
    label.scope = 'row';
    label.textContent = level;
    row.append(label);
    [natural[index], crop[index]].forEach((total, group) => {
      const cell = row.insertCell();
      const swatch = document.createElement('i');
      swatch.className = 'key';
      swatch.setAttribute('aria-hidden', 'true');
      swatch.style.backgroundColor = siteColors[group * 4 + index];
      cell.append(swatch, String(total));
    });
  });
}

function renderDistrictStatistics(feature) {
  const stats = window.NIR_DISTRICT_STATS?.[feature.properties.id];
  if (!stats) return;
  const [natural, crop] = [stats.classes.slice(0, 4), stats.classes.slice(4)];
  const count = values => values.reduce((sum, value) => sum + value, 0);
  $('district-statistics').hidden = false;
  renderFacts('district-counts', [
    ['Участков на карте', String(count(stats.classes))],
    ['Природный покров', String(count(natural))],
    ['Пашня', String(count(crop))]
  ]);

  renderClassCounts('district-classes', natural, crop);
  const area = value => format(value, {digits: 0, unit: ' га'});
  renderFacts('district-area', [
    ['Площадь района', area(stats.district_ha)],
    ['Площадь выделенных зон', area(stats.total_area_ha)],
    ['Доля от площади района', format(stats.arid_share_pct, {digits: 1, unit: ' %'})],
    ['Природный покров', area(stats.nat_arid_ha)],
    ['Пашня', area(stats.crop_arid_ha)]
  ]);
}

const ranking = {metric: 'map', order: 'desc', expanded: false};

function districtRankingRows() {
  const change = state.display === 'change', onMap = ranking.metric === 'map';
  return regions.geometry.features.map(feature => {
    const {id, name} = feature.properties;
    const stats = window.NIR_DISTRICT_STATS?.[id];
    let value;
    if (onMap) value = change ? districtChange(feature) : districtValue(feature, state.year);
    else if (ranking.metric === 'count') value = stats?.classes.reduce((sum, total) => sum + total, 0);
    else value = stats?.[ranking.metric];
    return {id, name, value};
  }).filter(row => Number.isFinite(row.value)).sort((a, b) =>
    (ranking.order === 'asc' ? a.value - b.value : b.value - a.value) || a.name.localeCompare(b.name, 'ru'));
}

function renderRanking() {
  const meta = metrics[state.metric];
  const change = state.display === 'change', onMap = ranking.metric === 'map';
  const contextualLabel = change ? meta.short + ' · ' + state.b + ' − ' + state.a : meta.short + ' · ' + state.year;
  const labels = {
    arid_share_pct: 'Доля района по выгрузке v3',
    total_area_ha: 'Площадь зон по выгрузке v3',
    count: 'Участки, пересекающие район'
  };
  $('selection-title').textContent = 'Сравнение районов';
  $('selection-info').textContent = onMap ? contextualLabel : labels[ranking.metric];
  $('ranking-order').options[0].textContent = onMap && change ? 'От роста к снижению' : 'По убыванию';
  $('ranking-order').options[1].textContent = onMap && change ? 'От снижения к росту' : 'По возрастанию';
  const rows = districtRankingRows();
  const list = $('ranking-list');
  list.replaceChildren();
  rows.slice(0, ranking.expanded ? rows.length : 5).forEach(({name, value}, index) => {
    const row = document.createElement('li');
    const button = document.createElement('button');
    const rank = document.createElement('span');
    const districtName = document.createElement('span');
    const number = document.createElement('strong');
    button.type = 'button';
    rank.className = 'ranking-position';
    rank.textContent = index + 1;
    rank.setAttribute('aria-hidden', 'true');
    districtName.textContent = name;
    const unit = {digits: ranking.metric === 'arid_share_pct' ? 1 : 0,
      unit: ranking.metric === 'arid_share_pct' ? ' %' : ranking.metric === 'total_area_ha' ? ' га' : ''};
    number.textContent = onMap && change ? signed(value, meta) : format(value, onMap ? meta : unit);
    button.append(rank, districtName, number);
    button.onclick = () => {
      const feature = districtOptions.get(name.toLocaleLowerCase('ru'));
      chooseDistrict(feature.get('record'), feature.getGeometry().getExtent());
      $('selection-title').focus({preventScroll: true});
    };
    row.append(button);
    list.append(row);
  });
  const toggle = $('ranking-toggle');
  toggle.hidden = rows.length <= 5;
  toggle.textContent = ranking.expanded ? 'Показать первые 5' : 'Все районы с данными · ' + rows.length;
  toggle.setAttribute('aria-expanded', String(ranking.expanded));
}

const siteRanking = {
  geometryArea: {digits: 0, unit: ' га', context: 'Площадь сохранённого контура.'},
  mean_ndmi: {...metrics.ndmi, context: 'Среднее по летним данным за 2015–2025.'},
  mean_ndvi: {...metrics.ndvi, context: 'Среднее по летним данным за 2015–2025.'},
  decline_magnitude: {...metrics.ndmi, context: 'Величина спада на выделенном интервале по методу v3.'},
  endpointChange: {...metrics.ndmi, context: 'NDMI в 2025 году минус NDMI в 2015 году.'}
};

function siteRankingRows(features, details, metric, order) {
  const rows = [];
  for (const feature of features) {
    const site = feature.get('record').properties;
    let value = details?.[site.id]?.[metric];
    if (metric === 'endpointChange') {
      const first = site.observed?.[0], last = site.observed?.[years.length - 1];
      value = Number.isFinite(first) && Number.isFinite(last) ? last - first : null;
    } else if (metric === 'decline_magnitude') {
      value = Number.isFinite(value) && value < 0 ? -value : null;
    }
    if (Number.isFinite(value)) rows.push({feature, site, value});
  }
  return rows.sort((a, b) => (order === 'asc' ? a.value - b.value : b.value - a.value) || a.site.id - b.site.id);
}

function renderSiteOverview() {
  $('selection-title').textContent = 'Участки Волгоградской области';
  $('selection-info').textContent = 'Сводка по всему слою v3. Выберите участок на карте, в списке или по номеру.';
  const counts = Array(8).fill(0);
  for (const feature of siteFeatures.values()) counts[feature.get('record').properties.classId - 1]++;
  const natural = counts.slice(0, 4), crop = counts.slice(4);
  const count = values => format(values.reduce((sum, value) => sum + value, 0), {digits: 0, unit: ''});
  renderFacts('site-overview-counts', [
    ['Всего участков', count(counts)],
    ['Природный покров', count(natural)],
    ['Пашня', count(crop)]
  ]);
  renderClassCounts('site-overview-classes', natural, crop);
  renderSiteRanking();
}

const sitePageSize = 10;
let sitePage = 0;

function quantile(values, fraction) {
  const offset = (values.length - 1) * fraction;
  const lower = Math.floor(offset);
  return values[lower] + (values[Math.ceil(offset)] - values[lower]) * (offset - lower);
}

function renderSiteRanking() {
  const metric = $('site-ranking-metric').value;
  const order = $('site-ranking-order').value;
  const meta = siteRanking[metric];
  const rows = siteRankingRows(siteFeatures.values(), window.NIR_SITE_DETAILS, metric, order);
  $('site-ranking-context').textContent = rows.length ? meta.context + ' С данными: ' + rows.length + ' из ' + siteFeatures.size + '.'
    : 'В сохранённой выборке нет значений по этому критерию.';
  const display = value => metric === 'endpointChange' ? signed(value, meta) : format(value, meta);
  const values = rows.map(row => row.value);
  if (order === 'desc') values.reverse();
  renderFacts('site-ranking-distribution', values.length ? [
    ['Медиана', display(quantile(values, .5))],
    ['Средняя половина значений', display(quantile(values, .25)) + ' … ' + display(quantile(values, .75))],
    ['Минимум и максимум', display(values[0]) + ' … ' + display(values.at(-1))]
  ] : []);
  const start = sitePage * sitePageSize;
  const end = Math.min(start + sitePageSize, rows.length);
  $('site-ranking-pages').hidden = rows.length <= sitePageSize;
  $('site-ranking-prev').disabled = sitePage === 0;
  $('site-ranking-next').disabled = end >= rows.length;
  $('site-ranking-page').textContent = rows.length ? (start + 1) + '–' + end + ' из ' + rows.length : '';
  $('site-ranking-list').replaceChildren(...rows.slice(start, end).map(({feature, site, value: metricValue}, index) => {
    const row = document.createElement('li');
    const button = document.createElement('button');
    const position = document.createElement('span');
    const label = document.createElement('span');
    const value = document.createElement('strong');
    button.type = 'button';
    position.className = 'ranking-position';
    position.setAttribute('aria-hidden', 'true');
    position.textContent = start + index + 1;
    label.textContent = 'Участок № ' + site.id;
    value.textContent = display(metricValue);
    button.append(position, label, value);
    button.onclick = () => {
      chooseSite(feature.get('record'), feature.getGeometry().getExtent());
      $('selection-title').focus({preventScroll: true});
    };
    row.append(button);
    return row;
  }));
}

function renderInspector() {
  if (chart) { chart.destroy(); chart = null; }
  $('series-head').replaceChildren();
  $('series-body').replaceChildren();
  $('chart-wrap').hidden = true;
  $('district-ranking').hidden = state.sites || Boolean(state.district);
  $('ranking-back').hidden = state.sites || !state.district;
  $('district-statistics').hidden = true;
  $('site-overview').hidden = !state.sites || Boolean(state.site);
  $('site-overview-back').hidden = !state.sites || !state.site;
  $('site-summary').hidden = true;
  $('site-details').hidden = true;
  $('district-controls').hidden = !state.district || state.sites;
  $('selection-source').hidden = state.sites ? !state.site : !state.district;
  $('scope').textContent = state.sites ? 'Участки · NDMI' : state.district ? 'Районные средние' : '';
  if (state.sites) {
    const site = state.site?.properties;
    if (!site) {
      renderSiteOverview();
      return;
    }
    $('selection-title').textContent = 'Участок № ' + site.id;
    const cover = {natural: 'Природный покров', cropland: 'Пахотные угодья'};
    $('selection-info').textContent = (cover[site.cover] || 'Тип покрова не указан') + ' · Класс ' + site.classId + ' · ' + siteClassLabel(site.classId).toLowerCase()
        + (site.observed?.some(Number.isFinite) ? '' : ' · Нет данных траектории');
    renderSiteDetails(site);
    const fitted = site.fitted?.some(Number.isFinite);
    seriesChart(years.map((year, i) => ({year, values: fitted ? [site.observed?.[i], site.fitted[i]] : [site.observed?.[i]]})),
        'Траектория NDMI', fitted ? ['Годовые средние', 'Локальная сегментация'] : ['Годовые средние'], [], metrics.ndmi);
    return;
  }
  if (!state.district) {
    renderRanking();
    return;
  }
  const meta = metrics[state.metric];
  $('selection-title').textContent = state.district.properties.name;
  renderDistrictStatistics(state.district);
  const delta = districtChange(state.district);
  $('selection-info').textContent = state.display === 'change'
    ? meta.short + ' на карте · ' + state.b + ' − ' + state.a + ' · ' + signed(delta, meta)
    : meta.short + ' на карте · ' + state.year + ' · ' + format(districtValue(state.district, state.year), meta);
  const first = districtValue(state.district, state.a);
  const second = districtValue(state.district, state.b);
  const comparable = Number.isFinite(delta);
  $('label-a').textContent = state.a;
  $('label-b').textContent = state.b;
  $('value-a').textContent = format(first, meta);
  $('value-b').textContent = format(second, meta);
  $('difference').textContent = comparable ? signed(delta, meta) : '—';
  $('difference-note').textContent = comparable ? state.b + ' − ' + state.a : 'Для разности нужны оба значения.';
  seriesChart(years.map(year => ({year, values: [districtValue(state.district, year)]})),
    meta.short + ' по годам', [meta.short], [state.a, state.b], meta);
}

function siteStyle(feature, resolution) {
  const selected = feature === state.site;
  const detailed = resolution <= 155; // About zoom 10 on the map’s Web Mercator grid.
  return {
    stroke: false,
    fillColor: siteColors[feature.properties.classId - 1] || '#777',
    fillOpacity: selected ? .98 : state.site ? .27 : detailed ? .82 : .58
  };
}

function render() {
  $('metric').value = state.metric;
  $('year').value = state.year;
  $('district-display').value = state.display;
  $('single-year-field').hidden = state.display === 'change';
  for (const field of document.querySelectorAll('.difference-year')) field.hidden = state.display !== 'change';
  $('difference-year-a').value = state.a;
  $('difference-year-b').value = state.b;
  $('year-a').value = state.a;
  $('year-b').value = state.b;
  $('district-tools').hidden = state.sites;
  $('site-form').hidden = !state.sites;
  $('show-districts').setAttribute('aria-pressed', String(!state.sites));
  for (const [id, year] of [['map-year-a', state.a], ['map-year-b', state.b]]) {
    $(id).textContent = year;
    $(id).setAttribute('aria-pressed', String(state.display === 'year' && year === state.year));
  }
  $('map-year-b').hidden = state.a === state.b;
  $('show-sites').setAttribute('aria-pressed', String(state.sites));
  districtLayer.changed();
  outlineLayer.setVisible(state.sites);
  siteLayer?.changed();
  renderLegend();
  renderInspector();
}

function leaveSites() {
  if (!state.sites) return;
  state.sites = false;
  state.site = null;
  siteLayer?.setVisible(false);
  if (savedView) {
    state.metric = savedView.metric;
    map.getView().setCenter(savedView.center);
    map.getView().setZoom(savedView.zoom);
    savedView = null;
  }
  $('site-number').value = '';
}

function chooseDistrict(feature, bounds) {
  leaveSites();
  state.district = feature;
  $('district-search').value = feature.properties.name;
  $('district-suggestions').hidden = true;
  if (bounds) fitMap(bounds, 24, 10);
  render();
}

function chooseSite(feature, bounds) {
  state.site = feature;
  $('site-number').value = feature.properties.id;
  $('map-message').textContent = '';
  if (bounds) fitMap(bounds, 28, 12);
  render();
}

function fitMap(extent, padding, maxZoom) {
  map.getView().fit(extent, {padding: Array(4).fill(padding), maxZoom});
}

function createFeature(geojson) {
  const format = new ol.format.GeoJSON();
  const feature = format.readFeature(geojson, {featureProjection: 'EPSG:3857'});
  feature.set('record', geojson);
  return feature;
}

function mapStyle(feature, styleFor, selectedRecord, resolution) {
  const record = feature.get('record');
  const style = styleFor(record, resolution);
  const selected = record === selectedRecord;
  const key = JSON.stringify([style, selected]);
  if (!featureStyles.has(key)) {
    const fill = ol.color.asArray(style.fillColor).slice();
    fill[3] = style.fillOpacity;
    let stroke;
    if (style.stroke !== false) {
      const color = ol.color.asArray(style.color).slice();
      color[3] = style.opacity ?? 1;
      stroke = new ol.style.Stroke({color, width: style.weight});
    }
    featureStyles.set(key, new ol.style.Style({
      fill: new ol.style.Fill({color: fill}), stroke, zIndex: selected ? 1 : 0
    }));
  }
  return featureStyles.get(key);
}

async function showSites() {
  if (state.sites) return;
  $('show-sites').disabled = true;
  $('map-message').textContent = 'Загружаем участки…';
  try {
    sitesPromise ??= loadSites();
    const data = await sitesPromise;
    if (!siteLayer) {
      const features = data.features.map(createFeature);
      siteFeatures = new Map(features.map(feature => [feature.get('record').properties.id, feature]));
      siteLayer = new ol.layer.Vector({
        source: new ol.source.Vector({features, wrapX: false}),
        style: (feature, resolution) => mapStyle(feature, siteStyle, state.site, resolution),
        zIndex: 2
      });
      map.addLayer(siteLayer);
    }
    savedView = {metric: state.metric, center: map.getView().getCenter(), zoom: map.getView().getZoom()};
    state.sites = true;
    state.metric = 'ndmi';
    siteLayer.setVisible(true);
    $('map-message').textContent = '';
    render();
  } catch (error) {
    sitesPromise = undefined;
    $('map-message').textContent = 'Слой участков недоступен. Попробуйте открыть его снова.';
    console.error(error);
  } finally {
    $('show-sites').disabled = false;
  }
}

function districtMatches(query) {
  return [...districtOptions].filter(([name]) => name.includes(query)).map(([, feature]) => feature);
}

function showDistrictSuggestions() {
  const query = $('district-search').value.trim().toLocaleLowerCase('ru');
  const list = $('district-suggestions');
  list.replaceChildren();
  if (query && !districtOptions.has(query)) {
    const matches = districtMatches(query).sort((a, b) =>
      a.get('record').properties.name.localeCompare(b.get('record').properties.name, 'ru'));
    for (const match of matches.slice(0, 8)) {
      const row = document.createElement('li');
      const choice = document.createElement('button');
      choice.type = 'button';
      choice.textContent = match.get('record').properties.name;
      choice.onclick = () => {
        $('district-search').focus();
        search(match);
      };
      row.append(choice);
      list.append(row);
    }
  }
  list.hidden = !list.childElementCount;
}

function search(suggestion) {
  const query = $('district-search').value.trim().toLocaleLowerCase('ru');
  const matches = query ? districtMatches(query) : [];
  const match = suggestion || districtOptions.get(query) || (matches.length === 1 ? matches[0] : null);
  $('map-message').textContent = match ? '' : 'Введите название района или выберите подсказку.';
  if (match) chooseDistrict(match.get('record'), match.getGeometry().getExtent());
  else showDistrictSuggestions();
}

async function initMap() {
  regions = window.NIR_DISTRICTS;
  for (const [key, meta] of Object.entries(metrics)) {
    option($('metric'), key, meta.label);
    const values = Object.values(regions.series[key]).flatMap(Object.values).filter(Number.isFinite);
    ranges[key] = [Math.min(...values), Math.max(...values)];
    changeLimits[key] = Math.max(...Object.values(regions.series[key]).map(row => {
      const valid = Object.values(row).filter(Number.isFinite);
      return valid.length ? Math.max(...valid) - Math.min(...valid) : 0;
    })) || 1;
  }
  for (const year of years) {
    for (const id of ['year', 'year-a', 'year-b', 'difference-year-a', 'difference-year-b']) option($(id), year, year);
  }
  $('workspace').hidden = false;
  const features = regions.geometry.features.map(createFeature);
  const districtSource = new ol.source.Vector({features, wrapX: false});
  districtLayer = new ol.layer.Vector({
    source: districtSource,
    style: feature => mapStyle(feature, districtStyle, state.district),
    zIndex: 1
  });
  outlineLayer = new ol.layer.Vector({
    source: new ol.source.Vector({features: [createFeature(regions.outline)], wrapX: false}),
    style: [
      new ol.style.Style({stroke: new ol.style.Stroke({color: '#fff', width: 4})}),
      new ol.style.Style({stroke: new ol.style.Stroke({color: '#244e60', width: 2})})
    ],
    visible: false,
    zIndex: 2.5
  });
  const zoom = new ol.control.Zoom({duration: 120, zoomInTipLabel: 'Приблизить', zoomOutTipLabel: 'Отдалить'});
  const attribution = new ol.control.Attribution({collapsible: false});
  map = new ol.Map({
    target: 'map-view', layers: [districtLayer, outlineLayer], controls: [zoom, attribution],
    interactions: ol.interaction.defaults.defaults({mouseWheelZoom: false, zoomDuration: 120})
      .extend([new ol.interaction.MouseWheelZoom({timeout: 16, duration: 100})]),
    view: new ol.View({center: ol.proj.fromLonLat([44.5, 49]), zoom: 7, minZoom: 5, maxZoom: 14})
  });

  const tip = document.createElement('span');
  tip.className = 'map-tooltip';
  tip.hidden = true;
  const tooltip = new ol.Overlay({element: tip, offset: [12, 12], stopEvent: false});
  map.addOverlay(tooltip);
  function featureAt(pixel) {
    return map.forEachFeatureAtPixel(pixel, feature => feature.get('record'), {
      layerFilter: layer => layer === (state.sites ? siteLayer : districtLayer)
    });
  }
  map.on('click', event => {
    const record = featureAt(event.pixel);
    if (!record) return;
    if (state.sites) chooseSite(record);
    else chooseDistrict(record);
  });
  map.on('pointermove', event => {
    const view = map.getView();
    const record = state.sites || event.dragging || view.getAnimating() || view.getInteracting()
      ? null : featureAt(event.pixel);
    map.getTargetElement().style.cursor = record ? 'pointer' : '';
    tip.hidden = !record || Boolean(record.properties.classId);
    if (tip.hidden) return;
    tip.textContent = record.properties.name + ' · ' + (state.display === 'change' ? signed(districtChange(record), metrics[state.metric])
      : format(districtValue(record, state.year), metrics[state.metric]));
    tooltip.setPosition(event.coordinate);
  });
  map.on('movestart', () => { tip.hidden = true; });
  map.getTargetElement().addEventListener('pointerleave', () => { tip.hidden = true; });
  for (const feature of features) {
    const {name} = feature.get('record').properties;
    districtOptions.set(name.toLocaleLowerCase('ru'), feature);
  }
  regionBounds = districtSource.getExtent();
  fitMap(regionBounds, 14);
  $('load-status').hidden = true;
  render();
  window.NIR_OFFLINE_READY.then(() => {
    basemap = window.NIR_MAKE_OFFLINE_BASEMAP(map, false);
    $('basemap-toggle').disabled = false;
  }).catch(error => {
    $('map-message').textContent = 'Локальная подложка недоступна. Тематический слой загружен.';
    console.error(error);
  });
}

for (const id of ['site-ranking-metric', 'site-ranking-order']) {
  $(id).onchange = () => { sitePage = 0; renderSiteRanking(); };
}
$('site-ranking-prev').onclick = () => { sitePage--; renderSiteRanking(); };
$('site-ranking-next').onclick = () => { sitePage++; renderSiteRanking(); };
$('ranking-metric').onchange = event => {
  ranking.metric = event.target.value;
  renderRanking();
};
$('ranking-order').onchange = event => {
  ranking.order = event.target.value;
  renderRanking();
};
$('ranking-toggle').onclick = () => {
  ranking.expanded = !ranking.expanded;
  renderRanking();
};
$('ranking-back').onclick = () => {
  state.district = null;
  $('district-search').value = '';
  render();
  $('ranking-metric').focus({preventScroll: true});
};

$('district-display').onchange = event => { state.display = event.target.value; render(); };
$('metric').onchange = event => { state.metric = event.target.value; render(); };
for (const [id, key] of [['year', 'year'], ['year-a', 'a'], ['year-b', 'b'], ['difference-year-a', 'a'], ['difference-year-b', 'b']]) {
  $(id).onchange = event => {
    state[key] = Number(event.target.value);
    if (key !== 'year' && state.display === 'year') state.year = state[key];
    render();
  };
}
$('show-sites').onclick = showSites;
$('show-districts').onclick = () => {
  if (!state.sites) return;
  leaveSites();
  $('map-message').textContent = '';
  render();
};
for (const [id, key] of [['map-year-a', 'a'], ['map-year-b', 'b']]) {
  $(id).onclick = () => { state.display = 'year'; state.year = state[key]; render(); };
}
$('basemap-toggle').onclick = event => {
  const button = event.currentTarget;
  const visible = button.getAttribute('aria-pressed') !== 'true';
  basemap.setVisible(visible);
  button.setAttribute('aria-pressed', String(visible));
};
$('find-district').onclick = () => search();
$('district-search').addEventListener('input', showDistrictSuggestions);
$('district-search-box').addEventListener('focusout', event => {
  if (!$('district-search-box').contains(event.relatedTarget)) $('district-suggestions').hidden = true;
});
$('district-search-box').addEventListener('keydown', event => {
  const input = $('district-search');
  const list = $('district-suggestions');
  if (event.key === 'Enter' && event.target === input) search();
  if (event.key === 'Escape' && !list.hidden) {
    event.preventDefault();
    list.hidden = true;
    input.focus();
  }
  if (!list.hidden && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
    event.preventDefault();
    const buttons = [...list.querySelectorAll('button')];
    const current = buttons.indexOf(event.target);
    if (event.key === 'ArrowUp' && current === 0) input.focus();
    else buttons[Math.max(0, Math.min(buttons.length - 1, current + (event.key === 'ArrowDown' ? 1 : -1)))].focus();
  }
});
$('site-overview-back').onclick = () => {
  state.site = null;
  $('site-number').value = '';
  $('map-message').textContent = '';
  fitMap(regionBounds, 14);
  render();
  $('selection-title').focus({preventScroll: true});
};
$('region-view').onclick = () => {
  if (state.sites) {
    state.site = null;
    $('site-number').value = '';
  } else {
    state.district = null;
    $('district-search').value = '';
  }
  $('map-message').textContent = '';
  fitMap(regionBounds, 14);
  render();
};
$('site-form').onsubmit = event => {
  event.preventDefault();
  const id = $('site-number').valueAsNumber;
  const feature = siteFeatures.get(id);
  if (!feature) {
    state.site = null;
    $('map-message').textContent = 'Участок № ' + id + ' отсутствует в рабочем слое.';
    render();
    return;
  }
  chooseSite(feature.get('record'), feature.getGeometry().getExtent());
};

for (const meta of Object.values(metrics)) {
  const row = document.createElement('div');
  const title = document.createElement('dt');
  const desc = document.createElement('dd');
  title.textContent = meta.short;
  desc.textContent = meta.source;
  row.append(title, desc);
  $('data-cards').append(row);
}

async function route() {
  const hash = location.hash.slice(1);
  const page = hash === 'data' ? 'data' : 'map';
  for (const name of ['map', 'data']) {
    $(name + '-page').hidden = name !== page;
    const link = document.querySelector('nav a[href="#' + name + '"]');
    if (name === page) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (page !== 'map') return;
  try {
    mapPromise ??= initMap();
    await mapPromise;
    if ($('map-page').hidden) return;
    map.updateSize();
    if (hash === 'example') {
      state.a = 2016;
      state.b = 2025;
      state.year = 2025;
      const layer = districtOptions.get('палласовский район');
      leaveSites();
      state.metric = 'ndmi';
      chooseDistrict(layer.get('record'), layer.getGeometry().getExtent());
    }
  } catch (error) {
    $('workspace').hidden = true;
    $('load-status').hidden = false;
    $('load-status').textContent = 'Не удалось открыть карту. Проверьте файлы сайта и обновите страницу.';
    console.error(error);
  }
}
for (const link of document.querySelectorAll('a[href="#example"]')) {
  link.addEventListener('click', event => {
    if (location.hash === '#example') {
      event.preventDefault();
      route();
    }
  });
}
window.addEventListener('hashchange', route);
route();
