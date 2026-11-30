// Real-estate platform with broker CRM: Express + SQLite (node:sqlite).
// Money is integer cents; prices in query params are EGP. Server time is
// the source of truth for timestamps.
const express = require('express');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { openDb } = require('./db');
const { hashPassword, checkPassword, createSession, getSessionUser, destroySession, tokenFromReq } = require('./auth');
const { haversineKm } = require('./geo');
const { uploadPhoto, makeThumbnail, publicUrl } = require('./media');
const { seed, SEED_LINE } = require('./seed');

const app = express();
const PORT = process.env.PORT || 3000;
const db = openDb();
seed(db);

app.use(express.json({ limit: '1mb' }));
// Static frontend + uploaded photos. (A past project shipped without this
// line and loaded no CSS/JS at all — never again.)
app.use(express.static(path.join(__dirname, '..', 'public')));
app.use('/uploads', express.static(path.join(__dirname, '..', 'uploads')));

// ---------- helpers ----------
function thumbUrl(url) {
  if (typeof url === 'string' && url.startsWith('/uploads/')) {
    const ext = path.extname(url);
    return url.slice(0, -ext.length) + '-thumb.jpg';
  }
  return url; // remote cover (picsum): thumbnail is the same URL
}

function requireAuth(req, res, next) {
  const user = getSessionUser(db, tokenFromReq(req));
  if (!user) return res.status(401).json({ error: 'unauthorized' });
  req.user = user;
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'forbidden' });
    next();
  };
}

function brokerOf(userId) {
  return db.prepare('SELECT * FROM brokers WHERE user_id = ?').get(userId) || null;
}

function propertyPublicRow(p) {
  return {
    id: p.id, broker_id: p.broker_id, title: p.title, type: p.type, purpose: p.purpose,
    city: p.city, area: p.area, price_cents: p.price_cents, area_sqm: p.area_sqm,
    bedrooms: p.bedrooms, bathrooms: p.bathrooms, floor: p.floor,
    latitude: p.latitude, longitude: p.longitude, description: p.description,
    status: p.status, featured: p.featured, views: p.views, created_at: p.created_at,
    cover: p.cover_url ? thumbUrl(p.cover_url) : null,
  };
}

// Pipeline order: a lead may only move forward (or to closed_lost).
const NEXT_STAGES = {
  new: ['contacted', 'closed_lost'],
  contacted: ['viewing', 'closed_lost'],
  viewing: ['negotiating', 'closed_lost'],
  negotiating: ['closed_won', 'closed_lost'],
  closed_won: [],
  closed_lost: [],
};

function addLeadActivity(leadId, kind, text) {
  db.prepare('INSERT INTO lead_activities (lead_id, kind, text, created_at) VALUES (?, ?, ?, ?)')
    .run(leadId, kind, text, new Date().toISOString());
}

// ---------- auth ----------
app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: 'username and password required' });
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!user || !checkPassword(password, user.password_hash)) {
    return res.status(401).json({ error: 'invalid credentials' });
  }
  const token = createSession(db, user.id);
  res.cookie('session', token, { httpOnly: true, path: '/', maxAge: 7 * 24 * 60 * 60 * 1000 });
  res.json({ user: { id: user.id, name: user.name, username: user.username, role: user.role } });
});

app.post('/api/auth/logout', requireAuth, (req, res) => {
  destroySession(db, tokenFromReq(req));
  res.clearCookie('session', { path: '/' });
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  const u = req.user;
  res.json({ user: { id: u.id, name: u.name, username: u.username, role: u.role } });
});

app.get('/api/health', (req, res) => res.json({ ok: true }));

// ---------- public: properties ----------
app.get('/api/properties', (req, res) => {
  const q = req.query;
  const page = Math.max(1, parseInt(q.page, 10) || 1);
  const limit = Math.min(50, Math.max(1, parseInt(q.limit, 10) || 12));
  const where = ['1=1'];
  const params = [];
  if (q.city) { where.push('p.city = ?'); params.push(q.city); }
  if (q.area) { where.push('p.area = ?'); params.push(q.area); }
  if (q.type) { where.push('p.type = ?'); params.push(q.type); }
  if (q.purpose) { where.push('p.purpose = ?'); params.push(q.purpose); }
  if (q.status) { where.push('p.status = ?'); params.push(q.status); }
  if (q.min_price) { where.push('p.price_cents >= ?'); params.push(Math.round(Number(q.min_price)) * 100); }
  if (q.max_price) { where.push('p.price_cents <= ?'); params.push(Math.round(Number(q.max_price)) * 100); }
  if (q.min_bedrooms) { where.push('p.bedrooms >= ?'); params.push(Number(q.min_bedrooms)); }
  if (q.min_area) { where.push('p.area_sqm >= ?'); params.push(Number(q.min_area)); }
  if (q.features) {
    const feats = String(q.features).split(',').map((s) => s.trim()).filter(Boolean);
    if (feats.length) {
      where.push(`p.id IN (SELECT property_id FROM property_features WHERE feature IN (${feats.map(() => '?').join(',')}) GROUP BY property_id HAVING COUNT(DISTINCT feature) = ${feats.length})`);
      params.push(...feats);
    }
  }
  const sorts = {
    newest: 'p.created_at DESC, p.id DESC',
    price_asc: 'p.price_cents ASC',
    price_desc: 'p.price_cents DESC',
    area_desc: 'p.area_sqm DESC',
  };
  const order = sorts[q.sort] || sorts.newest;
  const total = db.prepare(
    `SELECT COUNT(*) c FROM properties p WHERE ${where.join(' AND ')}`
  ).get(...params).c;
  const rows = db.prepare(
    `SELECT p.*, (SELECT url FROM property_media m WHERE m.property_id = p.id AND m.is_cover = 1 ORDER BY m.sort_order LIMIT 1) AS cover_url
     FROM properties p WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ? OFFSET ?`
  ).all(...params, limit, (page - 1) * limit);
  res.json({ properties: rows.map(propertyPublicRow), total, page, pages: Math.max(1, Math.ceil(total / limit)), limit });
});

app.get('/api/properties/:id', (req, res) => {
  const id = Number(req.params.id);
  const p = db.prepare('SELECT * FROM properties WHERE id = ?').get(id);
  if (!p) return res.status(404).json({ error: 'not found' });
  db.prepare('UPDATE properties SET views = views + 1 WHERE id = ?').run(id);
  p.views += 1;
  const media = db.prepare(
    'SELECT * FROM property_media WHERE property_id = ? ORDER BY sort_order'
  ).all(id).map((m) => ({ ...m, thumb: m.kind === 'photo' ? thumbUrl(m.url) : null }));
  const features = db.prepare(
    'SELECT feature FROM property_features WHERE property_id = ?'
  ).all(id).map((r) => r.feature);
  const broker = db.prepare(
    'SELECT b.*, u.name AS broker_name FROM brokers b JOIN users u ON u.id = b.user_id WHERE b.id = ?'
  ).get(p.broker_id);
  // Nearby POIs within 2km, grouped by kind.
  const pois = db.prepare('SELECT * FROM pois').all()
    .map((poi) => ({ ...poi, distance_km: haversineKm(p.latitude, p.longitude, poi.latitude, poi.longitude) }))
    .filter((poi) => poi.distance_km <= 2)
    .sort((a, b) => a.distance_km - b.distance_km)
    .map((poi) => ({ ...poi, distance_km: Math.round(poi.distance_km * 100) / 100 }));
  const nearby = {};
  pois.forEach((poi) => { (nearby[poi.kind] = nearby[poi.kind] || []).push(poi); });
  res.json({ property: propertyPublicRow({ ...p, cover_url: (media.find((m) => m.is_cover) || {}).url || null }), media, features, broker, nearby_pois: nearby });
});

app.get('/api/map/properties', (req, res) => {
  const q = req.query;
  const minLat = Number(q.min_lat), maxLat = Number(q.max_lat);
  const minLng = Number(q.min_lng), maxLng = Number(q.max_lng);
  if ([minLat, maxLat, minLng, maxLng].some((v) => Number.isNaN(v))) {
    return res.status(400).json({ error: 'bounding box required: min_lat, max_lat, min_lng, max_lng' });
  }
  const where = ['p.latitude BETWEEN ? AND ?', 'p.longitude BETWEEN ? AND ?'];
  const params = [Math.min(minLat, maxLat), Math.max(minLat, maxLat), Math.min(minLng, maxLng), Math.max(minLng, maxLng)];
  if (q.type) { where.push('p.type = ?'); params.push(q.type); }
  if (q.purpose) { where.push('p.purpose = ?'); params.push(q.purpose); }
  if (q.status) { where.push('p.status = ?'); params.push(q.status); }
  const rows = db.prepare(
    `SELECT p.id, p.title, p.price_cents, p.latitude, p.longitude, p.type, p.purpose,
            (SELECT url FROM property_media m WHERE m.property_id = p.id AND m.is_cover = 1 ORDER BY m.sort_order LIMIT 1) AS cover_url
     FROM properties p WHERE ${where.join(' AND ')} LIMIT 200`
  ).all(...params);
  res.json({ pins: rows.map((r) => ({ ...r, cover: r.cover_url ? thumbUrl(r.cover_url) : null })) });
});

app.get('/api/pois', (req, res) => {
  const q = req.query;
  const where = ['1=1'];
  const params = [];
  if (q.city) { where.push('city = ?'); params.push(q.city); }
  if (q.kind) { where.push('kind = ?'); params.push(q.kind); }
  res.json({ pois: db.prepare(`SELECT * FROM pois WHERE ${where.join(' AND ')} ORDER BY name`).all(...params) });
});

// ---------- client: saved searches + inquiry ----------
app.post('/api/saved-searches', requireAuth, requireRole('client'), (req, res) => {
  const { name, filters } = req.body || {};
  if (!name || typeof filters !== 'object' || filters === null) {
    return res.status(400).json({ error: 'name and filters required' });
  }
  const id = db.prepare(
    'INSERT INTO saved_searches (user_id, name, filters_json, created_at) VALUES (?, ?, ?, ?)'
  ).run(req.user.id, name, JSON.stringify(filters), new Date().toISOString()).lastInsertRowid;
  res.status(201).json({ id, name, filters });
});

app.get('/api/saved-searches', requireAuth, requireRole('client'), (req, res) => {
  const rows = db.prepare('SELECT * FROM saved_searches WHERE user_id = ? ORDER BY id DESC').all(req.user.id);
  res.json({ searches: rows.map((r) => ({ ...r, filters: JSON.parse(r.filters_json) })) });
});

app.delete('/api/saved-searches/:id', requireAuth, requireRole('client'), (req, res) => {
  const row = db.prepare('SELECT * FROM saved_searches WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'not found' });
  if (row.user_id !== req.user.id) return res.status(403).json({ error: 'forbidden' });
  db.prepare('DELETE FROM saved_searches WHERE id = ?').run(row.id);
  res.json({ ok: true });
});

app.post('/api/properties/:id/lead', requireAuth, (req, res) => {
  const prop = db.prepare('SELECT * FROM properties WHERE id = ?').get(Number(req.params.id));
  if (!prop) return res.status(404).json({ error: 'property not found' });
  const { name, phone, email, notes } = req.body || {};
  if (!name || !phone) return res.status(400).json({ error: 'name and phone required' });
  const now = new Date().toISOString();
  const id = db.prepare(
    `INSERT INTO leads (property_id, broker_id, client_user_id, client_name, client_phone,
     client_email, source, stage, notes, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'website', 'new', ?, ?, ?)`
  ).run(prop.id, prop.broker_id, req.user.id, name, phone, email || '', notes || '', now, now).lastInsertRowid;
  addLeadActivity(id, 'note', 'عميل جديد أبدى اهتمامه بالعقار من الموقع.');
  res.status(201).json({ id, stage: 'new' });
});

// ---------- messaging (shared: clients + brokers) ----------
app.post('/api/messages', requireAuth, (req, res) => {
  const { to_user_id, to_username, property_id, text } = req.body || {};
  if (!text || !String(text).trim()) return res.status(400).json({ error: 'text required' });
  let to = null;
  if (to_user_id) to = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(to_user_id));
  else if (to_username) to = db.prepare('SELECT * FROM users WHERE username = ?').get(String(to_username).trim());
  if (!to) return res.status(404).json({ error: 'recipient not found' });
  if (to.id === req.user.id) return res.status(400).json({ error: 'cannot message yourself' });
  const me = req.user;
  if (me.role === 'client') {
    // A client may only message the broker of a property they inquired about.
    if (!property_id) return res.status(403).json({ error: 'property_id required for client messages' });
    const lead = db.prepare(
      'SELECT * FROM leads WHERE property_id = ? AND client_user_id = ?'
    ).get(Number(property_id), me.id);
    if (!lead) return res.status(403).json({ error: 'no inquiry for this property' });
    const prop = db.prepare('SELECT * FROM properties WHERE id = ?').get(Number(property_id));
    const broker = db.prepare('SELECT * FROM brokers WHERE id = ?').get(prop.broker_id);
    if (broker.user_id !== to.id) return res.status(403).json({ error: 'not the broker of this property' });
  } else if (me.role === 'broker') {
    if (to.role === 'client') {
      // Broker replying to a client: a lead must link them.
      const myBroker = brokerOf(me.id);
      const lead = db.prepare(
        'SELECT * FROM leads WHERE broker_id = ? AND client_user_id = ?'
      ).get(myBroker.id, to.id);
      if (!lead) return res.status(403).json({ error: 'no lead links you to this client' });
    }
    // Broker → broker is always allowed.
  }
  // Admin may message anyone.
  const id = db.prepare(
    'INSERT INTO messages (from_user_id, to_user_id, property_id, text, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(me.id, to.id, property_id ? Number(property_id) : null, String(text).trim(), new Date().toISOString()).lastInsertRowid;
  res.status(201).json({ id });
});

app.get('/api/messages', requireAuth, (req, res) => {
  const rows = db.prepare(
    `SELECT m.*, uf.name AS from_name, ut.name AS to_name
     FROM messages m
     JOIN users uf ON uf.id = m.from_user_id
     JOIN users ut ON ut.id = m.to_user_id
     WHERE m.from_user_id = ? OR m.to_user_id = ?
     ORDER BY m.id DESC LIMIT 100`
  ).all(req.user.id, req.user.id);
  res.json({ messages: rows });
});

app.patch('/api/messages/:id/read', requireAuth, (req, res) => {
  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'not found' });
  if (row.to_user_id !== req.user.id) return res.status(403).json({ error: 'forbidden' });
  db.prepare('UPDATE messages SET read = 1 WHERE id = ?').run(row.id);
  res.json({ ok: true });
});

// ---------- broker: properties ----------
function ownProperty(req, res, id) {
  const broker = brokerOf(req.user.id);
  if (!broker) return null;
  const prop = db.prepare('SELECT * FROM properties WHERE id = ?').get(id);
  if (!prop) { res.status(404).json({ error: 'not found' }); return null; }
  if (prop.broker_id !== broker.id) { res.status(403).json({ error: 'forbidden' }); return null; }
  return prop;
}

app.get('/api/broker/properties', requireAuth, requireRole('broker'), (req, res) => {
  const broker = brokerOf(req.user.id);
  const rows = db.prepare(
    `SELECT p.*, (SELECT url FROM property_media m WHERE m.property_id = p.id AND m.is_cover = 1 ORDER BY m.sort_order LIMIT 1) AS cover_url
     FROM properties p WHERE p.broker_id = ? ORDER BY p.id DESC`
  ).all(broker.id);
  res.json({ properties: rows.map(propertyPublicRow) });
});

app.post('/api/broker/properties', requireAuth, requireRole('broker'), (req, res) => {
  const broker = brokerOf(req.user.id);
  const b = req.body || {};
  const types = ['apartment', 'villa', 'office', 'land', 'shop'];
  const purposes = ['sale', 'rent'];
  if (!b.title || !types.includes(b.type) || !purposes.includes(b.purpose) ||
      !b.city || !b.area || b.price == null || Number.isNaN(Number(b.latitude)) || Number.isNaN(Number(b.longitude))) {
    return res.status(400).json({ error: 'title, type, purpose, city, area, price, latitude, longitude required' });
  }
  const now = new Date().toISOString();
  const id = db.prepare(
    `INSERT INTO properties (broker_id, title, type, purpose, city, area, price_cents, area_sqm,
     bedrooms, bathrooms, floor, latitude, longitude, description, status, featured, views, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'available', ?, 0, ?)`
  ).run(broker.id, b.title, b.type, b.purpose, b.city, b.area, Math.round(Number(b.price)) * 100,
    Number(b.area_sqm) || 0, Number(b.bedrooms) || 0, Number(b.bathrooms) || 0, Number(b.floor) || 0,
    Number(b.latitude), Number(b.longitude), b.description || '', b.featured ? 1 : 0, now).lastInsertRowid;
  if (Array.isArray(b.features)) {
    const ins = db.prepare('INSERT INTO property_features (property_id, feature) VALUES (?, ?)');
    b.features.forEach((f) => ins.run(id, String(f)));
  }
  res.status(201).json({ id });
});

app.patch('/api/broker/properties/:id', requireAuth, requireRole('broker'), (req, res) => {
  const prop = ownProperty(req, res, Number(req.params.id));
  if (!prop) return;
  const b = req.body || {};
  const fields = [];
  const params = [];
  const allowed = ['title', 'type', 'purpose', 'city', 'area', 'area_sqm', 'bedrooms', 'bathrooms', 'floor', 'latitude', 'longitude', 'description', 'status', 'featured'];
  allowed.forEach((f) => {
    if (b[f] !== undefined) {
      if (f === 'price') return;
      fields.push(`${f} = ?`);
      params.push(f === 'featured' ? (b[f] ? 1 : 0) : b[f]);
    }
  });
  if (b.price != null) { fields.push('price_cents = ?'); params.push(Math.round(Number(b.price)) * 100); }
  if (fields.length) {
    params.push(prop.id);
    db.prepare(`UPDATE properties SET ${fields.join(', ')} WHERE id = ?`).run(...params);
  }
  if (Array.isArray(b.features)) {
    db.prepare('DELETE FROM property_features WHERE property_id = ?').run(prop.id);
    const ins = db.prepare('INSERT INTO property_features (property_id, feature) VALUES (?, ?)');
    b.features.forEach((f) => ins.run(prop.id, String(f)));
  }
  res.json({ ok: true });
});

app.delete('/api/broker/properties/:id', requireAuth, requireRole('broker'), (req, res) => {
  const prop = ownProperty(req, res, Number(req.params.id));
  if (!prop) return;
  db.prepare('DELETE FROM property_media WHERE property_id = ?').run(prop.id);
  db.prepare('DELETE FROM property_features WHERE property_id = ?').run(prop.id);
  db.prepare('DELETE FROM properties WHERE id = ?').run(prop.id);
  res.json({ ok: true });
});

// Photo upload: multer errors are mapped to HTTP codes below.
app.post('/api/broker/properties/:id/media', requireAuth, requireRole('broker'), (req, res) => {
  const prop = ownProperty(req, res, Number(req.params.id));
  if (!prop) return;
  uploadPhoto(req, res, async (err) => {
    if (err) {
      if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ error: 'photo exceeds 5MB' });
      }
      if (err.message === 'NOT_AN_IMAGE') return res.status(400).json({ error: 'only image files allowed' });
      return res.status(400).json({ error: err.message });
    }
    if (!req.file) return res.status(400).json({ error: 'photo file required (field: photo)' });
    try {
      const thumbPath = await makeThumbnail(req.file.path);
      const hasCover = db.prepare(
        'SELECT COUNT(*) c FROM property_media WHERE property_id = ? AND is_cover = 1'
      ).get(prop.id).c;
      const url = publicUrl(req.file.path);
      const id = db.prepare(
        'INSERT INTO property_media (property_id, kind, url, is_cover, sort_order) VALUES (?, ?, ?, ?, ?)'
      ).run(prop.id, 'photo', url, hasCover ? 0 : 1, Date.now()).lastInsertRowid;
      res.status(201).json({ id, url, thumb: publicUrl(thumbPath) });
    } catch (e) {
      res.status(500).json({ error: 'thumbnail generation failed' });
    }
  });
});

app.post('/api/broker/properties/:id/media-url', requireAuth, requireRole('broker'), (req, res) => {
  const prop = ownProperty(req, res, Number(req.params.id));
  if (!prop) return;
  const { url, kind } = req.body || {};
  if (!url || typeof url !== 'string' || !/^https?:\/\//.test(url)) {
    return res.status(400).json({ error: 'a valid http(s) url is required' });
  }
  if (kind !== 'video' && kind !== 'photo') return res.status(400).json({ error: 'kind must be video or photo' });
  const id = db.prepare(
    'INSERT INTO property_media (property_id, kind, url, is_cover, sort_order) VALUES (?, ?, ?, 0, ?)'
  ).run(prop.id, kind, url, Date.now()).lastInsertRowid;
  res.status(201).json({ id, url });
});

app.delete('/api/broker/properties/:id/media/:mediaId', requireAuth, requireRole('broker'), (req, res) => {
  const prop = ownProperty(req, res, Number(req.params.id));
  if (!prop) return;
  const row = db.prepare('SELECT * FROM property_media WHERE id = ? AND property_id = ?')
    .get(Number(req.params.mediaId), prop.id);
  if (!row) return res.status(404).json({ error: 'not found' });
  db.prepare('DELETE FROM property_media WHERE id = ?').run(row.id);
  res.json({ ok: true });
});

// ---------- broker: leads ----------
app.get('/api/broker/leads', requireAuth, requireRole('broker'), (req, res) => {
  const broker = brokerOf(req.user.id);
  const where = ['l.broker_id = ?'];
  const params = [broker.id];
  if (req.query.stage) { where.push('l.stage = ?'); params.push(req.query.stage); }
  const rows = db.prepare(
    `SELECT l.*, p.title AS property_title FROM leads l
     JOIN properties p ON p.id = l.property_id
     WHERE ${where.join(' AND ')} ORDER BY l.id DESC`
  ).all(...params);
  res.json({ leads: rows });
});

app.get('/api/broker/leads/:id', requireAuth, requireRole('broker'), (req, res) => {
  const broker = brokerOf(req.user.id);
  const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(Number(req.params.id));
  if (!lead) return res.status(404).json({ error: 'not found' });
  if (lead.broker_id !== broker.id) return res.status(403).json({ error: 'forbidden' });
  const activities = db.prepare(
    'SELECT * FROM lead_activities WHERE lead_id = ? ORDER BY id ASC'
  ).all(lead.id);
  const prop = db.prepare('SELECT id, title FROM properties WHERE id = ?').get(lead.property_id);
  res.json({ lead, activities, property: prop });
});

app.patch('/api/broker/leads/:id/stage', requireAuth, requireRole('broker'), (req, res) => {
  const broker = brokerOf(req.user.id);
  const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(Number(req.params.id));
  if (!lead) return res.status(404).json({ error: 'not found' });
  if (lead.broker_id !== broker.id) return res.status(403).json({ error: 'forbidden' });
  const { stage } = req.body || {};
  if (!NEXT_STAGES[lead.stage].includes(stage)) {
    return res.status(400).json({ error: `invalid transition ${lead.stage} -> ${stage}` });
  }
  db.prepare('UPDATE leads SET stage = ?, updated_at = ? WHERE id = ?')
    .run(stage, new Date().toISOString(), lead.id);
  addLeadActivity(lead.id, 'stage', `انتقلت المرحلة من ${lead.stage} إلى ${stage}`);
  res.json({ ok: true, stage });
});

app.post('/api/broker/leads/:id/activities', requireAuth, requireRole('broker'), (req, res) => {
  const broker = brokerOf(req.user.id);
  const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(Number(req.params.id));
  if (!lead) return res.status(404).json({ error: 'not found' });
  if (lead.broker_id !== broker.id) return res.status(403).json({ error: 'forbidden' });
  const { kind, text } = req.body || {};
  if (!['call', 'meeting', 'note'].includes(kind) || !text) {
    return res.status(400).json({ error: 'kind (call/meeting/note) and text required' });
  }
  const id = db.prepare(
    'INSERT INTO lead_activities (lead_id, kind, text, created_at) VALUES (?, ?, ?, ?)'
  ).run(lead.id, kind, text, new Date().toISOString()).lastInsertRowid;
  res.status(201).json({ id });
});

app.get('/api/broker/pipeline', requireAuth, requireRole('broker'), (req, res) => {
  const broker = brokerOf(req.user.id);
  const rows = db.prepare(
    'SELECT stage, COUNT(*) c FROM leads WHERE broker_id = ? GROUP BY stage'
  ).all(broker.id);
  const counts = { new: 0, contacted: 0, viewing: 0, negotiating: 0, closed_won: 0, closed_lost: 0 };
  rows.forEach((r) => { counts[r.stage] = r.c; });
  res.json({ pipeline: counts });
});

// ---------- admin ----------
app.get('/api/admin/overview', requireAuth, requireRole('admin'), (req, res) => {
  const byStatus = db.prepare('SELECT status, COUNT(*) c FROM properties GROUP BY status').all();
  const byStage = db.prepare('SELECT stage, COUNT(*) c FROM leads GROUP BY stage').all();
  const topBrokers = db.prepare(
    `SELECT b.id, u.name, b.agency, COUNT(p.id) AS properties
     FROM brokers b JOIN users u ON u.id = b.user_id
     LEFT JOIN properties p ON p.broker_id = b.id
     GROUP BY b.id ORDER BY properties DESC LIMIT 5`
  ).all();
  const totalViews = db.prepare('SELECT COALESCE(SUM(views), 0) v FROM properties').get().v;
  res.json({
    properties_by_status: byStatus,
    leads_by_stage: byStage,
    top_brokers: topBrokers,
    total_views: totalViews,
    totals: {
      properties: db.prepare('SELECT COUNT(*) c FROM properties').get().c,
      leads: db.prepare('SELECT COUNT(*) c FROM leads').get().c,
      brokers: db.prepare('SELECT COUNT(*) c FROM brokers').get().c,
      users: db.prepare('SELECT COUNT(*) c FROM users').get().c,
    },
  });
});

app.get('/api/admin/users', requireAuth, requireRole('admin'), (req, res) => {
  res.json({ users: db.prepare('SELECT id, name, username, email, role, created_at FROM users ORDER BY id').all() });
});

app.post('/api/admin/users', requireAuth, requireRole('admin'), (req, res) => {
  const { name, username, email, password, role } = req.body || {};
  if (!name || !username || !email || !password || !['admin', 'broker', 'client'].includes(role)) {
    return res.status(400).json({ error: 'name, username, email, password and a valid role required' });
  }
  try {
    const id = db.prepare(
      'INSERT INTO users (name, username, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(name, username, email, hashPassword(password), role, new Date().toISOString()).lastInsertRowid;
    res.status(201).json({ id });
  } catch {
    res.status(409).json({ error: 'username or email already exists' });
  }
});

app.delete('/api/admin/users/:id', requireAuth, requireRole('admin'), (req, res) => {
  const id = Number(req.params.id);
  if (id === req.user.id) return res.status(400).json({ error: 'cannot delete yourself' });
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'not found' });
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
  res.json({ ok: true });
});

app.get('/api/admin/brokers', requireAuth, requireRole('admin'), (req, res) => {
  res.json({ brokers: db.prepare(
    'SELECT b.*, u.name, u.username FROM brokers b JOIN users u ON u.id = b.user_id ORDER BY b.id'
  ).all() });
});

app.post('/api/admin/brokers', requireAuth, requireRole('admin'), (req, res) => {
  const { user_id, agency, phone, license_no } = req.body || {};
  const user = db.prepare('SELECT * FROM users WHERE id = ? AND role = ?').get(Number(user_id), 'broker');
  if (!user) return res.status(400).json({ error: 'a broker-role user id is required' });
  const id = db.prepare(
    'INSERT INTO brokers (user_id, agency, phone, license_no, rating_avg) VALUES (?, ?, ?, ?, 0)'
  ).run(user.id, agency || '', phone || '', license_no || '').lastInsertRowid;
  res.status(201).json({ id });
});

app.patch('/api/admin/brokers/:id', requireAuth, requireRole('admin'), (req, res) => {
  const row = db.prepare('SELECT * FROM brokers WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'not found' });
  const b = req.body || {};
  db.prepare('UPDATE brokers SET agency = ?, phone = ?, license_no = ? WHERE id = ?')
    .run(b.agency ?? row.agency, b.phone ?? row.phone, b.license_no ?? row.license_no, row.id);
  res.json({ ok: true });
});

app.delete('/api/admin/brokers/:id', requireAuth, requireRole('admin'), (req, res) => {
  const row = db.prepare('SELECT * FROM brokers WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'not found' });
  const count = db.prepare('SELECT COUNT(*) c FROM properties WHERE broker_id = ?').get(row.id).c;
  if (count > 0) return res.status(400).json({ error: 'broker still has properties' });
  db.prepare('DELETE FROM brokers WHERE id = ?').run(row.id);
  res.json({ ok: true });
});

app.get('/api/admin/pois', requireAuth, requireRole('admin'), (req, res) => {
  res.json({ pois: db.prepare('SELECT * FROM pois ORDER BY id').all() });
});

app.post('/api/admin/pois', requireAuth, requireRole('admin'), (req, res) => {
  const { name, kind, latitude, longitude, city } = req.body || {};
  if (!name || !['school', 'hospital', 'mall', 'metro', 'park'].includes(kind) ||
      Number.isNaN(Number(latitude)) || Number.isNaN(Number(longitude)) || !city) {
    return res.status(400).json({ error: 'name, kind, latitude, longitude, city required' });
  }
  const id = db.prepare('INSERT INTO pois (name, kind, latitude, longitude, city) VALUES (?, ?, ?, ?, ?)')
    .run(name, kind, Number(latitude), Number(longitude), city).lastInsertRowid;
  res.status(201).json({ id });
});

app.patch('/api/admin/pois/:id', requireAuth, requireRole('admin'), (req, res) => {
  const row = db.prepare('SELECT * FROM pois WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'not found' });
  const b = req.body || {};
  db.prepare('UPDATE pois SET name = ?, kind = ?, latitude = ?, longitude = ?, city = ? WHERE id = ?')
    .run(b.name ?? row.name, b.kind ?? row.kind, b.latitude ?? row.latitude, b.longitude ?? row.longitude, b.city ?? row.city, row.id);
  res.json({ ok: true });
});

app.delete('/api/admin/pois/:id', requireAuth, requireRole('admin'), (req, res) => {
  const row = db.prepare('SELECT * FROM pois WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'not found' });
  db.prepare('DELETE FROM pois WHERE id = ?').run(row.id);
  res.json({ ok: true });
});

// ---------- pretty routes ----------
app.get('/map', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'map.html')));
app.get('/broker', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'broker.html')));
app.get('/manage', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'manage.html')));

app.listen(PORT, () => console.log(SEED_LINE));
