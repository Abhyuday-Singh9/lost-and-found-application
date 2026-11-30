// Pure geo helpers (no DB). Used to build a cheap bounding-box prefilter that can use idx_items_geo.
function bboxForRadius(lat, lng, radiusKm) {
  const dLat = radiusKm / 111.32;
  const cosLat = Math.max(Math.cos((lat * Math.PI) / 180), 0.01);
  const dLng = radiusKm / (111.32 * cosLat);
  const box = {
    minLat: Math.max(-90, lat - dLat),
    maxLat: Math.min(90, lat + dLat),
    minLng: lng - dLng,
    maxLng: lng + dLng,
    crossesAntimeridian: false,
  };
  if (box.minLng < -180 || box.maxLng > 180) {
    box.crossesAntimeridian = true; // skip the longitude prefilter; haversine still filters exactly
  }
  return box;
}

module.exports = { bboxForRadius };
