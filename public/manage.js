// Admin manage view: overview KPIs, users, brokers, POIs.
let me = null;

async function api(p, opts = {}) {
  const r = await fetch(p, { ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  const body = await r.json().catch(() => ({}));
  return { status: r.status, body };
}

async function doLogin() {
  const username = document.getElementById('loginUser').value.trim();
  const password = document.getElementById('loginPass').value;
  const { status, body } = await api('/api/auth/login', {
    method: 'POST', body: JSON.stringify({ username, password }),
  });
  if (status !== 200) { document.getElementById('loginErr').textContent = body.error || 'بيانات غير صحيحة'; return; }
  if (body.user.role !== 'admin') { document.getElementById('loginErr').textContent = 'هذه الصفحة للأدمن فقط.'; return; }
  document.getElementById('loginCard').style.display = 'none';
  document.getElementById('manageView').style.display = '';
  me = body.user;
  document.getElementById('userBox').textContent = `${me.name} (أدمن)`;
  loadAll();
}

async function loadAll() {
  const { body } = await api('/api/admin/overview');
  const t = body.totals || {};
  document.getElementById('kpis').innerHTML = `
    <div class="kpi"><b>${t.properties || 0}</b>عقار</div>
    <div class="kpi"><b>${t.leads || 0}</b>عميل محتمل</div>
    <div class="kpi"><b>${t.brokers || 0}</b>وسيط</div>
    <div class="kpi"><b>${t.users || 0}</b>مستخدم</div>
    <div class="kpi"><b>${body.total_views || 0}</b>مشاهدة</div>
    <div class="kpi"><b>${(body.properties_by_status || []).map((s) => `${s.status}: ${s.c}`).join(' • ')}</b>حالة العقارات</div>`;

  const users = await (await api('/api/admin/users')).body;
  document.getElementById('usersTable').innerHTML = `
    <table><tr><th>#</th><th>الاسم</th><th>المستخدم</th><th>الدور</th><th></th></tr>
    ${(users.users || []).map((u) => `<tr><td>${u.id}</td><td>${u.name}</td><td>${u.username}</td><td>${u.role}</td>
      <td>${u.id !== me.id ? `<button class="btn small danger" onclick="delUser(${u.id})">حذف</button>` : ''}</td></tr>`).join('')}</table>`;

  const brokers = await (await api('/api/admin/brokers')).body;
  document.getElementById('brokersTable').innerHTML = `
    <table><tr><th>#</th><th>الوسيط</th><th>الوكالة</th><th>الهاتف</th><th>الترخيص</th><th>التقييم</th></tr>
    ${(brokers.brokers || []).map((b) => `<tr><td>${b.id}</td><td>${b.name} (${b.username})</td><td>${b.agency}</td><td>${b.phone}</td><td>${b.license_no}</td><td>${b.rating_avg}</td></tr>`).join('')}</table>`;

  const pois = await (await api('/api/admin/pois')).body;
  document.getElementById('poisTable').innerHTML = `
    <table><tr><th>#</th><th>الاسم</th><th>النوع</th><th>المدينة</th><th></th></tr>
    ${(pois.pois || []).map((p) => `<tr><td>${p.id}</td><td>${p.name}</td><td>${p.kind}</td><td>${p.city}</td>
      <td><button class="btn small danger" onclick="delPoi(${p.id})">حذف</button></td></tr>`).join('')}</table>`;
}

async function addUser() {
  const payload = {
    name: document.getElementById('uName').value.trim(),
    username: document.getElementById('uUsername').value.trim(),
    email: document.getElementById('uEmail').value.trim(),
    password: document.getElementById('uPass').value,
    role: document.getElementById('uRole').value,
  };
  const { status, body } = await api('/api/admin/users', { method: 'POST', body: JSON.stringify(payload) });
  document.getElementById('uMsg').textContent = status === 201 ? 'تمت الإضافة.' : 'خطأ: ' + (body.error || status);
  if (status === 201) loadAll();
}

async function delUser(id) {
  if (!confirm('حذف هذا المستخدم؟')) return;
  await api('/api/admin/users/' + id, { method: 'DELETE' });
  loadAll();
}

async function addPoi() {
  const payload = {
    name: document.getElementById('poiName').value.trim(),
    kind: document.getElementById('poiKind').value,
    city: document.getElementById('poiCity').value.trim(),
    latitude: Number(document.getElementById('poiLat').value),
    longitude: Number(document.getElementById('poiLng').value),
  };
  const { status, body } = await api('/api/admin/pois', { method: 'POST', body: JSON.stringify(payload) });
  document.getElementById('poiMsg').textContent = status === 201 ? 'تمت الإضافة.' : 'خطأ: ' + (body.error || status);
  if (status === 201) loadAll();
}

async function delPoi(id) {
  if (!confirm('حذف نقطة الاهتمام؟')) return;
  await api('/api/admin/pois/' + id, { method: 'DELETE' });
  loadAll();
}

// Auto-login check.
(async () => {
  const { status, body } = await api('/api/auth/me');
  if (status === 200 && body.user.role === 'admin') {
    document.getElementById('loginCard').style.display = 'none';
    document.getElementById('manageView').style.display = '';
    me = body.user;
    document.getElementById('userBox').textContent = `${me.name} (أدمن)`;
    loadAll();
  }
})();
