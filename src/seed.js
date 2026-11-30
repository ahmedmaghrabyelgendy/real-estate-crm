// Seed data: deterministic demo content (Cairo + Giza, 6 areas).
// Run once on first start; skipped if users already exist.
const { hashPassword } = require('./auth');

const SEED_LINE = 'Seeded 3 brokers, 12 properties, 8 POIs, 6 leads. Real estate running on http://localhost:3000 — manage: /manage';

const AREAS = {
  'المعادي': { city: 'القاهرة', lat: 30.0074, lng: 31.2093 },
  'مدينة نصر': { city: 'القاهرة', lat: 30.0567, lng: 31.3305 },
  'مصر الجديدة': { city: 'القاهرة', lat: 30.0912, lng: 31.3247 },
  'الزمالك': { city: 'القاهرة', lat: 30.0625, lng: 31.2190 },
  'الجيزة': { city: 'الجيزة', lat: 30.0131, lng: 31.2089 },
  'الشيخ زايد': { city: 'الجيزة', lat: 30.0197, lng: 30.9832 },
};

function seed(db) {
  const existing = db.prepare('SELECT COUNT(*) c FROM users').get().c;
  if (existing > 0) return false;
  const now = new Date().toISOString();

  const addUser = db.prepare(
    'INSERT INTO users (name, username, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  );
  const adminId = addUser.run('مدير النظام', 'admin', 'admin@estate.eg', hashPassword('1234'), 'admin', now).lastInsertRowid;
  const brokerUser1 = addUser.run('أحمد الوسيط', 'broker', 'broker@estate.eg', hashPassword('2222'), 'broker', now).lastInsertRowid;
  const brokerUser2 = addUser.run('محمد الوسيط', 'broker2', 'broker2@estate.eg', hashPassword('2222'), 'broker', now).lastInsertRowid;
  const brokerUser3 = addUser.run('علي الوسيط', 'broker3', 'broker3@estate.eg', hashPassword('2222'), 'broker', now).lastInsertRowid;
  const clientId = addUser.run('سارة أحمد', 'client', 'client@estate.eg', hashPassword('1111'), 'client', now).lastInsertRowid;

  const addBroker = db.prepare(
    'INSERT INTO brokers (user_id, agency, phone, license_no, rating_avg) VALUES (?, ?, ?, ?, ?)'
  );
  const broker1 = addBroker.run(brokerUser1, 'مكتب الصفا للعقارات', '01001112233', 'BR-1001', 4.6).lastInsertRowid;
  const broker2 = addBroker.run(brokerUser2, 'مكتب النجوم للعقارات', '01004445566', 'BR-1002', 4.3).lastInsertRowid;
  addBroker.run(brokerUser3, 'مكتب المستقبل للعقارات', '01007778899', 'BR-1003', 0);

  // [broker, title, type, purpose, area, priceEGP, sqm, beds, baths, floor, lat, lng, featured, features]
  const props = [
    [broker1, 'شقة فاخرة في المعادي', 'apartment', 'sale', 'المعادي', 4500000, 180, 3, 2, 5, 30.0074, 31.2093, 1, ['balcony', 'parking', 'elevator']],
    [broker1, 'فيلا مستقلة بالشيخ زايد', 'villa', 'sale', 'الشيخ زايد', 12000000, 420, 5, 4, 0, 30.0197, 30.9832, 1, ['pool', 'garden', 'parking']],
    [broker2, 'شقة للإيجار في مدينة نصر', 'apartment', 'rent', 'مدينة نصر', 15000, 120, 2, 1, 3, 30.0567, 31.3305, 0, ['elevator', 'parking']],
    [broker1, 'مكتب إداري في مصر الجديدة', 'office', 'rent', 'مصر الجديدة', 45000, 250, 0, 2, 2, 30.0912, 31.3247, 0, ['elevator', 'parking']],
    [broker2, 'شقة بالزمالك', 'apartment', 'sale', 'الزمالك', 8500000, 200, 3, 2, 2, 30.0625, 31.2190, 1, ['balcony', 'elevator']],
    [broker1, 'أرض سكنية بالجيزة', 'land', 'sale', 'الجيزة', 3200000, 600, 0, 0, 0, 30.0131, 31.2089, 0, []],
    [broker2, 'محل تجاري بالمعادي', 'shop', 'rent', 'المعادي', 25000, 90, 0, 1, 0, 30.0040, 31.2120, 0, []],
    [broker1, 'شقة مفروشة للإيجار بالزمالك', 'apartment', 'rent', 'الزمالك', 35000, 150, 2, 2, 7, 30.0640, 31.2200, 0, ['furnished', 'balcony', 'elevator']],
    [broker2, 'فيلا للإيجار بالشيخ زايد', 'villa', 'rent', 'الشيخ زايد', 40000, 380, 4, 3, 0, 30.0210, 30.9850, 0, ['pool', 'garden', 'furnished']],
    [broker1, 'شقة في مدينة نصر', 'apartment', 'sale', 'مدينة نصر', 2800000, 140, 3, 1, 4, 30.0580, 31.3320, 0, ['elevator']],
    [broker2, 'مكتب للبيع بمصر الجديدة', 'office', 'sale', 'مصر الجديدة', 6000000, 180, 0, 1, 1, 30.0930, 31.3260, 0, ['elevator', 'parking']],
    [broker1, 'شقة صغيرة بالجيزة', 'apartment', 'rent', 'الجيزة', 8000, 85, 1, 1, 1, 30.0110, 31.2070, 0, []],
  ];
  const addProp = db.prepare(
    `INSERT INTO properties (broker_id, title, type, purpose, city, area, price_cents, area_sqm,
     bedrooms, bathrooms, floor, latitude, longitude, description, status, featured, views, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'available', ?, 0, ?)`
  );
  const addMedia = db.prepare(
    'INSERT INTO property_media (property_id, kind, url, is_cover, sort_order) VALUES (?, ?, ?, ?, ?)'
  );
  const addFeature = db.prepare(
    'INSERT INTO property_features (property_id, feature) VALUES (?, ?)'
  );
  const propIds = [];
  props.forEach((p, i) => {
    const [br, title, type, purpose, area, priceEGP, sqm, beds, baths, floor, lat, lng, featured, features] = p;
    const id = addProp.run(br, title, type, purpose, AREAS[area].city, area, priceEGP * 100, sqm,
      beds, baths, floor, lat, lng, 'عقار مميز في موقع حيوي، تشطيب راقٍ وقريب من الخدمات.', featured, now).lastInsertRowid;
    propIds.push(id);
    // Cover + extra photos (picsum seeds; need internet for the images).
    addMedia.run(id, 'photo', `https://picsum.photos/seed/estate${i + 1}/800/600`, 1, 0);
    addMedia.run(id, 'photo', `https://picsum.photos/seed/estate${i + 1}b/800/600`, 0, 1);
    if (i % 3 === 0) addMedia.run(id, 'photo', `https://picsum.photos/seed/estate${i + 1}c/800/600`, 0, 2);
    // Two properties also carry a video (embed URL — no transcoding).
    if (i === 0) addMedia.run(id, 'video', 'https://www.youtube.com/embed/dQw4w9WgXcQ', 0, 3);
    if (i === 4) addMedia.run(id, 'video', 'https://www.youtube.com/embed/dQw4w9WgXcQ', 0, 3);
    features.forEach((f) => addFeature.run(id, f));
  });

  const addPoi = db.prepare(
    'INSERT INTO pois (name, kind, latitude, longitude, city) VALUES (?, ?, ?, ?, ?)'
  );
  addPoi.run('مدرسة المعادي الثانوية', 'school', 30.0050, 31.2100, 'القاهرة');
  addPoi.run('مدرسة مدينة نصر الإعدادية', 'school', 30.0580, 31.3350, 'القاهرة');
  addPoi.run('مستشفى المعادي العسكري', 'hospital', 30.0000, 31.2150, 'القاهرة');
  addPoi.run('مستشفى القصر العيني', 'hospital', 30.0300, 31.2280, 'القاهرة');
  addPoi.run('سيتي ستارز', 'mall', 30.0730, 31.3460, 'القاهرة');
  addPoi.run('كايرو فيستيفال سيتي', 'mall', 30.0290, 31.4070, 'القاهرة');
  addPoi.run('محطة مترو المعادي', 'metro', 29.9990, 31.2060, 'القاهرة');
  addPoi.run('محطة مترو السادات', 'metro', 30.0444, 31.2357, 'القاهرة');

  const addLead = db.prepare(
    `INSERT INTO leads (property_id, broker_id, client_user_id, client_name, client_phone,
     client_email, source, stage, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const addActivity = db.prepare(
    'INSERT INTO lead_activities (lead_id, kind, text, created_at) VALUES (?, ?, ?, ?)'
  );
  // [propertyIdx, broker, clientUserId, name, phone, stage, note]
  const leads = [
    [0, broker1, clientId, 'أحمد محمد', '01012345678', 'new', 'مهتم بالشقة وطلب معاينة.'],
    [2, broker2, null, 'سارة علي', '01123456789', 'new', 'سألت عن الإيجار والتأمين.'],
    [4, broker2, null, 'محمد حسن', '01234567890', 'contacted', 'تم الاتصال، طلب صور إضافية.'],
    [1, broker1, null, 'منى أحمد', '01098765432', 'viewing', 'معاينة يوم الخميس الساعة 5.'],
    [9, broker1, null, 'خالد عمر', '01111112222', 'negotiating', 'تفاوض على السعر، عرض 2.6 مليون.'],
    [7, broker1, null, 'ليلى سمير', '01022223333', 'closed_won', 'تم توقيع العقد واستلام التأمين.'],
  ];
  leads.forEach((l) => {
    const [pi, br, cuid, name, phone, stage, note] = l;
    const id = addLead.run(propIds[pi], br, cuid, name, phone, '', 'website', stage, note, now, now).lastInsertRowid;
    addActivity.run(id, 'note', 'تم إنشاء العميل المحتمل: ' + note, now);
    if (stage !== 'new') addActivity.run(id, 'stage', 'انتقلت المرحلة إلى ' + stage, now);
  });

  const addSearch = db.prepare(
    'INSERT INTO saved_searches (user_id, name, filters_json, created_at) VALUES (?, ?, ?, ?)'
  );
  addSearch.run(clientId, 'شقق المعادي للبيع', JSON.stringify({ city: 'القاهرة', area: 'المعادي', type: 'apartment', purpose: 'sale' }), now);
  addSearch.run(clientId, 'إيجار أقل من 20000', JSON.stringify({ purpose: 'rent', max_price: 20000 }), now);

  const addMsg = db.prepare(
    'INSERT INTO messages (from_user_id, to_user_id, property_id, text, read, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  );
  addMsg.run(brokerUser1, brokerUser2, propIds[0], 'عندك شقة في المعادي للبيع؟ عندي عميل جاد.', 1, now);
  addMsg.run(brokerUser2, brokerUser1, propIds[4], 'عندي شقة في الزمالك، أبعتلك التفاصيل.', 0, now);
  addMsg.run(brokerUser1, brokerUser2, propIds[4], 'تمام، ابعت الصور على الواتس.', 1, now);

  return true;
}

module.exports = { seed, SEED_LINE, AREAS };
