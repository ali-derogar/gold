export function mapShareUrl(latitude: number, longitude: number) {
  const lat = Number(latitude.toFixed(6));
  const lon = Number(longitude.toFixed(6));
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=17/${lat}/${lon}`;
}

export function mapEmbedUrl(latitude: number, longitude: number) {
  const lat = Number(latitude.toFixed(6));
  const lon = Number(longitude.toFixed(6));
  const west = Math.max(-180, lon - 0.012);
  const east = Math.min(180, lon + 0.012);
  const south = Math.max(-85.0511, lat - 0.008);
  const north = Math.min(85.0511, lat + 0.008);
  const query = new URLSearchParams({
    bbox: `${west},${south},${east},${north}`,
    layer: 'mapnik',
    marker: `${lat},${lon}`,
  });
  return `https://www.openstreetmap.org/export/embed.html?${query}`;
}
