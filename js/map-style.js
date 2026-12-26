// メーターに合わせた暗い地図の配色。データは OpenFreeMap（OpenMapTiles 形式）
export const CREDIT = 'OpenFreeMap © OpenMapTiles Data from OpenStreetMap';
const FONT = ['Noto Sans Regular'];
const name = ['coalesce', ['get', 'name:ja'], ['get', 'name']];
const width = (...stops) => ['interpolate', ['exponential', 1.4], ['zoom'], ...stops];
const is = (...classes) => ['match', ['get', 'class'], classes, true, false];
const text = (color, size) => ({ paint: { 'text-color': color, 'text-halo-color': '#0c0f14', 'text-halo-width': 1.6 }, size });

export function mapStyle(source, glyphs) {
  const layer = (id, type, from, rest) => ({ id, type, source: 'map', 'source-layer': from, ...rest });
  const road = (id, classes, color, w) => layer(id, 'line', 'transportation', {
    filter: is(...classes), layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': w },
  });
  const label = (id, from, { paint, size }, rest) => layer(id, 'symbol', from, {
    ...rest, paint, layout: { 'text-field': name, 'text-font': FONT, 'text-size': size, ...rest.layout },
  });
  const major = text('#e3e8ee', 12), minor = text('#aeb7c2', 11);
  return {
    version: 8, glyphs, sources: { map: source, route: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } } },
    layers: [
      { id: 'land', type: 'background', paint: { 'background-color': '#11151b' } },
      layer('park', 'fill', 'landcover', { filter: is('wood', 'grass'), paint: { 'fill-color': '#15221c' } }),
      layer('water', 'fill', 'water', { paint: { 'fill-color': '#17304a' } }),
      layer('river', 'line', 'waterway', { paint: { 'line-color': '#17304a', 'line-width': 1.5 } }),
      layer('building', 'fill', 'building', { minzoom: 15, paint: { 'fill-color': '#1a2028' } }),
      road('rail', ['rail'], '#6b5a78', width(12, 0.8, 17, 2.5)),
      road('small', ['minor', 'service'], '#343e4b', width(13, 0.8, 16, 4, 18, 12)),
      road('middle', ['secondary', 'tertiary'], '#4f5c6c', width(11, 0.8, 14, 2.5, 16, 7, 18, 18)),
      road('large', ['trunk', 'primary'], '#8a7440', width(9, 0.8, 14, 3.2, 16, 9, 18, 22)),
      road('highway', ['motorway'], '#3f7d5c', width(8, 1, 14, 4, 16, 10, 18, 24)),
      { id: 'route-edge', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#08233f', 'line-width': width(9, 6, 14, 10, 18, 26) } },
      { id: 'route', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#3fa2ff', 'line-width': width(9, 3.5, 14, 6.5, 18, 18) } },
      label('road-name', 'transportation_name', minor, { minzoom: 14, layout: { 'symbol-placement': 'line', 'symbol-spacing': 320 } }),
      label('station', 'poi', major, { minzoom: 13, filter: ['==', ['get', 'class'], 'railway'] }),
      label('town', 'place', minor, { filter: is('suburb', 'quarter', 'neighbourhood', 'village'), maxzoom: 16 }),
      label('city', 'place', major, { filter: is('city', 'town'), maxzoom: 14 }),
    ],
  };
}
