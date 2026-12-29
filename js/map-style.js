// 地図の配色（暗い・中間・明るい）。データは OpenFreeMap（OpenMapTiles 形式）
export const CREDIT = '© OpenMapTiles Data from OpenStreetMap'; // OpenFreeMap の名前は任意（診断画面には載せている）
const FONT = ['Noto Sans Regular'];
const name = ['coalesce', ['get', 'name:ja'], ['get', 'name']];
const width = (...stops) => ['interpolate', ['exponential', 1.4], ['zoom'], ...stops];
// 建物の高さ（m）。縮小すると低くし、消えるときに急に変わらないようにする
const rise = (key) => ['interpolate', ['linear'], ['zoom'], 14.3, 0, 15.2, ['coalesce', ['get', key], 0]];
const is = (...classes) => ['match', ['get', 'class'], classes, true, false];

export const THEMES = {
  dark: { name: '暗い', land: '#11151b', park: '#15221c', water: '#17304a', building: '#1a2028', tower: '#33404f', rail: '#6b5a78', small: '#343e4b', middle: '#4f5c6c', large: '#8a7440', highway: '#3f7d5c', edge: '#08233f', route: '#3fa2ff', major: '#e3e8ee', minor: '#aeb7c2', halo: '#0c0f14' },
  dusk: { name: '中間', land: '#3a4757', park: '#3c5a4d', water: '#2f6590', building: '#455467', tower: '#62758c', rail: '#a893b8', small: '#66768a', middle: '#8495a9', large: '#c9a653', highway: '#5cb287', edge: '#0b2a4a', route: '#5cb8ff', major: '#ffffff', minor: '#dde5ee', halo: '#27313d' },
  light: { name: '明るい', land: '#e9ecef', park: '#cbe5c6', water: '#a3cdee', building: '#d9dde2', tower: '#dfe4ea', rail: '#a596b3', small: '#ffffff', middle: '#ffffff', large: '#f7cf6b', highway: '#7cc79d', edge: '#ffffff', route: '#1668d8', major: '#1d2530', minor: '#4b5663', halo: '#ffffff' },
};

export const MARKS = ['signal', 'store', 'fuel'].flatMap((id) => [id, `${id}-name`]); // 広げた地図だけに出す層

export function mapStyle(source, glyphs, theme = 'dark') {
  const c = THEMES[theme];
  const text = (color, size) => ({ paint: { 'text-color': color, 'text-halo-color': c.halo, 'text-halo-width': 1.6 }, size });
  const layer = (id, type, from, rest) => ({ id, type, source: 'map', 'source-layer': from, ...rest });
  const road = (id, classes, color, w) => layer(id, 'line', 'transportation', {
    filter: is(...classes), layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': w },
  });
  const label = (id, from, { paint, size }, rest) => layer(id, 'symbol', from, {
    ...rest, paint, layout: { 'text-field': name, 'text-font': FONT, 'text-size': size, ...rest.layout },
  });
  const major = text(c.major, 12), minor = text(c.minor, 11);
  // 信号と店の印。文字の有無は整数の縮尺でしか切り替えられないので、名前のある層を分ける。from: 印だけ、named: 名前つきにする縮尺
  const mark = (id, from, named, rest) => {
    const make = (name, zoom, layout) => ({ id: name, type: 'symbol', ...rest, ...zoom, paint: minor.paint, layout: { visibility: 'none', 'icon-image': id, 'icon-size': ['interpolate', ['linear'], ['zoom'], 15, 0.65, 17, 1], 'icon-padding': 6, ...layout } });
    return [make(id, { minzoom: from, maxzoom: named }, {}),
      make(`${id}-name`, { minzoom: named }, { 'text-field': name, 'text-font': FONT, 'text-size': 11, 'text-anchor': 'top', 'text-offset': [0, 0.75], 'text-optional': true })];
  };
  const shop = (subclass) => ({ source: 'map', 'source-layer': 'poi', filter: ['==', ['get', 'subclass'], subclass] });
  return {
    version: 8, glyphs, light: { intensity: 0.25 }, sources: { map: source, route: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } }, signals: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } } },
    layers: [
      { id: 'land', type: 'background', paint: { 'background-color': c.land } },
      layer('park', 'fill', 'landcover', { filter: is('wood', 'grass'), paint: { 'fill-color': c.park } }),
      layer('water', 'fill', 'water', { paint: { 'fill-color': c.water } }),
      layer('river', 'line', 'waterway', { paint: { 'line-color': c.water, 'line-width': 1.5 } }),
      layer('building', 'fill', 'building', { minzoom: 15, paint: { 'fill-color': c.building } }),
      road('rail', ['rail'], c.rail, width(12, 0.8, 17, 2.5)),
      road('small', ['minor', 'service'], c.small, width(13, 0.8, 16, 4, 18, 12)),
      road('middle', ['secondary', 'tertiary'], c.middle, width(11, 0.8, 14, 2.5, 16, 7, 18, 18)),
      road('large', ['trunk', 'primary'], c.large, width(9, 0.8, 14, 3.2, 16, 9, 18, 22)),
      road('highway', ['motorway'], c.highway, width(8, 1, 14, 4, 16, 10, 18, 24)),
      // 立体の建物は、地図を傾けたときだけ出す（live-map.js）。ルートと文字は、建物に隠れないよう後に描く
      layer('tower', 'fill-extrusion', 'building', { minzoom: 14.3, filter: ['!=', ['get', 'hide_3d'], true], layout: { visibility: 'none' },
        paint: { 'fill-extrusion-color': c.tower, 'fill-extrusion-height': rise('render_height'), 'fill-extrusion-base': rise('render_min_height'), 'fill-extrusion-opacity': 0.82 } }),
      { id: 'route-edge', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': c.edge, 'line-width': width(9, 6, 14, 10, 18, 26) } },
      { id: 'route', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': c.route, 'line-width': width(9, 3.5, 14, 6.5, 18, 18) } },
      ...mark('store', 15, 15.7, shop('convenience')), // 重なったときは、後の層を優先して出す
      ...mark('fuel', 14, 15.4, shop('fuel')),
      label('road-name', 'transportation_name', minor, { minzoom: 14, layout: { 'symbol-placement': 'line', 'symbol-spacing': 320 } }),
      ...mark('signal', 15, 15.4, { source: 'signals' }),
      label('station', 'poi', major, { minzoom: 13, filter: ['==', ['get', 'class'], 'railway'] }),
      label('town', 'place', minor, { filter: is('suburb', 'quarter', 'neighbourhood', 'village'), maxzoom: 16 }),
      label('city', 'place', major, { filter: is('city', 'town'), maxzoom: 14 }),
    ],
  };
}
