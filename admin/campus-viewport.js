// WGS84 envelope of the campus boundary (OpenStreetMap way 246285594).
const campusEnvelope = {west: 108.9128638, south: 34.1757776, east: 108.9234227, north: 34.182562};
const marginMeters = 1000;
const metersPerDegree = 111320;
const latMargin = marginMeters / metersPerDegree;
const lonMargin = latMargin / Math.cos(campusEnvelope.north * Math.PI / 180);

// A rectangular viewing area, separate from the walking graph and service coverage.
export const campusViewport = Object.freeze({
  west: campusEnvelope.west - lonMargin,
  south: campusEnvelope.south - latMargin,
  east: campusEnvelope.east + lonMargin,
  north: campusEnvelope.north + latMargin
});

export function campusLeafletBounds(L) {
  const {south, west, north, east} = campusViewport;
  return L.latLngBounds([south, west], [north, east]);
}

export function constrainCampusZoom(map, bounds) {
  const update = () => {
    const {x, y} = map.getSize();
    if (x <= 0 || y <= 0) return;
    // "Inside" computes the zoom at which the map viewport fits inside these bounds.
    const minZoom = Math.min(map.getMaxZoom(), map.getBoundsZoom(bounds, true));
    if (!Number.isFinite(minZoom)) return;
    if (map.getZoom() < minZoom) map.setZoom(minZoom, {animate:false});
    map.setMinZoom(minZoom);
  };
  map.on('resize', update);
  update();
}
