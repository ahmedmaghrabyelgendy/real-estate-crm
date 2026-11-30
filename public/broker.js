// Broker view: my properties + photo upload, leads kanban, inbox.
let me = null;
const STAGES = ['new', 'contacted', 'viewing', 'negotiating', 'closed_won', 'closed_lost'];
const STAGE_AR = { new: 'جديد', contacted: 'تم التواصل', viewing: 'معاينة', negotiating: 'تفاوض', closed_won: 'تم الإغلاق', closed_lost: 'خسرنا الصفقة' };
const NEXT = { new: 'contacted', contacted: 'viewing', viewing: 'negotiating', negotiating: 'closed_won' };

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
  if (body.user.role !== 'broker') { document.getElementById('loginErr').textContent = 'هذه الصفحة للوسطاء فقط.'; return; }
  document.getElementById('loginCard').style.display = 'none';
  document.getElementById('brokerView').style.display = '';
  me = body.user;
  document.getElementById('userBox').textContent = `${me.name} (وسيط)`;
  loadAll();
}

async function loadAll() {
  loadPipeline();
  loadMyProps();
  loadLeads();
  loadInbox();
}

async function loadPipeline() {
  const { body } = await api('/api/broker/pipeline');
  const p = body.pipeline || {};
  document.getElementById('pipelineKpis').innerHTML = STAGES.map((s) =>
    `<div class="kpi"><b>${p[s] || 0}</b>${STAGE_AR[s]}</div>`).join('');
}

async function addProperty() {
  const features = document.getElementById('pFeatures').value.split(',').map((s) => s.trim()).filter(Boolean);
  const payload = {
    title: document.getElementById('pTitle').value.trim(),
    type: document.getElementById('pType').value,
    purpose: document.getElementById('pPurpose').value,
    city: document.getElementById('pCity').value,
    area: document.getElementById('pArea').value,
    price: Number(document.getElementById('pPrice').value),
    area_sqm: Number(document.getElementById('pSqm').value) || 0,
    bedrooms: Number(document.getElementById('pBeds').value) || 0,
    bathrooms: Number(document.getElementById('pBaths').value) || 0,
    floor: Number(document.getElementById('pFloor').value) || 0,
    latitude: Number(document.getElementById('pLat').value),
    longitude: Number(document.getElementById('pLng').value),
    description: document.getElementById('pDesc').value.trim(),
    featured: document.getElementById('pFeatured').checked,
    features,
  };
  const { status, body } = await api('/api/broker/properties', { method: 'POST', body: JSON.stringify(payload) });
  document.getElementById('addMsg').textContent = status === 201
    ? `تمت الإضافة (رقم العقار ${body.id}) — يمكنك الآن رفع صوره من قائمة «عقاراتي».`
    : 'خطأ: ' + (body.error || status);
  if (status === 201) loadMyProps();
}

async function loadMyProps() {
  const { body } = await api('/api/broker/properties');
  document.getElementById('myProps').innerHTML = (body.properties || []).map((p) => `
    <div class="card" style="margin-bottom:10px">
      <div class="row-between"><strong>#${p.id} — ${p.title}</strong>
        <span>${Math.round(p.price_cents / 100).toLocaleString('en-US')} جنيه — ${p.status} — ${p.views} مشاهدة</span></div>
      <p class="muted">${p.area}، ${p.city} — ${p.area_sqm} م²</p>
      <p>
        <label>رفع صورة (حد 5 ميجا)</label>
        <input type="file" id="up-${p.id}" accept="image/*">
        <button class="btn small" onclick="uploadPhoto(${p.id})">رفع</button>
        <input id="vid-${p.id}" placeholder="رابط فيديو (يوتيوب embed)" style="max-width:320px">
        <button class="btn small ghost" onclick="addVideo(${p.id})">إضافة فيديو</button>
        <button class="btn small danger" onclick="delProp(${p.id})">حذف العقار</button>
        <span id="upmsg-${p.id}" class="muted"></span>
      </p>
    </div>`).join('') || '<p class="muted">لا توجد عقارات بعد.</p>';
}

async function uploadPhoto(id) {
  const input = document.getElementById('up-' + id);
  if (!input.files[0]) { document.getElementById('upmsg-' + id).textContent = 'اختر صورة أولًا.'; return; }
  const fd = new FormData();
  fd.append('photo', input.files[0]);
  const r = await fetch(`/api/broker/properties/${id}/media`, { method: 'POST', body: fd });
  const body = await r.json().catch(() => ({}));
  document.getElementById('upmsg-' + id).textContent =
    r.status === 201 ? 'تم الرفع + تم إنشاء نسخة مصغّرة.' : 'خطأ: ' + (body.error || r.status);
}

async function addVideo(id) {
  const url = document.getElementById('vid-' + id).value.trim();
  const { status, body } = await api(`/api/broker/properties/${id}/media-url`, {
    method: 'POST', body: JSON.stringify({ url, kind: 'video' }),
  });
  document.getElementById('upmsg-' + id).textContent =
    status === 201 ? 'تمت إضافة الفيديو.' : 'خطأ: ' + (body.error || status);
}

async function delProp(id) {
  if (!confirm('حذف هذا العقار نهائيًا؟')) return;
  await api('/api/broker/properties/' + id, { method: 'DELETE' });
  loadMyProps();
}

async function loadLeads() {
  const { body } = await api('/api/broker/leads');
  const leads = body.leads || [];
  document.getElementById('kanban').innerHTML = STAGES.map((s) => `
    <div class="kanban-col"><h4>${STAGE_AR[s]} (${leads.filter((l) => l.stage === s).length})</h4>
    ${leads.filter((l) => l.stage === s).map((l) => `
      <div class="lead-item">
        <strong>${l.client_name}</strong> — ${l.client_phone}<br>
        <span class="muted">${l.property_title}</span>
        <div class="actions">
          <button class="btn small ghost" onclick="showLead(${l.id})">التفاصيل</button>
          ${NEXT[s] ? `<button class="btn small" onclick="moveLead(${l.id}, '${NEXT[s]}')">← ${STAGE_AR[NEXT[s]]}</button>` : ''}
          ${s !== 'closed_lost' && s !== 'closed_won' ? `<button class="btn small danger" onclick="moveLead(${l.id}, 'closed_lost')">خسارة</button>` : ''}
        </div>
      </div>`).join('') || '<p class="muted">—</p>'}
    </div>`).join('');
}

async function moveLead(id, stage) {
  const { status, body } = await api(`/api/broker/leads/${id}/stage`, {
    method: 'PATCH', body: JSON.stringify({ stage }),
  });
  if (status !== 200) alert('خطأ: ' + (body.error || status));
  loadLeads(); loadPipeline();
}

async function showLead(id) {
  const { status, body } = await api('/api/broker/leads/' + id);
  if (status !== 200) return;
  const l = body.lead;
  document.getElementById('leadDetailCard').style.display = '';
  document.getElementById('leadDetail').innerHTML = `
    <p><strong>${l.client_name}</strong> — ${l.client_phone} — ${l.client_email || ''}</p>
    <p class="muted">العقار: ${body.property ? body.property.title : ''} — المرحلة: ${STAGE_AR[l.stage]} — المصدر: ${l.source}</p>
    <p>${l.notes || ''}</p>
    <h4>سجل النشاط</h4>
    <div class="timeline">${(body.activities || []).map((a) => `<p>[${a.kind}] ${a.text} <span class="muted">${a.created_at.slice(0, 10)}</span></p>`).join('')}</div>
    <label>إضافة نشاط (مكالمة / اجتماع / ملاحظة)</label>
    <div class="filters">
      <div><select id="actKind"><option value="call">مكالمة</option><option value="meeting">اجتماع</option><option value="note">ملاحظة</option></select></div>
      <div><input id="actText" placeholder="اكتب النشاط..."></div>
    </div>
    <p><button class="btn small" onclick="addActivity(${l.id})">إضافة</button></p>`;
  window.scrollTo(0, document.getElementById('leadDetailCard').offsetTop);
}

async function addActivity(id) {
  const kind = document.getElementById('actKind').value;
  const text = document.getElementById('actText').value.trim();
  if (!text) return;
  await api(`/api/broker/leads/${id}/activities`, { method: 'POST', body: JSON.stringify({ kind, text }) });
  showLead(id);
}

async function loadInbox() {
  const { body } = await api('/api/messages');
  document.getElementById('inbox').innerHTML = (body.messages || []).slice(0, 20).map((m) => `
    <p><strong>${m.from_name}</strong> ← إلى <strong>${m.to_name}</strong>
    <span class="muted">${m.created_at.slice(0, 16).replace('T', ' ')}</span><br>${m.text}</p>`).join('') || '<p class="muted">لا توجد رسائل.</p>';
}

async function sendMessage() {
  const toName = document.getElementById('msgTo').value.trim();
  const propertyId = document.getElementById('msgProp').value.trim();
  const text = document.getElementById('msgText').value.trim();
  if (!toName || !text) { document.getElementById('msgInfo').textContent = 'اكتب اسم المستخدم والرسالة.'; return; }
  const { status, body } = await api('/api/messages', {
    method: 'POST', body: JSON.stringify({ to_username: toName, property_id: propertyId ? Number(propertyId) : undefined, text }),
  });
  document.getElementById('msgInfo').textContent =
    status === 201 ? 'تم الإرسال.' : 'خطأ: ' + (body.error || status) + ' — تأكد من اسم المستخدم.';
  if (status === 201) loadInbox();
}

// Auto-login check: if already logged in as broker, show the view.
(async () => {
  const { status, body } = await api('/api/auth/me');
  if (status === 200 && body.user.role === 'broker') {
    document.getElementById('loginCard').style.display = 'none';
    document.getElementById('brokerView').style.display = '';
    me = body.user;
    document.getElementById('userBox').textContent = `${me.name} (وسيط)`;
    loadAll();
  }
})();
