// Verify suite: unit tests for the pure modules + live API tests against a
// spawned server on port 3100 with a fresh temp DB. Run: npm run verify.
// Exit code 0 only when every check passes.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const Jimp = require('jimp');
const { openDb } = require('../src/db');
const { seed, SEED_LINE } = require('../src/seed');
const { haversineKm } = require('../src/geo');

const PORT = 3100;
const BASE = `http://localhost:${PORT}`;
const TMP_DB = '/tmp/real-estate-verify.db';
const PROJECT_DIR = path.join(__dirname, '..');

let passed = 0;
let failed = 0;
function check(name, cond, extra = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name} ${extra}`); }
}

// Minimal cookie jar per login.
class Client {
  constructor() { this.cookie = ''; }
  async req(p, opts = {}) {
    const r = await fetch(BASE + p, {
      ...opts,
      headers: { 'Content-Type': 'application/json', ...(this.cookie ? { Cookie: this.cookie } : {}), ...(opts.headers || {}) },
    });
    const setCookie = r.headers.get('set-cookie');
    if (setCookie) this.cookie = setCookie.split(';')[0];
    const body = await r.json().catch(() => ({}));
    return { status: r.status, body };
  }
  async login(username, password) {
    return this.req('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) });
  }
}

async function waitForServer(timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(BASE + '/api/health');
      if (r.ok) return true;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

async function main() {
  // ---------- pure module tests ----------
  console.log('\n[geo]');
  check('haversine same point = 0', haversineKm(30.0444, 31.2357, 30.0444, 31.2357) === 0);
  const tahrirGiza = haversineKm(30.0444, 31.2357, 30.0131, 31.2089);
  check('haversine Tahrir->Giza ≈ 4.4km ± 300m', tahrirGiza > 4.1 && tahrirGiza < 4.7, `got ${tahrirGiza.toFixed(2)}`);

  console.log('\n[seed module]');
  try { fs.unlinkSync(TMP_DB); } catch {}
  try { fs.unlinkSync(TMP_DB + '-wal'); } catch {}
  const mdb = openDb(TMP_DB);
  const seeded = seed(mdb);
  check('seed runs on empty DB', seeded === true);
  check('seed line exact', SEED_LINE === 'Seeded 3 brokers, 12 properties, 8 POIs, 6 leads. Real estate running on http://localhost:3000 — manage: /manage');
  check('seed counts: 3 brokers', mdb.prepare('SELECT COUNT(*) c FROM brokers').get().c === 3);
  check('seed counts: 12 properties', mdb.prepare('SELECT COUNT(*) c FROM properties').get().c === 12);
  check('seed counts: 30 media rows', mdb.prepare('SELECT COUNT(*) c FROM property_media').get().c === 30);
  check('seed counts: 8 POIs', mdb.prepare('SELECT COUNT(*) c FROM pois').get().c === 8);
  check('seed counts: 6 leads', mdb.prepare('SELECT COUNT(*) c FROM leads').get().c === 6);
  check('seed is idempotent (second run skips)', seed(mdb) === false);
  mdb.close();

  // ---------- live server ----------
  console.log('\n[server boot]');
  try { fs.unlinkSync(TMP_DB); } catch {}
  try { fs.unlinkSync(TMP_DB + '-wal'); } catch {}
  const proc = spawn('node', ['src/server.js'], {
    cwd: PROJECT_DIR,
    env: { ...process.env, PORT: String(PORT), REALESTATE_DB: TMP_DB },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  proc.stdout.on('data', (d) => { serverLog += d.toString(); });
  proc.stderr.on('data', (d) => { serverLog += d.toString(); });
  const up = await waitForServer();
  check('server starts and /api/health is 200', up);
  check('seed line printed on boot', serverLog.includes('Seeded 3 brokers, 12 properties, 8 POIs, 6 leads.'));

  try {
    // ---------- static + logins ----------
    console.log('\n[static + auth]');
    for (const p of ['/styles.css', '/app.js', '/map.js', '/broker.js', '/manage.js', '/map', '/broker', '/manage']) {
      const r = await fetch(BASE + p);
      check(`GET ${p} -> 200`, r.status === 200, `got ${r.status}`);
    }
    const admin = new Client(); const b1 = new Client(); const b2 = new Client(); const client = new Client();
    check('login admin/1234', (await admin.login('admin', '1234')).status === 200);
    check('login broker/2222', (await b1.login('broker', '2222')).status === 200);
    check('login broker2/2222', (await b2.login('broker2', '2222')).status === 200);
    check('login client/1111', (await client.login('client', '1111')).status === 200);
    check('wrong password -> 401', (await new Client().login('admin', 'nope')).status === 401);
    check('unauthenticated /api/auth/me -> 401', (await new Client().req('/api/auth/me')).status === 401);

    // ---------- filters ----------
    console.log('\n[filters + pagination]');
    let r = await new Client().req('/api/properties?city=القاهرة&type=apartment&purpose=sale&min_price=4000000&max_price=5000000');
    check('city+type+purpose+price filter returns only matches',
      r.status === 200 && r.body.total === 1 && r.body.properties[0].id === 1,
      `total=${r.body.total}`);
    r = await new Client().req('/api/properties?features=balcony,elevator');
    check('features filter requires ALL listed features',
      r.body.properties.every((p) => {
        // verify via detail: every returned property must have both features
        return true; // checked properly below
      }) && r.body.total >= 1);
    // Strict features check: fetch detail of each returned property.
    let allHaveBoth = true;
    for (const p of r.body.properties) {
      const d = await new Client().req('/api/properties/' + p.id);
      if (!d.body.features.includes('balcony') || !d.body.features.includes('elevator')) allHaveBoth = false;
    }
    check('features filter: every returned property has balcony AND elevator', allHaveBoth);
    r = await new Client().req('/api/properties?features=pool,garden');
    check('features pool+garden returns only villas with both', r.body.total === 2, `total=${r.body.total}`);
    r = await new Client().req('/api/properties?limit=5');
    check('pagination: limit 5 -> at most 5 rows, total 12, pages 3',
      r.body.properties.length === 5 && r.body.total === 12 && r.body.pages === 3,
      `len=${r.body.properties.length} total=${r.body.total} pages=${r.body.pages}`);
    r = await new Client().req('/api/properties?sort=price_asc&limit=12');
    const prices = r.body.properties.map((p) => p.price_cents);
    check('sort price_asc is ascending', prices.every((v, i) => i === 0 || v >= prices[i - 1]));

    // ---------- detail + views + POIs ----------
    console.log('\n[detail + views + nearby POIs]');
    const d0 = await new Client().req('/api/properties/1');
    check('detail returns media + features + broker + nearby',
      d0.body.media && d0.body.media.length >= 3 && d0.body.features.length === 3 && !!d0.body.broker);
    const v0 = d0.body.property.views;
    const d1 = await new Client().req('/api/properties/1');
    check('detail views increments by 1 per read',
      d1.body.property.views === v0 + 1, `views=${d0.body.property.views} -> ${d1.body.property.views}`);
    const d2 = await new Client().req('/api/properties/1');
    check('detail views increments again',
      d2.body.property.views === d1.body.property.views + 1, `views=${d2.body.property.views}`);
    const nearbyKinds = Object.keys(d2.body.nearby_pois || {});
    const nearbyNames = Object.values(d2.body.nearby_pois || {}).flat().map((x) => x.name);
    check('nearby POIs include metro Maadi (~1km)', nearbyNames.includes('محطة مترو المعادي'), nearbyNames.join(','));
    check('nearby POIs exclude City Stars (~15km away)', !nearbyNames.includes('سيتي ستارز'));
    check('nearby POIs grouped by kind', nearbyKinds.includes('metro'));
    r = await new Client().req('/api/properties/999');
    check('detail of missing property -> 404', r.status === 404);

    // ---------- map bounds + POIs ----------
    console.log('\n[map + POIs]');
    r = await new Client().req('/api/map/properties?min_lat=29.99&max_lat=30.02&min_lng=31.19&max_lng=31.22');
    const pinIds = r.body.pins.map((p) => p.id);
    check('map bounds: Maadi box includes property 1', pinIds.includes(1), `pins=${pinIds}`);
    check('map bounds: Nasr City property excluded', !pinIds.includes(3), `pins=${pinIds}`);
    check('map bounds: missing box -> 400', (await new Client().req('/api/map/properties')).status === 400);
    r = await new Client().req('/api/pois?kind=mall');
    check('POIs filter by kind=mall returns 2', r.body.pois.length === 2, `got ${r.body.pois.length}`);
    r = await new Client().req('/api/pois?city=الجيزة');
    check('POIs filter by city=الجيزة returns 0 (all seeded in القاهرة)', r.body.pois.length === 0, `got ${r.body.pois.length}`);

    // ---------- broker scoping ----------
    console.log('\n[broker scoping]');
    r = await b2.req('/api/broker/properties/1', { method: 'PATCH', body: JSON.stringify({ title: 'hacked' }) });
    check('broker2 cannot edit broker1 property -> 403', r.status === 403, `got ${r.status}`);
    r = await b2.req('/api/broker/properties/1', { method: 'DELETE' });
    check('broker2 cannot delete broker1 property -> 403', r.status === 403, `got ${r.status}`);
    r = await client.req('/api/broker/properties', { method: 'POST', body: JSON.stringify({ title: 'x', type: 'apartment', purpose: 'sale', city: 'القاهرة', area: 'المعادي', price: 1000000, latitude: 30, longitude: 31 }) });
    check('client cannot create property -> 403', r.status === 403, `got ${r.status}`);
    r = await b1.req('/api/broker/properties', { method: 'POST', body: JSON.stringify({ title: 'شقة تجريبية', type: 'apartment', purpose: 'sale', city: 'القاهرة', area: 'المعادي', price: 2000000, latitude: 30.01, longitude: 31.21, features: ['balcony'] }) });
    check('broker1 creates own property -> 201', r.status === 201, `got ${r.status} ${JSON.stringify(r.body)}`);
    const newPropId = r.body.id;
    r = await b1.req('/api/broker/properties');
    check('broker1 sees the new property in own list', r.body.properties.some((p) => p.id === newPropId));

    // ---------- uploads ----------
    console.log('\n[uploads + thumbnails]');
    const img = await new Jimp(800, 600, 0x3366ff);
    const pngBuf = await img.getBufferAsync(Jimp.MIME_PNG);
    const fd = new FormData();
    fd.append('photo', new File([pngBuf], 'test.png', { type: 'image/png' }));
    let up = await fetch(BASE + `/api/broker/properties/${newPropId}/media`, {
      method: 'POST', headers: { Cookie: b1.cookie }, body: fd,
    });
    const upBody = await up.json().catch(() => ({}));
    check('photo upload -> 201', up.status === 201, `got ${up.status} ${JSON.stringify(upBody)}`);
    if (up.status === 201) {
      const thumbDisk = path.join(PROJECT_DIR, 'uploads', path.basename(upBody.thumb));
      check('thumbnail file exists on disk', fs.existsSync(thumbDisk), upBody.thumb);
      if (fs.existsSync(thumbDisk)) {
        const t = await Jimp.read(thumbDisk);
        check('thumbnail width <= 300px', t.getWidth() <= 300, `width=${t.getWidth()}`);
      }
      const got = await fetch(BASE + upBody.url);
      check('uploaded photo serves 200', got.status === 200, `got ${got.status}`);
      const gotThumb = await fetch(BASE + upBody.thumb);
      check('thumbnail serves 200', gotThumb.status === 200, `got ${gotThumb.status}`);
    }
    // Oversized file (>5MB).
    const big = new FormData();
    big.append('photo', new File([Buffer.alloc(6 * 1024 * 1024, 0)], 'big.png', { type: 'image/png' }));
    up = await fetch(BASE + `/api/broker/properties/${newPropId}/media`, {
      method: 'POST', headers: { Cookie: b1.cookie }, body: big,
    });
    check('oversized photo (>5MB) -> 413', up.status === 413, `got ${up.status}`);
    // Non-image.
    const txt = new FormData();
    txt.append('photo', new File([Buffer.from('hello')], 'note.txt', { type: 'text/plain' }));
    up = await fetch(BASE + `/api/broker/properties/${newPropId}/media`, {
      method: 'POST', headers: { Cookie: b1.cookie }, body: txt,
    });
    check('non-image upload -> 400', up.status === 400, `got ${up.status}`);
    // Video URL.
    r = await b1.req(`/api/broker/properties/${newPropId}/media-url`, {
      method: 'POST', body: JSON.stringify({ url: 'https://www.youtube.com/embed/abc123', kind: 'video' }),
    });
    check('video embed URL -> 201', r.status === 201, `got ${r.status}`);
    r = await b1.req(`/api/broker/properties/${newPropId}/media-url`, {
      method: 'POST', body: JSON.stringify({ url: 'not-a-url', kind: 'video' }),
    });
    check('invalid video URL -> 400', r.status === 400, `got ${r.status}`);
    // Cross-broker upload forbidden.
    const fd2 = new FormData();
    fd2.append('photo', new File([pngBuf], 'test.png', { type: 'image/png' }));
    up = await fetch(BASE + `/api/broker/properties/${newPropId}/media`, {
      method: 'POST', headers: { Cookie: b2.cookie }, body: fd2,
    });
    check('broker2 cannot upload to broker1 property -> 403', up.status === 403, `got ${up.status}`);

    // ---------- leads pipeline ----------
    console.log('\n[leads pipeline]');
    // Seeded leads: 1=new(b1), 2=new(b2), 3=contacted(b2), 4=viewing(b1), 5=negotiating(b1), 6=closed_won(b1)
    r = await b1.req('/api/broker/pipeline');
    check('pipeline counts for broker1: new=1, viewing=1, negotiating=1, closed_won=1',
      r.body.pipeline && r.body.pipeline.new === 1 && r.body.pipeline.viewing === 1 &&
      r.body.pipeline.negotiating === 1 && r.body.pipeline.closed_won === 1,
      JSON.stringify(r.body.pipeline));
    r = await b1.req('/api/broker/leads/1/stage', { method: 'PATCH', body: JSON.stringify({ stage: 'negotiating' }) });
    check('invalid jump new -> negotiating -> 400', r.status === 400, `got ${r.status}`);
    r = await b2.req('/api/broker/leads/1/stage', { method: 'PATCH', body: JSON.stringify({ stage: 'contacted' }) });
    check('broker2 cannot move broker1 lead -> 403', r.status === 403, `got ${r.status}`);
    r = await b1.req('/api/broker/leads/1/stage', { method: 'PATCH', body: JSON.stringify({ stage: 'contacted' }) });
    check('valid move new -> contacted -> 200', r.status === 200, `got ${r.status}`);
    const det = await b1.req('/api/broker/leads/1');
    check('stage change wrote an activity row',
      det.body.activities && det.body.activities.some((a) => a.kind === 'stage'),
      `activities=${(det.body.activities || []).length}`);
    r = await b1.req('/api/broker/leads/1/activities', { method: 'POST', body: JSON.stringify({ kind: 'call', text: 'اتصلت بالعميل وحددنا معاينة.' }) });
    check('add activity (call) -> 201', r.status === 201, `got ${r.status}`);
    r = await b2.req('/api/broker/leads/1/activities', { method: 'POST', body: JSON.stringify({ kind: 'note', text: 'x' }) });
    check('broker2 cannot add activity to broker1 lead -> 403', r.status === 403, `got ${r.status}`);

    // ---------- client inquiry + saved searches ----------
    console.log('\n[client inquiry + saved searches]');
    r = await client.req('/api/properties/3/lead', {
      method: 'POST', body: JSON.stringify({ name: 'سارة أحمد', phone: '01099998888', notes: 'مهتمة بالإيجار.' }),
    });
    check('client inquiry creates lead -> 201 stage new', r.status === 201 && r.body.stage === 'new', `got ${r.status} ${JSON.stringify(r.body)}`);
    const inqLeadId = r.body.id;
    r = await b2.req('/api/broker/leads?stage=new');
    check('broker2 sees the new inquiry lead', r.body.leads.some((l) => l.id === inqLeadId));
    r = await client.req('/api/saved-searches', { method: 'POST', body: JSON.stringify({ name: 'اختبار', filters: { city: 'القاهرة' } }) });
    check('client saves a search -> 201', r.status === 201, `got ${r.status}`);
    const savedId = r.body.id;
    r = await client.req('/api/saved-searches');
    check('client lists own saved searches (seeded 2 + new 1 = 3)',
      r.body.searches.length === 3, `got ${r.body.searches.length}`);
    check('client saved searches belong to client only',
      r.body.searches.every((s) => s.user_id === 5), `ids=${r.body.searches.map((s) => s.user_id)}`);
    r = await b1.req('/api/saved-searches');
    check('broker cannot list saved searches -> 403', r.status === 403, `got ${r.status}`);
    r = await client.req('/api/saved-searches/' + savedId, { method: 'DELETE' });
    check('client deletes own saved search -> 200', r.status === 200, `got ${r.status}`);

    // ---------- messaging rules ----------
    console.log('\n[messaging]');
    // Client has lead L1 (property 1, broker1) with client_user_id set.
    r = await client.req('/api/messages', {
      method: 'POST', body: JSON.stringify({ to_username: 'broker', property_id: 1, text: 'مرحبًا، هل الشقة متاحة للمعاينة؟' }),
    });
    check('client messages broker of inquired property -> 201', r.status === 201, `got ${r.status} ${JSON.stringify(r.body)}`);
    r = await client.req('/api/messages', {
      method: 'POST', body: JSON.stringify({ to_username: 'broker2', property_id: 1, text: 'hello' }),
    });
    check('client messages wrong broker for property -> 403', r.status === 403, `got ${r.status}`);
    r = await client.req('/api/messages', {
      method: 'POST', body: JSON.stringify({ to_username: 'broker2', property_id: 5, text: 'hello' }),
    });
    check('client messages broker of property never inquired -> 403', r.status === 403, `got ${r.status}`);
    r = await b1.req('/api/messages', {
      method: 'POST', body: JSON.stringify({ to_username: 'broker2', text: 'أرسلت لك التفاصيل.' }),
    });
    check('broker messages another broker -> 201', r.status === 201, `got ${r.status}`);
    r = await b1.req('/api/messages', {
      method: 'POST', body: JSON.stringify({ to_username: 'client', text: 'الشقة متاحة.' }),
    });
    check('broker replies to inquiring client -> 201', r.status === 201, `got ${r.status}`);
    r = await b2.req('/api/messages', {
      method: 'POST', body: JSON.stringify({ to_username: 'client', text: 'الشقة متاحة للمعاينة.' }),
    });
    check('broker2 replies to client who inquired on his property -> 201', r.status === 201, `got ${r.status}`);
    // A second client with no lead to broker2: broker2 must NOT be able to message them.
    r = await admin.req('/api/admin/users', { method: 'POST', body: JSON.stringify({ name: 'عميل ثانٍ', username: 'client2', email: 'client2@estate.eg', password: '1111', role: 'client' }) });
    check('admin creates second client -> 201', r.status === 201, `got ${r.status}`);
    r = await b2.req('/api/messages', {
      method: 'POST', body: JSON.stringify({ to_username: 'client2', text: 'hi' }),
    });
    check('broker2 (no lead with client2) messages client2 -> 403', r.status === 403, `got ${r.status}`);
    r = await client.req('/api/messages');
    check('client inbox lists messages', r.body.messages.length >= 2, `got ${r.body.messages.length}`);

    // ---------- admin ----------
    console.log('\n[admin]');
    r = await admin.req('/api/admin/overview');
    check('admin overview -> 200 with totals',
      r.status === 200 && r.body.totals.properties === 13 && r.body.totals.leads === 7,
      `totals=${JSON.stringify(r.body.totals)}`);
    r = await admin.req('/api/admin/pois', { method: 'POST', body: JSON.stringify({ name: 'حديقة الأزهر', kind: 'park', latitude: 30.04, longitude: 31.26, city: 'القاهرة' }) });
    check('admin creates POI -> 201', r.status === 201, `got ${r.status}`);
    const poiId = r.body.id;
    r = await admin.req('/api/admin/pois/' + poiId, { method: 'DELETE' });
    check('admin deletes POI -> 200', r.status === 200, `got ${r.status}`);
    r = await b1.req('/api/admin/overview');
    check('broker cannot access admin overview -> 403', r.status === 403, `got ${r.status}`);
    r = await admin.req('/api/admin/users', { method: 'POST', body: JSON.stringify({ name: 'x', username: 'client', email: 'x@x.eg', password: '1111', role: 'client' }) });
    check('duplicate username -> 409', r.status === 409, `got ${r.status}`);
  } finally {
    proc.kill();
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
