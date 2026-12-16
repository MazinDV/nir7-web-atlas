/* Local OSM vector background. Reads only bundled JavaScript, never requests tiles. */
(function () {
  'use strict';
  window.NIR_MAKE_OFFLINE_BASEMAP = function (map, dark) {
    const data = window.NIR_OFFLINE_MAP;
    if (!data) throw new Error('Не найден локальный пакет подложки');
    const waterColor = () => dark ? '#344f64' : '#b9d9e8';
    const lineColor = () => dark ? '#41617a' : '#87b7ce';
    function roadStyle(f,zoom) {
      const kind=f.properties.kind;
      const major=/^(motorway|trunk|primary)/.test(kind), secondary=/^secondary/.test(kind), tertiary=/^tertiary/.test(kind);
      return {color:major?(dark?'#9c8a68':'#b79a65'):(dark?'#68747b':'#c3bba9'),
        weight:major?(zoom>10?2.3:1.25):(zoom>11?1.3:0.7),
        opacity:major?0.75:secondary?0.62:tertiary?(zoom>=8?0.5:0.15):(zoom>=11?0.5:0),interactive:false};
    }
    function indexFeatures(features) {
      const cells = new Map(), wide = [];
      features.forEach(({bbox: [west, south, east, north]}, index) => {
        const [x0, y0, x1, y1] = [west, south, east, north].map(Math.floor);
        if ((x1 - x0 + 1) * (y1 - y0 + 1) > 32) {
          wide.push(index);
          return;
        }
        for (let x = x0; x <= x1; x++) {
          for (let y = y0; y <= y1; y++) {
            const key = x * 181 + y;
            if (!cells.has(key)) cells.set(key, []);
            cells.get(key).push(index);
          }
        }
      });
      return ([west, south, east, north]) => {
        const matches = new Set(wide);
        for (let x = Math.floor(west); x <= Math.floor(east); x++) {
          for (let y = Math.floor(south); y <= Math.floor(north); y++) {
            for (const index of cells.get(x * 181 + y) || []) matches.add(index);
          }
        }
        return [...matches].sort((a, b) => a - b).map(index => features[index]);
      };
    }
    const local = {
      water: indexFeatures(data.water.features),
      rivers: indexFeatures(data.rivers.features),
      roads: indexFeatures(data.roads.features)
    };
    const context = data.context && {
      water: indexFeatures(data.context.water.features),
      rivers: indexFeatures(data.context.rivers.features),
      roads: indexFeatures(data.context.roads.features)
    };
    function drawTile(z, x, y) {
      const tile = document.createElement('canvas');
      tile.width = tile.height = 256;
      const ctx = tile.getContext('2d');
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const scale = 256 * 2 ** z;
      const originX = x * 256, originY = y * 256;
      const longitude = pixel => pixel / scale * 360 - 180;
      const latitude = pixel => Math.atan(Math.sinh(Math.PI * (1 - 2 * pixel / scale))) * 180 / Math.PI;
      const bbox = [longitude(originX - 8), latitude(originY + 264),
        longitude(originX + 264), latitude(originY - 8)];
      function hit(f){const b=f.bbox;return f.properties.minZoom<=z&&b[2]>=bbox[0]&&b[0]<=bbox[2]&&b[3]>=bbox[1]&&b[1]<=bbox[3];}
      function path(c,close){
        for(let i=0;i<c.length;i++){
          const sin=Math.sin(Math.max(-85,Math.min(85,c[i][1]))*Math.PI/180);
          const x=(c[i][0]+180)/360*scale-originX,y=(0.5-Math.log((1+sin)/(1-sin))/(4*Math.PI))*scale-originY;
          if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
        }
        if(close)ctx.closePath();
      }
      if(data.context){
        // The detailed OSM rectangle is a hole in the broad context layer.
        // The neighbours continue in all eight directions without network tiles.
        const core=data.metadata.bbox;
        function xy(lon,lat){const sin=Math.sin(lat*Math.PI/180);return[(lon+180)/360*scale-originX,(0.5-Math.log((1+sin)/(1-sin))/(4*Math.PI))*scale-originY];}
        const ca=xy(core[0],core[3]),cz=xy(core[2],core[1]);
        ctx.save();ctx.beginPath();ctx.rect(0,0,256,256);ctx.rect(ca[0],ca[1],cz[0]-ca[0],cz[1]-ca[1]);ctx.clip('evenodd');
        ctx.fillStyle=waterColor();ctx.strokeStyle=waterColor();ctx.lineWidth=.4;ctx.globalAlpha=.9;
        for(const f of context.water(bbox)){if(!hit(f))continue;ctx.beginPath();for(const poly of f.geometry.coordinates)for(const ring of poly)path(ring,true);ctx.fill('evenodd');ctx.stroke();}
        ctx.strokeStyle=lineColor();ctx.lineWidth=z>9?1.6:.85;ctx.globalAlpha=.85;
        for(const f of context.rivers(bbox)){if(!hit(f))continue;ctx.beginPath();for(const line of f.geometry.coordinates)path(line,false);ctx.stroke();}
        for(const f of context.roads(bbox)){if(!hit(f))continue;const style=roadStyle(f,z);ctx.strokeStyle=style.color;ctx.lineWidth=style.weight;ctx.globalAlpha=style.opacity;ctx.beginPath();for(const line of f.geometry.coordinates)path(line,false);ctx.stroke();}
        ctx.restore();
      }
      ctx.fillStyle=waterColor();ctx.strokeStyle=waterColor();ctx.lineWidth=0.4;ctx.globalAlpha=0.9;
      for(const f of local.water(bbox)){if(!hit(f))continue;
        const polygons=f.geometry.type==='Polygon'?[f.geometry.coordinates]:f.geometry.coordinates;
        ctx.beginPath();for(const polygon of polygons)for(const ring of polygon)path(ring,true);
        ctx.fill('evenodd');ctx.stroke();
      }
      ctx.strokeStyle=lineColor();ctx.lineWidth=z>9?1.6:0.85;ctx.globalAlpha=0.85;
      for(const f of local.rivers(bbox)){if(!hit(f))continue;
        const lines=f.geometry.type==='LineString'?[f.geometry.coordinates]:f.geometry.coordinates;
        ctx.beginPath();for(const line of lines)path(line,false);ctx.stroke();
      }
      for(const f of local.roads(bbox)){if(!hit(f))continue;
        const style=roadStyle(f,z);if(style.opacity===0)continue;
        ctx.strokeStyle=style.color;ctx.lineWidth=style.weight;ctx.globalAlpha=style.opacity;
        const lines=f.geometry.type==='LineString'?[f.geometry.coordinates]:f.geometry.coordinates;
        ctx.beginPath();for(const line of lines)path(line,false);ctx.stroke();
      }
      return tile;
    }

    const names = ['© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      '<a href="https://opendatacommons.org/licenses/odbl/1-0/">ODbL</a>'];
    if (data.context) names.push('<a href="https://www.naturalearthdata.com/">Natural Earth</a>');
    names.push('локальная копия');
    const tiles = new ol.layer.Tile({
      source: new ol.source.DataTile({
        loader: drawTile, tileSize: 256, maxZoom: 14, transition: 0,
        attributions: names.join(' · ')
      }),
      zIndex: 0
    });
    const core = data.metadata.bbox;
    const points = data.places.features.slice();
    if (data.context) {
      points.push(...data.context.places.features.filter(({geometry: {coordinates: [lon, lat]}}) =>
        lon < core[0] || lon > core[2] || lat < core[1] || lat > core[3]));
    }
    const features = points.map(({geometry, properties}) => new ol.Feature({
      ...properties, geometry: new ol.geom.Point(ol.proj.fromLonLat(geometry.coordinates))
    }));
    const styles = new Map();
    const labels = new ol.layer.Vector({
      source: new ol.source.Vector({features, wrapX: false}),
      declutter: true, zIndex: 3,
      renderOrder: (a, b) => (b.get('pop') || 0) - (a.get('pop') || 0),
      style(feature, resolution) {
        const name = feature.get('name');
        const kind = feature.get('kind');
        const minZoom = kind === 'city' ? 5 : kind === 'town' ? 7 : 10;
        if (resolution > map.getView().getResolutionForZoom(minZoom) || !name) return;
        const key = kind + ':' + name;
        if (!styles.has(key)) {
          styles.set(key, new ol.style.Style({
            image: new ol.style.Circle({
              radius: kind === 'city' ? 2.7 : 1.8,
              fill: new ol.style.Fill({color: '#465764'})
            }),
            text: new ol.style.Text({
              text: name, font: '11px Arial, sans-serif', textAlign: 'left', offsetX: 6,
              fill: new ol.style.Fill({color: '#33414c'}),
              stroke: new ol.style.Stroke({color: '#fff', width: 2})
            })
          }));
        }
        return styles.get(key);
      }
    });
    map.addLayer(tiles);
    map.addLayer(labels);
    return {
      setVisible(value) {
        tiles.setVisible(value);
        labels.setVisible(value);
      }
    };
  };
})();
