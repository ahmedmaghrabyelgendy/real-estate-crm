// Interactive map: property pins + POI markers (Leaflet + OpenStreetMap).
const map = L.map('map').setView([30.0444, 31.2357], 11);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19, attribution: '&copy; OpenStreetMap contributors',
}).addTo(map);

let pinLayer = L.layerGroup().addTo(map);
let poiLayer = L.layerGroup().addTo(map);

async function loadMap() {
  const b = map.getBounds();
  const qs = new URLSearchParams({
    min_lat: b.getSouth(), max_lat: b.getNorth(),
    min_lng: b.getWest(), max_lng: b.getEast(),
  });
  const type = document.getElementById('mType').value;
  const purpose = document.getElementById('mPurpose').value;
  if (type) qs.set('type', type);
  if (purpose) qs.set('purpose', purpose);
  const pins = await (await fetch('/api/map/properties?' + qs)).json();
  pinLayer.clearLayers();
  (pins.pins || []).forEach((p) => {
    const m = L.marker([p.latitude, p.longitude]).addTo(pinLayer);
    m.bindPopup(`<strong>${p.title}</strong><br>${Math.round(p.price_cents / 100).toLocaleString('en-US')} جنيه<br>
      <a href="/?detail=${p.id}" onclick="event.preventDefault(); window.location='/'">عرض التفاصيل</a>`);
  });
  // POIs
  const kind = document.getElementById('mPoiKind').value;
  const pq = new URLSearchParams();
  if (kind) pq.set('kind', kind);
  const pois = await (await fetch('/api/pois?' + pq)).json();
  poiLayer.clearLayers();
  const icons = { school: '🏫', hospital: '🏥', mall: '🛍️', metro: '🚇', park: '🌳' };
  (pois.pois || []).forEach((poi) => {
    const m = L.marker([poi.latitude, poi.longitude], {
      icon: L.divIcon({ html: `<span style="font-size:22px">${icons[poi.kind] || '📍'}</span>`, className: '' }),
    }).addTo(poiLayer);
    m.bindPopup(`<strong>${poi.name}</strong><br>${poi.kind} — ${poi.city}`);
  });
}

map.on('moveend', () => {});
loadMap();
