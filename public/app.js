// Public view: filters + cards + detail + saved searches + inquiry.
let me = null;
let page = 1;
let pages = 1;
let lastFilters = {};

const TYPE_AR = { apartment: 'شقة', villa: 'فيلا', office: 'مكتب', land: 'أرض', shop: 'محل' };
const PURPOSE_AR = { sale: 'بيع', rent: 'إيجار' };
const STATUS_AR = { available: 'متاح', reserved: 'محجوز', sold: 'مباع', rented: 'مؤجر' };

function fmtPrice(cents, purpose) {
  const egp = Math.round(cents / 100);
  return egp.toLocaleString('en-US') + ' جنيه' + (purpose === 'rent' ? ' / شهريًا' : '');
}

async function api(p, opts = {}) {
  const r = await fetch(p, { ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  const body = await r.json().catch(() => ({}));
  return { status: r.status, body };
}

async function refreshMe() {
  const { status, body } = await api('/api/auth/me');
  me = status === 200 ? body.user : null;
  document.getElementById('userBox').textContent = me ? `${me.name} (${me.role})` : '';
  document.getElementById('loginBtn').style.display = me ? 'none' : '';
  document.getElementById('logoutBtn').style.display = me ? '' : 'none';
  document.getElementById('savedBox').style.display = me && me.role === 'client' ? '' : 'none';
  if (me && me.role === 'client') loadSaved();
}

document.getElementById('loginBtn').onclick = () => {
  document.getElementById('loginCard').style.display = '';
};
document.getElementById('logoutBtn').onclick = async () => {
  await api('/api/auth/logout', { method: 'POST' });
  me = null; refreshMe();
};

async function doLogin() {
  const username = document.getElementById('loginUser').value.trim();
  const password = document.getElementById('loginPass').value;
  const { status, body } = await api('/api/auth/login', {
    method: 'POST', body: JSON.stringify({ username, password }),
  });
  if (status !== 200) { document.getElementById('loginErr').textContent = body.error || 'بيانات غير صحيحة'; return; }
  document.getElementById('loginCard').style.display = 'none';
  document.getElementById('loginErr').textContent = '';
  refreshMe();
}

function readFilters() {
  const f = {};
  const v = (id) => document.getElementById(id).value.trim();
  if (v('fCity')) f.city = v('fCity');
  if (v('fArea')) f.area = v('fArea');
  if (v('fType')) f.type = v('fType');
  if (v('fPurpose')) f.purpose = v('fPurpose');
  if (v('fMinPrice')) f.min_price = v('fMinPrice');
  if (v('fMaxPrice')) f.max_price = v('fMaxPrice');
  if (v('fBeds')) f.min_bedrooms = v('fBeds');
  if (v('fAreaSqm')) f.min_area = v('fAreaSqm');
  const feats = [...document.getElementById('fFeatures').selectedOptions].map((o) => o.value);
  if (feats.length) f.features = feats.join(',');
  f.sort = v('fSort') || 'newest';
  return f;
}

async function loadProps(p) {
  page = p;
  lastFilters = readFilters();
  const qs = new URLSearchParams({ ...lastFilters, page, limit: 12 }).toString();
  const { body } = await api('/api/properties?' + qs);
  pages = body.pages || 1;
  document.getElementById('searchInfo').textContent = ` — ${body.total} عقار`;
  document.getElementById('pageInfo').textContent = `صفحة ${body.page} من ${body.pages}`;
  document.getElementById('propsGrid').innerHTML = (body.properties || []).map((pr) => `
    <div class="prop-card" onclick="showDetail(${pr.id})">
      ${pr.cover ? `<img loading="lazy" src="${pr.cover}" alt="">` : '<div style="height:190px;background:var(--teal-tint)"></div>'}
      <div class="body">
        <div class="price">${fmtPrice(pr.price_cents, pr.purpose)}</div>
        <div class="title">${pr.title}</div>
        <div class="muted">${pr.area}، ${pr.city} — ${pr.area_sqm} م²</div>
        <div class="chip-row">
          <span class="badge">${TYPE_AR[pr.type]}</span>
          <span class="badge">${PURPOSE_AR[pr.purpose]}</span>
          <span class="badge">${STATUS_AR[pr.status]}</span>
          ${pr.featured ? '<span class="badge gold">مميز</span>' : ''}
        </div>
        <div class="muted">${pr.bedrooms ? pr.bedrooms + ' غرف • ' : ''}${pr.bathrooms ? pr.bathrooms + ' حمام • ' : ''}${pr.views} مشاهدة</div>
      </div>
    </div>`).join('') || '<p class="muted">لا توجد نتائج مطابقة.</p>';
}

function changePage(d) {
  const next = page + d;
  if (next < 1 || next > pages) return;
  loadProps(next);
  window.scrollTo(0, 0);
}

async function showDetail(id) {
  const { status, body } = await api('/api/properties/' + id);
  if (status !== 200) return;
  const pr = body.property;
  document.getElementById('listView').style.display = 'none';
  const dv = document.getElementById('detailView');
  dv.style.display = '';
  const poiKinds = { school: 'مدارس', hospital: 'مستشفيات', mall: 'مولات', metro: 'مترو', park: 'حدائق' };
  const poiHtml = Object.entries(body.nearby_pois || {}).map(([kind, list]) => `
    <h4>${poiKinds[kind] || kind}</h4>
    <ul>${list.map((x) => `<li>${x.name} — ${x.distance_km} كم</li>`).join('')}</ul>`).join('') || '<p class="muted">لا توجد نقاط اهتمام قريبة.</p>';
  const mediaHtml = (body.media || []).map((m) => m.kind === 'video'
    ? `<iframe src="${m.url}" loading="lazy" allowfullscreen></iframe>`
    : `<img loading="lazy" src="${m.kind === 'photo' ? (m.thumb || m.url) : m.url}" alt="">`).join('');
  dv.innerHTML = `
    <p><button class="btn ghost small" onclick="backToList()">← رجوع للنتائج</button></p>
    <div class="card">
      <div class="row-between"><h1 style="margin:0">${pr.title}</h1>
        <span class="price" style="font-size:22px;font-weight:700;color:var(--teal)">${fmtPrice(pr.price_cents, pr.purpose)}</span></div>
      <p class="muted">${pr.area}، ${pr.city} — ${pr.area_sqm} م² — ${STATUS_AR[pr.status]} — ${pr.views} مشاهدة</p>
      <div class="chip-row">
        <span class="badge">${TYPE_AR[pr.type]}</span><span class="badge">${PURPOSE_AR[pr.purpose]}</span>
        ${pr.bedrooms ? `<span class="badge">${pr.bedrooms} غرف</span>` : ''}
        ${pr.bathrooms ? `<span class="badge">${pr.bathrooms} حمام</span>` : ''}
        ${pr.floor ? `<span class="badge">الدور ${pr.floor}</span>` : ''}
        ${pr.featured ? '<span class="badge gold">مميز</span>' : ''}
      </div>
      <p>${pr.description || ''}</p>
      <div class="gallery">${mediaHtml || '<p class="muted">لا توجد صور.</p>'}</div>
      <h4>المميزات</h4>
      <p>${(body.features || []).join(' • ') || '—'}</p>
      <h4>نقاط اهتمام قريبة (خلال 2 كم)</h4>
      ${poiHtml}
    </div>
    <div class="card">
      <h3>الوسيط</h3>
      <p><strong>${body.broker ? body.broker.broker_name : ''}</strong> — ${body.broker ? body.broker.agency : ''}</p>
      <p class="muted">هاتف: ${body.broker ? body.broker.phone : ''} — التقييم: ${body.broker ? body.broker.rating_avg : ''} / 5</p>
      <h4>اطلب معاينة / استفسر عن العقار</h4>
      <label>الاسم</label><input id="inqName">
      <label>الهاتف</label><input id="inqPhone">
      <label>ملاحظات</label><input id="inqNotes" placeholder="اختياري">
      <p><button class="btn gold" onclick="sendInquiry(${pr.id})">إرسال الاستفسار</button>
      <span id="inqMsg" class="muted"></span></p>
      ${me ? '' : '<p class="muted">لازم تسجّل الدخول أولًا لإرسال استفسار.</p>'}
    </div>`;
  window.scrollTo(0, 0);
}

function backToList() {
  document.getElementById('detailView').style.display = 'none';
  document.getElementById('listView').style.display = '';
}

async function sendInquiry(id) {
  if (!me) { document.getElementById('inqMsg').textContent = 'سجّل الدخول أولًا.'; return; }
  const name = document.getElementById('inqName').value.trim();
  const phone = document.getElementById('inqPhone').value.trim();
  const notes = document.getElementById('inqNotes').value.trim();
  const { status, body } = await api('/api/properties/' + id + '/lead', {
    method: 'POST', body: JSON.stringify({ name, phone, email: '', notes }),
  });
  document.getElementById('inqMsg').textContent =
    status === 201 ? 'تم إرسال استفسارك للوسيط، وسيتواصل معك قريبًا.' : ('خطأ: ' + (body.error || status));
}

async function saveSearch() {
  if (!me) { alert('سجّل الدخول أولًا لحفظ البحث (حساب عميل).'); return; }
  if (me.role !== 'client') { alert('حفظ البحث متاح لحسابات العملاء فقط.'); return; }
  const name = prompt('اسم لهذا البحث المحفوظ:');
  if (!name) return;
  const { status, body } = await api('/api/saved-searches', {
    method: 'POST', body: JSON.stringify({ name, filters: lastFilters }),
  });
  if (status === 201) loadSaved();
  else alert('خطأ: ' + (body.error || status));
}

async function loadSaved() {
  const { status, body } = await api('/api/saved-searches');
  if (status !== 200) return;
  document.getElementById('savedList').innerHTML = (body.searches || []).map((s) => `
    <p><strong>${s.name}</strong> <span class="muted">${JSON.stringify(s.filters)}</span>
    <button class="btn small ghost" onclick="applySearch(${s.id})">تطبيق</button>
    <button class="btn small danger" onclick="delSearch(${s.id})">حذف</button></p>`).join('') || '<p class="muted">لا توجد عمليات بحث محفوظة.</p>';
  window._saved = body.searches || [];
}

function applySearch(id) {
  const s = (window._saved || []).find((x) => x.id === id);
  if (!s) return;
  const f = s.filters;
  const set = (el, v) => { if (v != null) document.getElementById(el).value = v; };
  set('fCity', f.city); set('fArea', f.area); set('fType', f.type); set('fPurpose', f.purpose);
  set('fMinPrice', f.min_price); set('fMaxPrice', f.max_price); set('fBeds', f.min_bedrooms); set('fAreaSqm', f.min_area);
  loadProps(1);
}

async function delSearch(id) {
  await api('/api/saved-searches/' + id, { method: 'DELETE' });
  loadSaved();
}

refreshMe();
loadProps(1);
