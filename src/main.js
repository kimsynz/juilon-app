import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || '';
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || '';
const supabase = (SUPABASE_URL && SUPABASE_ANON_KEY) ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

function isSupabaseEnv() {
  return Boolean(supabase);
}

function toAuthEmail(loginId) {
  const raw = String(loginId || '').trim().toLowerCase();
  if (!raw) return '';
  if (raw.includes('@')) return raw;
  return `${raw}@juilon.local`;
}

function isUuid(val) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(val || ''));
}

function setSyncLabel(text) {
  const el = document.getElementById('sync-status-label');
  if (el) el.textContent = text;
}

const STORAGE_KEY = 'middle1_attendance_clean_v3';

function toISO(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function getLatestSundayISO() {
  const d = new Date();
  d.setDate(d.getDate() - d.getDay());
  return toISO(d);
}

function getRecentSundaysISO(count = 4) {
  const base = new Date();
  base.setDate(base.getDate() - base.getDay());
  const arr = [];
  for (let i = 0; i < count; i++) {
    const dt = new Date(base);
    dt.setDate(base.getDate() - i * 7);
    arr.push(toISO(dt));
  }
  return arr;
}

function getAllSundaysOfYear(year) {
  const res = [];
  const dt = new Date(year, 0, 1);
  while (dt.getDay() !== 0) dt.setDate(dt.getDate() + 1);
  while (dt.getFullYear() === year) {
    res.push(toISO(dt));
    dt.setDate(dt.getDate() + 7);
  }
  return res;
}

let state = {
  currentUser: null,
  selectedLoginRole: 'teacher',
  activeTab: 'attendance',
  selectedDate: getLatestSundayISO(),
  selectedClass: '전체',
  searchQuery: '',
  statusFilter: 'all',
  rosterGradeFilter: '전체',
  rosterClassFilter: '전체',
  rosterGenderFilter: '전체',
  rosterSchoolFilter: '전체',
  dates: getRecentSundaysISO(4),
  awardsYear: String(new Date().getFullYear()),
  awardsPeriod: 'all',
  awardsClass: '전체',
  accounts: [],
  students: [],
  records: {},
  offerings: {},
  annualPlans: [],
  meetingMinutes: [],
  weeklyBulletins: {},
  galleryPhotos: [],
  galleryYearFilter: String(new Date().getFullYear()),
  galleryCategoryFilter: '전체',
  planYearFilter: String(new Date().getFullYear()),
  careTargetStudentId: null,
  careTone: 'warm',
  bulletinClassFilter: '전체',
  bulletinPresetFilter: 'all',
  selectedRecipientIds: [],
  bulletinImages: [],
  smsHistory: [],
  deptName: '중등1부',
  currentDeptId: null,
  hasRemoteAccounts: false,
  deptIdMap: {},
  departments: ['중등1부'],
  deptData: {},
  officerInfo: {
    pastorName: '',
    pastorPhone: '',
    secretaryName: '',
    secretaryPhone: ''
  },
  smsConfig: {
    apiKey: '',
    userId: '',
    senderPhone: '',
    testMode: true
  }
};

let trendChartInstance = null;

function isAdmin() {
  return state.currentUser && (state.currentUser.role === 'admin' || state.currentUser.role === 'director' || state.currentUser.role === 'officer');
}

function canApproveAccounts() {
  return state.currentUser && (state.currentUser.role === 'admin' || state.currentUser.role === 'director');
}

function isSystemAdmin() {
  return state.currentUser && state.currentUser.role === 'admin';
}

function getRoleTitle(role) {
  if (role === 'admin') return '마스터';
  if (role === 'director') return '부장 · 교역자';
  if (role === 'officer') return '임원 (총무·서기)';
  return '일반 선생님';
}

function isGasEnv() {
  return false;
}

async function sbFetchMyProfile(userId) {
  if (!supabase || !userId) return { data: null, error: null };
  let { data, error } = await supabase.from('profiles').select('*').eq('id', userId).maybeSingle();
  if (!error && data && data.id) return { data, error: null };
  const rpcRes = await supabase.rpc('my_profile');
  const rpcProf = Array.isArray(rpcRes.data) ? rpcRes.data[0] : rpcRes.data;
  if (!rpcRes.error && rpcProf && rpcProf.id) return { data: rpcProf, error: null };
  return { data: null, error: error || rpcRes.error || null };
}

async function sbDeleteAccount(userId) {
  if (!supabase || !isUuid(userId)) return { error: null };
  const rpcRes = await supabase.rpc('delete_user_account', { target_user_id: userId });
  if (!rpcRes.error) return { error: null };
  return await supabase.from('profiles').delete().eq('id', userId);
}

async function sbLoadBootInfo() {
  if (!supabase) return;
  const { data, error } = await supabase.rpc('get_public_boot_info');
  if (error || !data) return;
  state.hasRemoteAccounts = !!data.has_accounts;
  const depts = Array.isArray(data.departments) ? data.departments : [];
  state.departments = depts.map(d => d.name);
  state.deptIdMap = {};
  depts.forEach(d => { state.deptIdMap[d.name] = d.id; });
  if (depts.length > 0) {
    if (!state.deptIdMap[state.deptName]) {
      state.deptName = depts[0].name;
      state.currentDeptId = depts[0].id;
    } else {
      state.currentDeptId = state.deptIdMap[state.deptName];
    }
  } else {
    state.deptName = '';
    state.currentDeptId = null;
  }
}

async function sbLoadDepartmentData(deptId) {
  if (!supabase || !deptId) return;
  setSyncLabel('불러오는 중...');
  state.currentDeptId = deptId;
  const deptNameEntry = Object.entries(state.deptIdMap).find(([, id]) => id === deptId);
  if (deptNameEntry) state.deptName = deptNameEntry[0];

  const [
    deptRes, settingsRes, stuRes, attRes, offRes, planRes, minRes, bulRes, galRes, smsRes, profRes
  ] = await Promise.all([
    supabase.from('departments').select('*').eq('id', deptId).maybeSingle(),
    supabase.from('dept_settings').select('*').eq('dept_id', deptId).maybeSingle(),
    supabase.from('students').select('*').eq('dept_id', deptId).order('created_at', { ascending: true }),
    supabase.from('attendance_records').select('*').eq('dept_id', deptId),
    supabase.from('offerings').select('*').eq('dept_id', deptId),
    supabase.from('annual_plans').select('*').eq('dept_id', deptId),
    supabase.from('meeting_minutes').select('*').eq('dept_id', deptId),
    supabase.from('weekly_bulletins').select('*').eq('dept_id', deptId),
    supabase.from('gallery_photos').select('*').eq('dept_id', deptId).order('created_at', { ascending: false }),
    supabase.from('sms_history').select('*').eq('dept_id', deptId).order('created_at', { ascending: false }).limit(50),
    isAdmin() ? supabase.from('profiles').select('*').order('created_at', { ascending: true }) : Promise.resolve({ data: null })
  ]);

  if (deptRes.data) {
    state.deptName = deptRes.data.name;
    state.deptIdMap[deptRes.data.name] = deptRes.data.id;
    state.officerInfo = {
      pastorName: deptRes.data.pastor_name || '',
      pastorPhone: deptRes.data.pastor_phone || '',
      secretaryName: deptRes.data.secretary_name || '',
      secretaryPhone: deptRes.data.secretary_phone || ''
    };
    if (deptRes.data.sms_config) state.smsConfig = { ...state.smsConfig, ...deptRes.data.sms_config };
  }

  if (settingsRes.data && Array.isArray(settingsRes.data.dates_json) && settingsRes.data.dates_json.length > 0) {
    state.dates = settingsRes.data.dates_json.slice().sort((a, b) => b.localeCompare(a));
    if (!state.dates.includes(state.selectedDate)) state.selectedDate = state.dates[0];
  } else {
    state.dates = getRecentSundaysISO(4);
    state.selectedDate = state.dates[0];
  }

  state.students = (stuRes.data || []).map(r => ({
    id: r.id,
    name: r.name,
    gender: r.gender || '',
    className: r.class_name || '미배정',
    school: r.school || '',
    birthday: r.birthday || '',
    baptism: r.baptism || '해당사항 없음',
    parent: r.parent_contact || '',
    teacher: r.teacher_name || '',
    newcomer: !!r.is_newcomer,
    note: r.note || '',
    photo: r.photo_url || ''
  }));

  const recMap = {};
  (attRes.data || []).forEach(r => {
    if (!recMap[r.service_date]) recMap[r.service_date] = {};
    recMap[r.service_date][r.student_id] = {
      status: r.status || 'unchecked',
      verse: !!r.verse_checked,
      talent: Number(r.talent_points || 0)
    };
  });
  state.records = recMap;

  const offMap = {};
  (offRes.data || []).forEach(r => {
    offMap[r.service_date] = {
      sunday: Number(r.sunday_amount || 0),
      thanksgiving: Number(r.thanksgiving_amount || 0),
      tithe: Number(r.tithe_amount || 0),
      other: Number(r.other_amount || 0),
      amount: Number(r.sunday_amount || 0) + Number(r.thanksgiving_amount || 0) + Number(r.tithe_amount || 0) + Number(r.other_amount || 0),
      handler: r.handler || '',
      pastorConfirmed: !!r.pastor_confirmed,
      directorConfirmed: !!r.director_confirmed,
      note: r.note || ''
    };
  });
  state.offerings = offMap;

  state.annualPlans = (planRes.data || []).map(r => ({
    id: r.id, year: r.year, month: r.month, dateLabel: r.date_label || '',
    title: r.title, category: r.category || '예배', manager: r.manager || '',
    budget: Number(r.budget || 0), status: r.status || '예정', note: r.note || ''
  }));

  state.meetingMinutes = (minRes.data || []).map(r => ({
    id: r.id, date: r.meeting_date, title: r.title, attendees: r.attendees || '',
    agenda: r.agenda || '', decisions: r.decisions || '', actions: r.actions || '', writer: r.writer || ''
  }));

  const bulMap = {};
  (bulRes.data || []).forEach(r => {
    bulMap[r.service_date] = {
      sermon: r.sermon || '', verse: r.verse || '', body: r.body || '',
      link: r.link || '', images: Array.isArray(r.images_json) ? r.images_json : []
    };
  });
  state.weeklyBulletins = bulMap;

  state.galleryPhotos = (galRes.data || []).map(r => ({
    id: r.id, date: r.photo_date, category: r.category || '기타',
    title: r.title, uploader: r.uploader || '', uploaderId: r.uploader_id || '', dataUrl: r.image_data_url
  }));

  state.smsHistory = (smsRes.data || []).map(r => ({
    id: r.id, sentAt: r.sent_at, senderName: r.sender_name || '',
    scopeClass: r.scope_class || '', count: Number(r.recipient_count || 0),
    recipientsPreview: r.recipients_preview || '',
    imageNames: Array.isArray(r.image_names_json) ? r.image_names_json : [],
    message: r.message
  }));

  if (Array.isArray(profRes.data)) {
    const revDept = {};
    Object.entries(state.deptIdMap).forEach(([k, v]) => { revDept[v] = k; });
    state.accounts = profRes.data.map(p => ({
      id: p.id,
      loginId: p.login_id,
      email: p.email,
      name: p.name,
      role: p.role,
      title: getRoleTitle(p.role),
      dept: p.role === 'admin' ? '전체' : (revDept[p.dept_id] || state.deptName),
      deptId: p.dept_id,
      assignedClass: p.assigned_class || '미배정',
      phone: p.phone || '',
      status: p.status,
      pin: '******'
    }));
  }
  snapshotCurrentDept();
  setSyncLabel('클라우드 동기화됨');
}

let masterOverview = {
  latestDate: getLatestSundayISO(),
  byDept: {}
};

async function sbLoadMasterOverview() {
  if (!isSystemAdmin()) return;
  const latestDate = getLatestSundayISO();
  masterOverview.latestDate = latestDate;
  if (!isSupabaseEnv()) {
    const byDept = {};
    (state.departments || []).forEach(d => {
      const b = state.deptData[d] || {};
      const stus = Array.isArray(b.students) ? b.students : [];
      const dayRecs = (b.records && b.records[latestDate]) ? b.records[latestDate] : {};
      let present = 0;
      stus.forEach(s => {
        const st = dayRecs[s.id] ? dayRecs[s.id].status : 'unchecked';
        if (st === 'present' || st === 'online') present++;
      });
      const off = (b.offerings && b.offerings[latestDate]) ? Number(b.offerings[latestDate].amount || 0) : 0;
      byDept[d] = { students: stus.length, present, offering: off };
    });
    masterOverview.byDept = byDept;
    return;
  }
  await sbLoadBootInfo();
  const [stuRes, attRes, offRes, profRes, deptRes, appSetRes] = await Promise.all([
    supabase.from('students').select('id, dept_id'),
    supabase.from('attendance_records').select('dept_id, student_id, status').eq('service_date', latestDate),
    supabase.from('offerings').select('dept_id, sunday_amount, thanksgiving_amount, tithe_amount, other_amount').eq('service_date', latestDate),
    supabase.from('profiles').select('*').order('created_at', { ascending: true }),
    supabase.from('departments').select('id, name, director_invite_code'),
    supabase.from('app_settings').select('director_invite_code').eq('id', 1).maybeSingle()
  ]);
  masterOverview.globalInviteCode = (appSetRes && appSetRes.data && appSetRes.data.director_invite_code) || '';
  masterOverview.inviteCodes = {};
  if (Array.isArray(deptRes.data)) {
    deptRes.data.forEach(dr => {
      if (dr.name) masterOverview.inviteCodes[dr.name] = dr.director_invite_code || '';
    });
  }
  const revDept = {};
  Object.entries(state.deptIdMap || {}).forEach(([k, v]) => { revDept[v] = k; });
  if (Array.isArray(profRes.data)) {
    state.accounts = profRes.data.map(p => ({
      id: p.id,
      loginId: p.login_id,
      email: p.email,
      name: p.name,
      role: p.role,
      title: getRoleTitle(p.role),
      dept: p.role === 'admin' ? '전체' : (revDept[p.dept_id] || state.deptName),
      deptId: p.dept_id,
      assignedClass: p.assigned_class || '미배정',
      phone: p.phone || '',
      status: p.status,
      pin: '******'
    }));
  }
  const byDept = {};
  (state.departments || []).forEach(d => { byDept[d] = { students: 0, present: 0, offering: 0 }; });
  (stuRes.data || []).forEach(s => {
    const dn = revDept[s.dept_id];
    if (dn && byDept[dn]) byDept[dn].students++;
  });
  (attRes.data || []).forEach(a => {
    const dn = revDept[a.dept_id];
    if (dn && byDept[dn] && (a.status === 'present' || a.status === 'online')) byDept[dn].present++;
  });
  (offRes.data || []).forEach(o => {
    const dn = revDept[o.dept_id];
    if (dn && byDept[dn]) {
      byDept[dn].offering += Number(o.sunday_amount || 0) + Number(o.thanksgiving_amount || 0) + Number(o.tithe_amount || 0) + Number(o.other_amount || 0);
    }
  });
  masterOverview.byDept = byDept;
}

async function openMasterHome() {
  if (!isSystemAdmin()) return;
  document.getElementById('login-screen').classList.add('hidden');
  document.getElementById('app-shell').classList.add('hidden');
  document.getElementById('master-home-view').classList.remove('hidden');
  renderMasterHomeView();
  await sbLoadMasterOverview();
  renderMasterHomeView();
}

async function enterDepartmentFromMaster(targetDept) {
  if (!targetDept) return;
  switchActiveDepartment(targetDept);
  if (isSupabaseEnv() && state.deptIdMap[targetDept]) {
    await sbLoadDepartmentData(state.deptIdMap[targetDept]);
  }
  document.getElementById('master-home-view').classList.add('hidden');
  document.getElementById('app-shell').classList.remove('hidden');
  saveState();
  applyRolePermissionsUI();
  switchTab('analytics');
  renderAll();
  showToast(`'${targetDept}' 부서 화면으로 입장했습니다.`);
}

let lastMhIssuedDirectorText = '';
function renderMasterHomeView() {
  if (!isSystemAdmin()) return;
  const depts = Array.isArray(state.departments) ? state.departments : [];
  const latestDate = masterOverview.latestDate || getLatestSundayISO();
  const subEl = document.getElementById('mh-date-subtitle');
  if (subEl) subEl.textContent = `최근 주일(${latestDate}) 기준 · 전체 부서 통합 현황`;
  const attDateEl = document.getElementById('mh-kpi-att-date');
  if (attDateEl) attDateEl.textContent = `${latestDate} 주일 기준`;

  let totalStudents = 0, totalPresent = 0, totalOffering = 0;
  depts.forEach(d => {
    const info = masterOverview.byDept[d] || { students: 0, present: 0, offering: 0 };
    totalStudents += info.students;
    totalPresent += info.present;
    totalOffering += info.offering;
  });
  const totalRate = totalStudents > 0 ? Math.round((totalPresent / totalStudents) * 100) : 0;
  const pendingAll = state.accounts.filter(a => a.status === 'pending');

  const elDepts = document.getElementById('mh-kpi-depts');
  if (elDepts) elDepts.textContent = `${depts.length}개`;
  const elStus = document.getElementById('mh-kpi-students');
  if (elStus) elStus.textContent = `${totalStudents}명`;
  const elAtt = document.getElementById('mh-kpi-attendance');
  if (elAtt) elAtt.innerHTML = `${totalPresent}명 <span class="text-sm font-bold text-slate-400">(${totalRate}%)</span>`;
  const elOff = document.getElementById('mh-kpi-offering');
  if (elOff) elOff.textContent = formatWon(totalOffering);
  const elPendNote = document.getElementById('mh-kpi-pending-note');
  if (elPendNote) {
    elPendNote.innerHTML = pendingAll.length > 0
      ? `<span class="text-rose-600 font-bold">승인 대기 ${pendingAll.length}명</span>`
      : '승인 대기 0명';
  }
  const badgeEl = document.getElementById('mh-dept-count-badge');
  if (badgeEl) badgeEl.textContent = `총 ${depts.length}개 부서`;

  const dirSel = document.getElementById('mh-dir-dept');
  if (dirSel) {
    const prev = dirSel.value;
    dirSel.innerHTML = depts.map(d => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join('');
    if (prev && depts.includes(prev)) dirSel.value = prev;
  }

  const globalCodeEl = document.getElementById('mh-global-invite-code');
  if (globalCodeEl) globalCodeEl.textContent = masterOverview.globalInviteCode || 'SQL실행필요';

  const listEl = document.getElementById('mh-dept-list');
  if (listEl) {
    if (depts.length === 0) {
      listEl.innerHTML = '<div class="sm:col-span-2 p-6 rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 text-center text-xs text-slate-500">아직 개설된 부서가 없습니다. 위 <strong>공통 초대 코드</strong>를 부장님께 전달하시면 부장님이 직접 부서를 개설하고 입장할 수 있습니다.</div>';
    } else {
    listEl.innerHTML = depts.map(d => {
      const info = masterOverview.byDept[d] || { students: 0, present: 0, offering: 0 };
      const rate = info.students > 0 ? Math.round((info.present / info.students) * 100) : 0;
      const mgrCount = state.accounts.filter(a => (a.role === 'director' || a.role === 'officer') && a.status !== 'pending' && (a.dept || state.deptName) === d).length;
      const pendCount = state.accounts.filter(a => a.status === 'pending' && (a.dept || state.deptName) === d).length;
      return `
        <div class="p-4 rounded-2xl border border-slate-200 bg-slate-50/40 hover:border-indigo-300 hover:bg-white transition flex flex-col justify-between gap-3">
          <div class="space-y-2">
            <div class="flex items-center justify-between gap-2">
              <span class="text-base font-extrabold text-slate-900">${escapeHtml(d)}</span>
              ${pendCount > 0 ? `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-700">승인대기 ${pendCount}</span>` : `<span class="text-[11px] text-slate-400">관리자 ${mgrCount}명</span>`}
            </div>
            <div class="grid grid-cols-3 gap-2 text-center">
              <div class="bg-white rounded-xl border border-slate-100 py-2 px-1">
                <p class="text-[10px] text-slate-400">재적</p>
                <p class="text-xs sm:text-sm font-bold text-slate-800">${info.students}명</p>
              </div>
              <div class="bg-white rounded-xl border border-slate-100 py-2 px-1">
                <p class="text-[10px] text-slate-400">금주 출석</p>
                <p class="text-xs sm:text-sm font-bold text-emerald-600">${info.present}명 (${rate}%)</p>
              </div>
              <div class="bg-white rounded-xl border border-slate-100 py-2 px-1">
                <p class="text-[10px] text-slate-400">금주 헌금</p>
                <p class="text-xs sm:text-sm font-bold text-amber-600">${formatWon(info.offering)}</p>
              </div>
            </div>
            <div class="flex items-center justify-between gap-2 bg-indigo-50/70 border border-indigo-100 rounded-xl px-2.5 py-1.5">
              <div class="text-[11px] text-indigo-900">
                부장 초대코드 <strong class="font-mono tracking-wider text-indigo-700">${escapeHtml((masterOverview.inviteCodes && masterOverview.inviteCodes[d]) || '미발급')}</strong>
              </div>
              <div class="flex items-center gap-1 shrink-0">
                <button type="button" data-copy-invite="${escapeHtml(d)}" class="mh-copy-invite-btn px-2 py-0.5 rounded-md bg-white border border-indigo-200 hover:bg-indigo-100 text-indigo-700 text-[10px] font-bold">카톡 복사</button>
                <button type="button" data-rotate-invite="${escapeHtml(d)}" class="mh-rotate-invite-btn px-2 py-0.5 rounded-md bg-white border border-slate-200 hover:bg-slate-100 text-slate-600 text-[10px] font-semibold">재발급</button>
              </div>
            </div>
          </div>
          <div class="flex items-center justify-between gap-2 pt-1">
            <div>
              <button type="button" data-delete-dept="${escapeHtml(d)}" class="mh-delete-dept-btn px-2.5 py-1.5 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-rose-600 text-xs font-semibold transition">부서 삭제</button>
            </div>
            <button type="button" data-enter-dept="${escapeHtml(d)}" class="mh-enter-dept-btn px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-indigo-600 text-white text-xs font-bold transition shadow-sm">이 부서로 입장 →</button>
          </div>
        </div>
      `;
    }).join('');

    listEl.querySelectorAll('.mh-enter-dept-btn').forEach(btn => {
      btn.addEventListener('click', () => enterDepartmentFromMaster(btn.dataset.enterDept));
    });
    listEl.querySelectorAll('.mh-copy-invite-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const dName = btn.dataset.copyInvite;
        const code = (masterOverview.inviteCodes && masterOverview.inviteCodes[dName]) || '';
        if (!code) { showToast('초대 코드가 없습니다. 재발급 버튼을 눌러 주세요.'); return; }
        const appUrl = window.location.origin;
        const msg = `[주일온 · ${dName} 부장·교역자 초대 안내]\n\n1. 접속 주소: ${appUrl}\n2. 하단 [처음 오셨나요? 회원가입 신청] 클릭\n3. 소속 부서: ${dName}\n4. 담당 반: 전체\n5. 부장·교역자 초대 코드: ${code}\n\n※ 위 초대 코드를 입력하고 가입하시면 별도 승인 대기 없이 즉시 ${dName} 부서 마스터로 입장하실 수 있습니다.`;
        try {
          await navigator.clipboard.writeText(msg);
          showToast(`${dName} 부장·교역자 초대 안내문이 복사되었습니다.`);
        } catch (_) {
          prompt('아래 안내문을 복사해 전달하세요:', msg);
        }
      });
    });
    listEl.querySelectorAll('.mh-rotate-invite-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const dName = btn.dataset.rotateInvite;
        const dId = state.deptIdMap ? state.deptIdMap[dName] : null;
        if (!confirm(`'${dName}' 부장·교역자 초대 코드를 새로 발급하시겠습니까?\n기존 코드는 더 이상 사용할 수 없습니다.`)) return;
        if (isSupabaseEnv() && dId) {
          const { data: newCode, error } = await supabase.rpc('rotate_director_invite_code', { target_dept_id: dId });
          if (error) { showToast('코드 재발급 실패: ' + error.message); return; }
          if (!masterOverview.inviteCodes) masterOverview.inviteCodes = {};
          masterOverview.inviteCodes[dName] = newCode;
          renderMasterHomeView();
          showToast(`${dName} 새 초대 코드(${newCode})가 발급되었습니다.`);
        }
      });
    });
    listEl.querySelectorAll('.mh-delete-dept-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const targetDept = btn.dataset.deleteDept;
        if (!targetDept) return;
        if (!confirm(`정말 '${targetDept}' 부서를 삭제하시겠습니까?\n해당 부서의 학생 명단·출결·헌금·주보 데이터가 모두 삭제됩니다.`)) return;
        const targetDeptId = state.deptIdMap ? state.deptIdMap[targetDept] : null;
        if (isSupabaseEnv() && targetDeptId) {
          const { error } = await supabase.from('departments').delete().eq('id', targetDeptId);
          if (error) { showToast('부서 삭제 실패: ' + error.message); return; }
        }
        state.departments = state.departments.filter(d => d !== targetDept);
        delete state.deptData[targetDept];
        if (state.deptIdMap) delete state.deptIdMap[targetDept];
        delete masterOverview.byDept[targetDept];
        if (state.deptName === targetDept) {
          state.deptName = state.departments.length > 0 ? state.departments[0] : '';
          state.currentDeptId = (state.deptName && state.deptIdMap) ? (state.deptIdMap[state.deptName] || null) : null;
        }
        saveState();
        renderMasterHomeView();
        showToast(`'${targetDept}' 부서가 삭제되었습니다.`);
      });
    });
    }
  }

  const pendCountEl = document.getElementById('mh-pending-count');
  if (pendCountEl) pendCountEl.textContent = `${pendingAll.length}명 대기 중`;
  const pendEl = document.getElementById('mh-pending-list');
  if (pendEl) {
    if (pendingAll.length === 0) {
      pendEl.innerHTML = '<div class="p-4 rounded-xl bg-slate-50 border border-slate-200 text-center text-xs text-slate-400">현재 전체 부서에 승인 대기 중인 가입 신청이 없습니다.</div>';
    } else {
      pendEl.innerHTML = pendingAll.map(acc => `
        <div class="p-3 rounded-xl bg-amber-50/60 border border-amber-200 flex flex-wrap items-center justify-between gap-2">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-200 text-amber-900">${escapeHtml(acc.dept || state.deptName)}</span>
              <span class="text-xs font-bold text-slate-900">${escapeHtml(acc.name)}</span>
              <span class="text-[11px] text-slate-500">(${escapeHtml(acc.loginId || '')})</span>
            </div>
            <p class="text-[11px] text-slate-600 mt-0.5">희망 반: ${escapeHtml(acc.assignedClass || '미배정')} · 연락처: ${escapeHtml(acc.phone || '-')}</p>
          </div>
          <div class="flex items-center gap-1.5 shrink-0 flex-wrap">
            <button type="button" data-acc-id="${acc.id}" data-approve-role="teacher" class="mh-approve-btn px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold">일반 승인</button>
            <button type="button" data-acc-id="${acc.id}" data-approve-role="officer" class="mh-approve-btn px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold">임원 승인</button>
            <button type="button" data-acc-id="${acc.id}" data-approve-role="director" class="mh-approve-btn px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold">부장·교역자</button>
            <button type="button" data-acc-id="${acc.id}" class="mh-reject-btn px-2 py-1 rounded-lg bg-white border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs font-semibold">거절</button>
          </div>
        </div>
      `).join('');

      pendEl.querySelectorAll('.mh-approve-btn').forEach(btn => {
        btn.addEventListener('click', async () => {
          const target = state.accounts.find(a => a.id === btn.dataset.accId);
          if (!target) return;
          const nextRole = btn.dataset.approveRole || 'teacher';
          const nextClass = (nextRole !== 'teacher' && target.assignedClass === '미배정') ? '전체' : target.assignedClass;
          if (isSupabaseEnv() && isUuid(target.id)) {
            const { error } = await supabase.from('profiles').update({ status: 'approved', role: nextRole, assigned_class: nextClass }).eq('id', target.id);
            if (error) { showToast('승인 실패: ' + error.message); return; }
          }
          target.status = 'approved';
          target.role = nextRole;
          target.title = getRoleTitle(nextRole);
          target.assignedClass = nextClass;
          saveState();
          renderMasterHomeView();
          showToast(`[${target.dept || ''}] ${target.name}님을 ${target.title} 권한으로 승인했습니다.`);
        });
      });

      pendEl.querySelectorAll('.mh-reject-btn').forEach(btn => {
        btn.addEventListener('click', async () => {
          const rmId = btn.dataset.accId;
          if (!confirm('이 가입 신청을 거절(삭제)하시겠습니까?')) return;
          if (isSupabaseEnv() && isUuid(rmId)) {
            const { error } = await sbDeleteAccount(rmId);
            if (error) { showToast('거절 실패: ' + error.message); return; }
          }
          state.accounts = state.accounts.filter(a => a.id !== rmId);
          saveState();
          renderMasterHomeView();
          showToast('가입 신청을 거절(삭제)했습니다.');
        });
      });
    }
  }
  if (window.lucide) lucide.createIcons();
}

function normalizeClassName(cls) {
  const raw = String(cls || '').trim().replace(/\s+/g, '');
  const m = raw.match(/(\d+)(?:학년|-|\.)(\d+)반?$/);
  if (m) return `${m[1]}학년${m[2]}반`;
  return raw;
}

function isSameClass(a, b) {
  const na = normalizeClassName(a);
  const nb = normalizeClassName(b);
  return Boolean(na && nb && na === nb);
}

function getDeptStudents(deptName) {
  if (!deptName || deptName === state.deptName) return state.students;
  const bucket = state.deptData && state.deptData[deptName];
  return bucket && Array.isArray(bucket.students) ? bucket.students : [];
}

function resolveCanonicalClassName(rawCls, deptName) {
  const trimmed = String(rawCls || '').trim();
  if (!trimmed || trimmed === '전체' || trimmed === '미배정') return trimmed;
  const list = getDeptStudents(deptName);
  const match = list.find(s => isSameClass(s.className, trimmed));
  return match ? match.className : trimmed;
}

function getVisibleStudents() {
  if (!state.currentUser) return [];
  if (isAdmin()) return state.students;
  return state.students.filter(s => isSameClass(s.className, state.currentUser.assignedClass));
}

function getVisibleClasses() {
  if (!state.currentUser) return [];
  if (!isAdmin()) return [state.currentUser.assignedClass];
  const set = new Set(state.students.map(s => s.className).filter(Boolean));
  if (state.currentUser.assignedClass && state.currentUser.assignedClass !== '전체') {
    set.add(state.currentUser.assignedClass);
  }
  return ['전체', ...Array.from(set).sort()];
}

function createEmptyDeptBucket() {
  const defDates = getRecentSundaysISO(4);
  return {
    dates: defDates,
    selectedDate: defDates[0],
    students: [],
    records: {},
    offerings: {},
    annualPlans: [],
    meetingMinutes: [],
    weeklyBulletins: {},
    galleryPhotos: [],
    smsHistory: [],
    officerInfo: { pastorName: '', pastorPhone: '', secretaryName: '', secretaryPhone: '' },
    smsConfig: { apiKey: '', userId: '', senderPhone: '', testMode: true }
  };
}

function snapshotCurrentDept() {
  const dept = (state.deptName || '중등1부').trim();
  if (!state.departments.includes(dept)) state.departments.push(dept);
  state.deptData[dept] = {
    dates: state.dates,
    selectedDate: state.selectedDate,
    students: state.students,
    records: state.records,
    offerings: state.offerings,
    annualPlans: state.annualPlans,
    meetingMinutes: state.meetingMinutes,
    weeklyBulletins: state.weeklyBulletins,
    galleryPhotos: state.galleryPhotos,
    smsHistory: state.smsHistory,
    officerInfo: state.officerInfo,
    smsConfig: state.smsConfig
  };
}

function switchActiveDepartment(targetDept, opts = {}) {
  const nextDept = String(targetDept || '').trim();
  if (!nextDept) return;
  if (!opts.skipSnapshot && state.deptName) {
    snapshotCurrentDept();
  }
  if (!state.departments.includes(nextDept)) state.departments.push(nextDept);
  if (!state.deptData[nextDept]) state.deptData[nextDept] = createEmptyDeptBucket();
  const b = state.deptData[nextDept];
  state.deptName = nextDept;
  state.dates = Array.isArray(b.dates) && b.dates.length > 0 ? b.dates.slice().sort((a, b2) => b2.localeCompare(a)) : getRecentSundaysISO(4);
  state.selectedDate = state.dates.includes(b.selectedDate) ? b.selectedDate : state.dates[0];
  state.students = Array.isArray(b.students) ? b.students : [];
  state.records = b.records && typeof b.records === 'object' ? b.records : {};
  state.offerings = b.offerings && typeof b.offerings === 'object' ? b.offerings : {};
  state.annualPlans = Array.isArray(b.annualPlans) ? b.annualPlans : [];
  state.meetingMinutes = Array.isArray(b.meetingMinutes) ? b.meetingMinutes : [];
  state.weeklyBulletins = b.weeklyBulletins && typeof b.weeklyBulletins === 'object' ? b.weeklyBulletins : {};
  state.galleryPhotos = Array.isArray(b.galleryPhotos) ? b.galleryPhotos : [];
  state.smsHistory = Array.isArray(b.smsHistory) ? b.smsHistory : [];
  state.officerInfo = b.officerInfo ? { pastorName: '', pastorPhone: '', secretaryName: '', secretaryPhone: '', ...b.officerInfo } : { pastorName: '', pastorPhone: '', secretaryName: '', secretaryPhone: '' };
  state.smsConfig = b.smsConfig ? { apiKey: '', userId: '', senderPhone: '', testMode: true, ...b.smsConfig } : { apiKey: '', userId: '', senderPhone: '', testMode: true };
  state.selectedClass = (state.currentUser && !isAdmin()) ? state.currentUser.assignedClass : '전체';
  state.rosterClassFilter = (state.currentUser && !isAdmin()) ? state.currentUser.assignedClass : '전체';
  state.bulletinClassFilter = (state.currentUser && !isAdmin()) ? state.currentUser.assignedClass : '전체';
  state.selectedRecipientIds = [];
}

function getSerializableState() {
  snapshotCurrentDept();
  return {
    dates: state.dates,
    accounts: state.accounts,
    students: state.students,
    records: state.records,
    offerings: state.offerings,
    annualPlans: state.annualPlans,
    meetingMinutes: state.meetingMinutes,
    weeklyBulletins: state.weeklyBulletins,
    galleryPhotos: state.galleryPhotos,
    smsHistory: state.smsHistory,
    deptName: state.deptName,
    departments: state.departments,
    deptData: state.deptData,
    officerInfo: state.officerInfo,
    smsConfig: state.smsConfig
  };
}

function applyLoadedPayload(parsed) {
  if (!parsed || typeof parsed !== 'object') return;
  const loadedDept = (typeof parsed.deptName === 'string' && parsed.deptName.trim()) ? parsed.deptName.trim() : state.deptName;
  state.deptName = loadedDept;
  if (Array.isArray(parsed.accounts)) {
    state.accounts = parsed.accounts.map(a => ({
      ...a,
      dept: a.dept || (a.role === 'admin' ? '전체' : loadedDept)
    }));
  }
  if (parsed.deptData && typeof parsed.deptData === 'object' && Object.keys(parsed.deptData).length > 0) {
    state.deptData = parsed.deptData;
    state.departments = Array.isArray(parsed.departments) && parsed.departments.length > 0
      ? Array.from(new Set(parsed.departments.filter(Boolean)))
      : Object.keys(parsed.deptData);
    const target = state.deptData[loadedDept] ? loadedDept : state.departments[0];
    switchActiveDepartment(target, { skipSnapshot: true });
  } else {
    if (Array.isArray(parsed.students)) state.students = parsed.students;
    if (Array.isArray(parsed.dates) && parsed.dates.length > 0) {
      state.dates = parsed.dates.sort((a, b) => b.localeCompare(a));
      if (!state.dates.includes(state.selectedDate)) state.selectedDate = state.dates[0];
    }
    if (parsed.records && typeof parsed.records === 'object') state.records = parsed.records;
    if (parsed.offerings && typeof parsed.offerings === 'object') state.offerings = parsed.offerings;
    if (Array.isArray(parsed.annualPlans)) state.annualPlans = parsed.annualPlans;
    if (Array.isArray(parsed.meetingMinutes)) state.meetingMinutes = parsed.meetingMinutes;
    if (parsed.weeklyBulletins && typeof parsed.weeklyBulletins === 'object') state.weeklyBulletins = parsed.weeklyBulletins;
    if (Array.isArray(parsed.galleryPhotos)) state.galleryPhotos = parsed.galleryPhotos;
    if (Array.isArray(parsed.smsHistory)) state.smsHistory = parsed.smsHistory;
    if (parsed.officerInfo) state.officerInfo = { ...state.officerInfo, ...parsed.officerInfo };
    if (parsed.smsConfig) state.smsConfig = { ...state.smsConfig, ...parsed.smsConfig };
    state.departments = [loadedDept];
    state.deptData = {};
    snapshotCurrentDept();
  }
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) applyLoadedPayload(JSON.parse(raw));
  } catch (e) {}
}

function saveState() {
  const payload = getSerializableState();
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch (e) {}
  if (isGasEnv()) {
    clearTimeout(window.__gasSaveTimer);
    const label = document.getElementById('sync-status-label');
    if (label) label.textContent = '저장 중...';
    window.__gasSaveTimer = setTimeout(() => {
      google.script.run
        .withSuccessHandler(() => {
          if (label) label.textContent = '시트 저장됨';
        })
        .withFailureHandler(() => {
          if (label) label.textContent = '저장 오류';
          showToast('Google 시트 저장 중 오류가 발생했습니다.');
        })
        .saveAppData(JSON.stringify(payload));
    }, 350);
  }
}

async function syncFromSheet(showFeedback = false) {
  const label = document.getElementById('sync-status-label');
  if (!isSupabaseEnv()) {
    if (label) label.textContent = '로컬 모드';
    if (showFeedback) showToast('Supabase 환경 변수가 설정되지 않아 로컬 모드로 동작 중입니다.');
    return;
  }
  await sbLoadBootInfo();
  if (state.currentUser && state.currentDeptId) {
    await sbLoadDepartmentData(state.currentDeptId);
    renderAll();
    if (showFeedback) showToast('클라우드 DB에서 최신 데이터를 불러왔습니다.');
  } else {
    renderLoginScreen();
    if (showFeedback) showToast('최신 부서 목록을 새로고침했습니다.');
  }
  return;
  if (label) label.textContent = '불러오는 중...';
  google.script.run
    .withSuccessHandler(jsonStr => {
      if (jsonStr) {
        try { applyLoadedPayload(JSON.parse(jsonStr)); } catch (e) {}
      }
      if (label) label.textContent = '시트 동기화됨';
      if (state.currentUser) {
        const refreshed = state.accounts.find(a => a.id === state.currentUser.id);
        if (refreshed) state.currentUser = refreshed;
        renderAll();
      } else {
        renderLoginScreen();
        tryAutoLogin();
      }
      if (showFeedback) showToast('Google 시트에서 최신 데이터를 불러왔습니다.');
    })
    .withFailureHandler(() => {
      if (label) label.textContent = '동기화 실패';
      if (showFeedback) showToast('시트 데이터를 불러오지 못했습니다.');
    })
    .getAppData();
}

function showToast(msg) {
  const toast = document.getElementById('toast');
  document.getElementById('toast-message').textContent = msg;
  toast.classList.remove('hidden');
  toast.classList.add('flex');
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => {
    toast.classList.add('hidden');
    toast.classList.remove('flex');
  }, 3000);
}

function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => showToast('클립보드에 복사되었습니다.')).catch(() => fallbackCopy(text));
  } else {
    fallbackCopy(text);
  }
}

function fallbackCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
    showToast('클립보드에 복사되었습니다.');
  } catch (e) {
    showToast('복사에 실패했습니다.');
  }
  document.body.removeChild(ta);
}

function getRecord(date, studentId) {
  const dayMap = state.records[date] || {};
  const rec = dayMap[studentId] || {};
  return {
    status: rec.status || 'unchecked',
    verse: !!rec.verse,
    talent: Number(rec.talent || 0)
  };
}

const NEWCOMER_TARGET_WEEKS = 4;

function getStudentAttendanceCount(studentId) {
  let count = 0;
  Object.keys(state.records || {}).forEach(d => {
    const rec = state.records[d] && state.records[d][studentId];
    if (rec && (rec.status === 'present' || rec.status === 'online')) count++;
  });
  return count;
}

function graduateNewcomer(studentId) {
  const stu = state.students.find(s => s.id === studentId);
  if (!stu) return;
  stu.newcomer = false;
  saveState();
  if (isSupabaseEnv() && isUuid(studentId)) supabase.from('students').update({ is_newcomer: false }).eq('id', studentId).then(() => {});
  renderAll();
  showToast(`${stu.name} 학생이 새친구 정착 완료(일반 재적)로 전환되었습니다!`);
}

function setRecord(date, studentId, patch) {
  if (!state.records[date]) state.records[date] = {};
  const prevCount = getStudentAttendanceCount(studentId);
  const nextRec = { ...getRecord(date, studentId), ...patch };
  state.records[date][studentId] = nextRec;
  const nextCount = getStudentAttendanceCount(studentId);
  saveState();
  if (isSupabaseEnv() && state.currentDeptId && isUuid(studentId)) {
    setSyncLabel('저장 중...');
    supabase.from('attendance_records').upsert({
      dept_id: state.currentDeptId,
      student_id: studentId,
      service_date: date,
      status: nextRec.status,
      verse_checked: nextRec.verse,
      talent_points: nextRec.talent,
      updated_at: new Date().toISOString()
    }, { onConflict: 'student_id,service_date' }).then(({ error }) => {
      setSyncLabel(error ? '저장 오류' : '클라우드 저장됨');
    });
  }
  renderAll();
  const stu = state.students.find(s => s.id === studentId);
  if (stu && stu.newcomer && prevCount < NEWCOMER_TARGET_WEEKS && nextCount >= NEWCOMER_TARGET_WEEKS) {
    showToast(`축하합니다! 새친구 ${stu.name} 학생이 ${NEWCOMER_TARGET_WEEKS}회 출석을 달성했습니다. [정착 전환]을 눌러 일반 재적으로 전환할 수 있습니다.`);
  }
}

function formatDateLabel(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const weekdays = ['일', '월', '화', '수', '목', '금', '토'];
  return `${y}.${String(m).padStart(2, '0')}.${String(d).padStart(2, '0')} (${weekdays[dt.getDay()]})`;
}

function getConsecutiveAbsences(studentId) {
  const candidateDates = [...state.dates]
    .filter(d => !state.selectedDate || d <= state.selectedDate)
    .sort((a, b) => b.localeCompare(a));

  let streak = 0;
  let started = false;
  for (const date of candidateDates) {
    const rec = getRecord(date, studentId);
    if (rec.status === 'absent') {
      streak++;
      started = true;
    } else if (rec.status === 'present' || rec.status === 'online') {
      break;
    } else if (started) {
      const dayMap = state.records[date] || {};
      const anyCheckedThatDay = Object.values(dayMap).some(r => r && r.status && r.status !== 'unchecked');
      if (anyCheckedThatDay) break;
    }
  }
  return streak;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function extractPhone(str) {
  const m = String(str || '').match(/01[0-9]-?\d{3,4}-?\d{4}/);
  return m ? m[0] : '';
}

function getByteLength(str) {
  let bytes = 0;
  for (let i = 0; i < str.length; i++) bytes += str.charCodeAt(i) > 127 ? 2 : 1;
  return bytes;
}

// Auth UI
function renderLoginScreen() {
  const hasAccounts = isSupabaseEnv() ? state.hasRemoteAccounts : state.accounts.length > 0;
  document.getElementById('setup-form').classList.toggle('hidden', hasAccounts);
  const authTabsEl = document.getElementById('auth-mode-tabs'); if (authTabsEl) authTabsEl.classList.add('hidden');
  document.getElementById('login-form').classList.toggle('hidden', !hasAccounts);
  document.getElementById('signup-form').classList.add('hidden');
  setAuthModeTab('login');
  document.getElementById('signup-error-msg').classList.add('hidden');

  document.getElementById('auth-heading').textContent = hasAccounts
    ? '주일온 로그인'
    : '주일온 초기 설정';
  document.getElementById('auth-subheading').innerHTML = hasAccounts
    ? '아이들의 주일을 따뜻하게(溫) 켜는 주일학교 출결·돌봄 공간입니다.<br/>담임 선생님은 본인 담당 반 학생만 열람·관리할 수 있습니다.'
    : '아이들의 주일을 따뜻하게(溫) 켜는 주일학교 출결·돌봄 앱입니다.<br/>먼저 관리자(제작자·임원·교역자) 계정을 등록해 시작하세요.';

  const suDept = document.getElementById('su-dept');
  if (suDept) {
    const depts = state.departments && state.departments.length > 0 ? state.departments : [];
    suDept.innerHTML = '<option value="" disabled selected>소속 부서를 선택해 주세요</option>' +
      depts.map(d => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join('') +
      '<option value="__NEW_DEPT__">+ 새 부서 직접 개설 (부장·교역자 초대 코드 필요)</option>';
    suDept.value = '';
    const newWrap = document.getElementById('su-new-dept-wrap');
    const newInput = document.getElementById('su-new-dept-name');
    if (newWrap) newWrap.classList.add('hidden');
    if (newInput) { newInput.required = false; newInput.value = ''; }
  }
  refreshSignupClassList();
  document.getElementById('login-id-input').value = '';
  document.getElementById('login-pin-input').value = '';
  document.getElementById('login-error-msg').classList.add('hidden');
  if (window.lucide) lucide.createIcons();
}

async function refreshSignupClassList() {
  const suClassList = document.getElementById('signup-class-list');
  const suDept = document.getElementById('su-dept');
  if (!suClassList) return;
  const chosenDept = suDept ? suDept.value : '';
  if (!chosenDept) {
    suClassList.innerHTML = '';
    return;
  }
  if (isSupabaseEnv() && state.deptIdMap[chosenDept]) {
    const { data } = await supabase.rpc('get_public_dept_classes', { target_dept_id: state.deptIdMap[chosenDept] });
    if (Array.isArray(data)) {
      suClassList.innerHTML = data.map(c => `<option value="${escapeHtml(c)}"></option>`).join('');
      return;
    }
  }
  const list = getDeptStudents(chosenDept);
  const clsSet = new Set(list.map(s => s.className).filter(Boolean));
  suClassList.innerHTML = Array.from(clsSet).sort().map(c => `<option value="${escapeHtml(c)}"></option>`).join('');
}

function loginAs(account) {
  state.currentUser = account;
  if (account.role !== 'admin' && account.dept && account.dept !== '전체') {
    if (state.deptName !== account.dept) switchActiveDepartment(account.dept);
  } else if (!state.departments.includes(state.deptName)) {
    switchActiveDepartment(state.departments[0] || state.deptName);
  }
  const defaultClass = account.assignedClass && account.assignedClass !== '전체'
    ? account.assignedClass
    : '전체';
  state.selectedClass = defaultClass;
  state.bulletinClassFilter = defaultClass;
  state.selectedRecipientIds = [];
  state.activeTab = 'attendance';

  if (account.role === 'admin') {
    openMasterHome();
    showToast(`${account.name}(${account.title})님 환영합니다.`);
    return;
  }
  const mhView = document.getElementById('master-home-view');
  if (mhView) mhView.classList.add('hidden');
  document.getElementById('login-screen').classList.add('hidden');
  document.getElementById('app-shell').classList.remove('hidden');

  applyRolePermissionsUI();
  switchTab(isAdmin() ? 'analytics' : 'attendance');
  renderAll();
  showToast(`${account.name}(${account.title})님 환영합니다.`);
}

async function logout() {
  if (isSupabaseEnv()) { try { await supabase.auth.signOut(); } catch (err) {} }
  try { localStorage.removeItem(SESSION_KEY); } catch (err) {}
  state.currentUser = null;
  state.selectedRecipientIds = [];
  const mhView = document.getElementById('master-home-view');
  if (mhView) mhView.classList.add('hidden');
  document.getElementById('app-shell').classList.add('hidden');
  document.getElementById('login-screen').classList.remove('hidden');
  renderLoginScreen();
  showToast('로그아웃되었습니다.');
}

function applyRolePermissionsUI() {
  const user = state.currentUser;
  if (!user) return;
  const admin = isAdmin();

  const curDeptLabel = state.deptName || '주일학교';
  const deptBadge = document.getElementById('header-dept-badge');
  if (deptBadge) {
    deptBadge.textContent = curDeptLabel;
    deptBadge.classList.remove('hidden');
  }
  const masterBtn = document.getElementById('open-master-btn');
  if (masterBtn) {
    masterBtn.classList.toggle('hidden', !isSystemAdmin());
    const totalPending = state.accounts.filter(a => a.status === 'pending').length;
    const dot = document.getElementById('master-pending-dot');
    if (dot) {
      dot.textContent = String(totalPending);
      dot.classList.toggle('hidden', totalPending === 0);
    }
  }
  const badge = document.getElementById('current-user-badge');
  badge.textContent = admin
    ? `${user.name} · ${user.title}${user.assignedClass && user.assignedClass !== '전체' ? ' (' + user.assignedClass + ')' : ' (전체)'}`
    : `${user.assignedClass} · ${user.name} (담임)`;

  document.getElementById('header-scope-subtitle').textContent = admin
    ? '임원 · 교역자 · 관리자 통합 관리 모드'
    : `${user.assignedClass} 전용 출석 체크 · 누적 시상 · 반 학부모 문자`;

  document.getElementById('nav-teacher').classList.toggle('hidden', admin);
  document.getElementById('nav-admin').classList.toggle('hidden', !admin);
  document.querySelectorAll('.admin-only-roster').forEach(el => el.classList.toggle('hidden', !admin));
  const banner = document.getElementById('teacher-isolation-banner');
  banner.classList.toggle('hidden', admin);
  if (!admin) {
    document.getElementById('teacher-isolation-text').textContent =
      `${user.assignedClass} 담임 권한으로 로그인했습니다. 본인 반 학생 정보만 표시되며 다른 반 명단은 접근이 차단됩니다.`;
  }

  document.getElementById('bulletin-scope-desc').textContent = admin
    ? '중등1부 전체 또는 반별 학부모에게 주보 PNG 첨부 문자를 발송할 수 있습니다.'
    : `${user.assignedClass} 학부모님께만 단체 광고·주보 문자를 발송할 수 있습니다.`;

  document.getElementById('roster-title-heading').textContent = admin
    ? '중등1부 전체 학생 명단 및 엑셀(CSV) 관리'
    : `${user.assignedClass} 학생 명단 및 엑셀(CSV) 관리`;
  document.getElementById('roster-table-label').textContent = admin
    ? '중등1부 전체 재적 명단'
    : `${user.assignedClass} 재적 명단`;
}

// Direct SMS helper via Google Apps Script (Aligo)
function triggerDirectSms(recipients, message, images = [], logMeta = null) {
  const validPhones = recipients.map(r => extractPhone(r.phone || r)).filter(Boolean);
  if (validPhones.length === 0) {
    showToast('발송할 유효한 휴대폰 번호가 없습니다.');
    return;
  }
  if (!message.trim()) {
    showToast('발송할 문자 내용을 입력해 주세요.');
    return;
  }

  const cfg = state.smsConfig || {};
  const hasApiConfig = !!(cfg.apiKey && cfg.userId && cfg.senderPhone);

  const recordHistory = (modeLabel) => {
    if (!logMeta) return;
    const now = new Date();
    const sentAt = `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, '0')}.${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    state.smsHistory.unshift({
      id: 'sms_' + Date.now(),
      sentAt,
      senderName: state.currentUser ? state.currentUser.name : '',
      scopeClass: isAdmin() ? '' : state.currentUser.assignedClass,
      count: validPhones.length,
      recipientsPreview: `${logMeta.recipientsPreview} (${modeLabel})`,
      imageNames: images.map(i => i.name),
      message
    });
    saveState();
    renderSmsHistory();
  };

  if (isSupabaseEnv() && state.currentDeptId) {
    const now = new Date();
    const sentAt = `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, '0')}.${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    if (!hasApiConfig) {
      showToast('임원 · 교역자 탭에서 알리고(Aligo) API 키와 발신번호를 먼저 저장해 주세요.');
      return;
    }
    showToast(`${validPhones.length}명에게 웹앱 문자 발송을 요청 중입니다...`);
    const firstImage = images.length > 0 ? { name: images[0].name, dataUrl: images[0].dataUrl } : null;
    fetch('/api/send-sms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phones: validPhones, message, image: firstImage, config: cfg })
    }).then(r => r.json()).then(res => {
      if (res && res.ok) {
        recordHistory(cfg.testMode ? 'API 테스트 발송' : 'API 실제 발송');
        supabase.from('sms_history').insert({
          dept_id: state.currentDeptId,
          sent_at: sentAt,
          sender_name: state.currentUser ? state.currentUser.name : '',
          scope_class: isAdmin() ? '' : state.currentUser.assignedClass,
          recipient_count: validPhones.length,
          recipients_preview: `${logMeta ? logMeta.recipientsPreview : ''} (${cfg.testMode ? 'API 테스트 발송' : 'API 실제 발송'})`,
          image_names_json: images.map(i => i.name),
          message
        }).then(() => {});
        showToast(res.message || `${validPhones.length}명에게 문자를 발송했습니다.`);
      } else {
        showToast(`발송 실패: ${(res && res.error) || 'API 설정을 확인해 주세요.'}`);
      }
    }).catch(() => showToast('문자 발송 요청 중 오류가 발생했습니다.'));
    return;
  }
  if (!isGasEnv()) {
    recordHistory('로컬 미리보기 기록');
    showToast('현재 로컬 미리보기 모드입니다.');
    return;
  }

  if (!hasApiConfig) {
    showToast('임원 · 교역자 탭에서 알리고(Aligo) API 키와 발신번호를 먼저 저장해 주세요.');
    return;
  }

  showToast(`${validPhones.length}명에게 웹앱 문자 발송을 요청 중입니다...`);
  const firstImage = images.length > 0 ? { name: images[0].name, dataUrl: images[0].dataUrl } : null;

  google.script.run
    .withSuccessHandler(res => {
      if (res && res.ok) {
        recordHistory(cfg.testMode ? 'API 테스트 발송' : 'API 실제 발송');
        showToast(res.message || `${validPhones.length}명에게 문자를 발송했습니다.`);
      } else {
        showToast(`발송 실패: ${(res && res.error) || 'API 설정을 확인해 주세요.'}`);
      }
    })
    .withFailureHandler(err => {
      showToast('문자 발송 요청 중 오류가 발생했습니다.');
    })
    .sendDirectSms(JSON.stringify({
      phones: validPhones,
      message,
      image: firstImage,
      config: cfg
    }));
}

// Tab 1: Attendance
function renderDateSelect() {
  const select = document.getElementById('date-select');
  select.innerHTML = '';
  state.dates.forEach(d => {
    const opt = document.createElement('option');
    opt.value = d;
    opt.textContent = formatDateLabel(d);
    if (d === state.selectedDate) opt.selected = true;
    select.appendChild(opt);
  });
}

function renderClassPills() {
  const container = document.getElementById('class-filter-pills');
  const visible = getVisibleStudents();

  if (!isAdmin()) {
    const cls = state.currentUser.assignedClass;
    state.selectedClass = cls;
    container.innerHTML = `
      <span class="px-3 py-1.5 rounded-full text-xs font-semibold bg-indigo-600 text-white border border-indigo-600 shadow-sm inline-flex items-center gap-1.5">
        <i data-lucide="lock" class="w-3 h-3"></i>
        <span>${escapeHtml(cls)} 전용 (${visible.length}명)</span>
      </span>
    `;
    return;
  }

  const classes = getVisibleClasses();
  if (!classes.includes(state.selectedClass)) state.selectedClass = '전체';

  container.innerHTML = classes.map(cls => {
    const active = cls === state.selectedClass;
    const count = cls === '전체' ? visible.length : visible.filter(s => isSameClass(s.className, cls)).length;
    return `
      <button type="button" data-class="${escapeHtml(cls)}"
        class="class-pill px-3 py-1.5 rounded-full text-xs font-semibold transition whitespace-nowrap border ${
          active ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm' : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
        }">
        ${escapeHtml(cls)} (${count})
      </button>
    `;
  }).join('');

  container.querySelectorAll('.class-pill').forEach(btn => {
    btn.addEventListener('click', () => {
      state.selectedClass = btn.dataset.class;
      renderAttendanceTab();
    });
  });
}

function renderKPIs() {
  const visible = getVisibleStudents();
  const targetStudents = state.selectedClass === '전체'
    ? visible
    : visible.filter(s => isSameClass(s.className, state.selectedClass));

  const total = targetStudents.length;
  let present = 0, online = 0, absent = 0, unchecked = 0, verseCount = 0, newcomerCount = 0, talentSum = 0;

  targetStudents.forEach(s => {
    if (s.newcomer) newcomerCount++;
    const rec = getRecord(state.selectedDate, s.id);
    if (rec.status === 'present') present++;
    else if (rec.status === 'online') online++;
    else if (rec.status === 'absent') absent++;
    else unchecked++;
    if (rec.verse) verseCount++;
    talentSum += rec.talent;
  });

  const attended = present + online;
  const rate = total > 0 ? Math.round((attended / total) * 100) : 0;

  document.getElementById('kpi-total').textContent = `${total}명`;
  document.getElementById('kpi-class-label').textContent = state.selectedClass === '전체' ? '중등1부 전체 기준' : `${state.selectedClass} 기준`;
  document.getElementById('kpi-present').textContent = `${attended}명`;
  document.getElementById('kpi-present-detail').textContent = `현장 ${present} · 온라인 ${online}`;
  document.getElementById('kpi-rate').textContent = `${rate}%`;
  document.getElementById('kpi-absent-detail').textContent = `결석 ${absent} · 미체크 ${unchecked}`;
  document.getElementById('kpi-special').textContent = `${talentSum}달란트`;
  document.getElementById('kpi-special-detail').textContent = `암송 ${verseCount}명 · 새친구 ${newcomerCount}명`;
}

function renderAttendanceList() {
  const list = document.getElementById('attendance-list');
  const query = state.searchQuery.trim().toLowerCase();
  const visible = getVisibleStudents();

  const filtered = visible.filter(s => {
    if (state.selectedClass !== '전체' && s.className !== state.selectedClass) return false;
    if (query) {
      const hay = `${s.name} ${s.className} ${s.school || ''} ${s.parent} ${s.teacher} ${s.note}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    const rec = getRecord(state.selectedDate, s.id);
    if (state.statusFilter !== 'all' && rec.status !== state.statusFilter) return false;
    return true;
  });

  document.getElementById('filtered-count-label').textContent = `${filtered.length}명 표시 중`;

  if (visible.length === 0) {
    list.innerHTML = `
      <div class="py-12 px-4 text-center space-y-2">
        <p class="text-sm font-semibold text-slate-600">아직 등록된 학생이 없습니다.</p>
        <p class="text-xs text-slate-400">상단 <strong>명단 · 엑셀</strong> 탭에서 학생을 직접 추가하거나 CSV 명단을 불러와 시작해 보세요.</p>
      </div>
    `;
    return;
  }

  if (filtered.length === 0) {
    list.innerHTML = `<div class="py-12 text-center text-slate-400 text-sm">조건에 맞는 학생이 없습니다.</div>`;
    return;
  }

  list.innerHTML = filtered.map(s => {
    const rec = getRecord(state.selectedDate, s.id);
    const streak = getConsecutiveAbsences(s.id);
    const phone = extractPhone(s.parent);

    return `
      <div class="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition">
        <div class="flex items-start gap-3">
          <button type="button" data-avatar-sid="${s.id}" class="avatar-view-btn w-11 h-11 rounded-full overflow-hidden bg-indigo-50 text-indigo-700 font-bold text-sm flex items-center justify-center shrink-0 border border-indigo-100 shadow-sm">
            ${s.photo ? `<img src="${s.photo}" alt="${escapeHtml(s.name)}" class="w-full h-full object-cover" />` : escapeHtml((s.name || '?').slice(0, 1))}
          </button>
          <div class="space-y-1 min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <span class="font-bold text-slate-900 text-base">${escapeHtml(s.name)}</span>
            ${s.gender ? `<span class="px-1.5 py-0.5 rounded text-[11px] font-bold ${s.gender === '남' ? 'bg-sky-50 text-sky-700' : 'bg-rose-50 text-rose-700'}">${escapeHtml(s.gender)}</span>` : ''}
            <span class="px-2 py-0.5 rounded-md text-xs font-semibold bg-indigo-50 text-indigo-700">${escapeHtml(s.className)}</span>
            ${s.school ? `<span class="px-2 py-0.5 rounded-md text-xs font-medium bg-slate-100 text-slate-700">${escapeHtml(s.school)}</span>` : ''}
            ${s.grade ? `<span class="text-xs text-slate-500">${escapeHtml(s.grade)}</span>` : ''}
            ${s.newcomer ? (() => {
              const attCnt = getStudentAttendanceCount(s.id);
              return attCnt >= NEWCOMER_TARGET_WEEKS
                ? `<button type="button" data-grad-sid="${s.id}" class="grad-newcomer-btn px-2 py-0.5 rounded-full text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm transition">새친구 ${attCnt}회 달성 · 정착 전환</button>`
                : `<span class="px-2 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-800">새친구 (${attCnt}/${NEWCOMER_TARGET_WEEKS}회)</span>`;
            })() : ''}
            ${streak >= 2 ? `<span class="px-2 py-0.5 rounded-full text-xs font-semibold bg-rose-100 text-rose-700">${streak}주 연속 결석</span>` : ''}
          </div>
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
            ${s.teacher ? `<span>담임: ${escapeHtml(s.teacher)}</span>` : ''}
            ${s.parent ? `<span>보호자: ${escapeHtml(s.parent)}</span>` : ''}
            ${s.note ? `<span class="text-slate-600 font-medium">· ${escapeHtml(s.note)}</span>` : ''}
          </div>
          </div>
        </div>

        <div class="w-full sm:w-auto flex flex-col sm:flex-row sm:items-center gap-2">
          <div class="grid grid-cols-3 sm:flex gap-1.5">
            <button type="button" data-id="${s.id}" data-status="present" class="status-btn py-2 sm:py-1.5 px-2.5 sm:px-3 rounded-xl text-xs font-semibold border transition text-center whitespace-nowrap ${
              rec.status === 'present' ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm' : 'bg-white text-slate-600 border-slate-200 hover:bg-emerald-50 hover:text-emerald-700'
            }">현장 출석</button>
            <button type="button" data-id="${s.id}" data-status="online" class="status-btn py-2 sm:py-1.5 px-2.5 sm:px-3 rounded-xl text-xs font-semibold border transition text-center whitespace-nowrap ${
              rec.status === 'online' ? 'bg-sky-600 text-white border-sky-600 shadow-sm' : 'bg-white text-slate-600 border-slate-200 hover:bg-sky-50 hover:text-sky-700'
            }">온라인</button>
            <button type="button" data-id="${s.id}" data-status="absent" class="status-btn py-2 sm:py-1.5 px-2.5 sm:px-3 rounded-xl text-xs font-semibold border transition text-center whitespace-nowrap ${
              rec.status === 'absent' ? 'bg-rose-600 text-white border-rose-600 shadow-sm' : 'bg-white text-slate-600 border-slate-200 hover:bg-rose-50 hover:text-rose-700'
            }">결석</button>
          </div>
          <div class="flex items-center gap-1.5 justify-between sm:justify-start">
            <div class="flex items-center gap-1.5">
              <button type="button" data-id="${s.id}" class="verse-btn px-3 py-1.5 rounded-xl text-xs font-semibold border transition whitespace-nowrap ${
                rec.verse ? 'bg-amber-500 text-white border-amber-500 shadow-sm' : 'bg-white text-slate-500 border-slate-200 hover:bg-amber-50 hover:text-amber-700'
              }" title="말씀 암송 / 공과 완료 체크">암송</button>
              <div class="inline-flex items-center rounded-xl border border-amber-200 bg-amber-50/60 overflow-hidden" title="금주 달란트 적립">
                <button type="button" data-id="${s.id}" data-delta="-1" class="talent-btn px-2.5 py-1.5 text-xs font-bold text-amber-800 hover:bg-amber-100 transition">-</button>
                <span class="px-1.5 text-xs font-bold text-amber-900 min-w-[38px] text-center">${rec.talent}T</span>
                <button type="button" data-id="${s.id}" data-delta="1" class="talent-btn px-2.5 py-1.5 text-xs font-bold text-amber-800 hover:bg-amber-100 transition">+</button>
              </div>
            </div>
            ${phone ? `<button type="button" data-id="${s.id}" class="quick-care-btn px-3 py-1.5 rounded-xl text-xs font-semibold border border-slate-200 bg-white text-indigo-600 hover:bg-indigo-50 transition whitespace-nowrap">안부문자</button>` : ''}
          </div>
        </div>
      </div>
    `;
  }).join('');

  list.querySelectorAll('.status-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.id;
      const next = btn.dataset.status;
      const cur = getRecord(state.selectedDate, id).status;
      setRecord(state.selectedDate, id, { status: cur === next ? 'unchecked' : next });
    });
  });

  list.querySelectorAll('.verse-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.id;
      setRecord(state.selectedDate, id, { verse: !getRecord(state.selectedDate, id).verse });
    });
  });

  list.querySelectorAll('.talent-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.id;
      const delta = Number(btn.dataset.delta);
      const next = Math.max(0, getRecord(state.selectedDate, id).talent + delta);
      setRecord(state.selectedDate, id, { talent: next });
    });
  });

  list.querySelectorAll('.quick-care-btn').forEach(btn => {
    btn.addEventListener('click', () => openCareModal(btn.dataset.id));
  });
  list.querySelectorAll('.grad-newcomer-btn').forEach(btn => {
    btn.addEventListener('click', () => graduateNewcomer(btn.dataset.gradSid));
  });
  list.querySelectorAll('.avatar-view-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const stu = state.students.find(x => x.id === btn.dataset.avatarSid);
      if (stu && stu.photo) openLightbox(stu.photo, `${stu.name} (${stu.className})`, stu.school || '', null);
    });
  });
}

function renderAttendanceTab() {
  renderDateSelect();
  renderClassPills();
  renderKPIs();
  renderAttendanceList();
}

// Tab 2: Admin / Officer / Pastor Only
function formatWon(n) {
  return Number(n || 0).toLocaleString('ko-KR') + '원';
}

function getQuarterOfDate(dateStr) {
  const m = Number(String(dateStr).split('-')[1] || 1);
  return Math.ceil(m / 3);
}

function getOffering(date) {
  const o = (state.offerings && state.offerings[date]) || {};
  const hasCats = o.sunday !== undefined || o.thanksgiving !== undefined || o.tithe !== undefined || o.other !== undefined;
  const sunday = hasCats ? Number(o.sunday || 0) : Number(o.general || o.amount || 0);
  const thanksgiving = Number(o.thanksgiving || 0);
  const tithe = Number(o.tithe || 0);
  const other = hasCats ? Number(o.other || 0) : Number(o.special || 0);
  return {
    sunday,
    thanksgiving,
    tithe,
    other,
    total: sunday + thanksgiving + tithe + other,
    handler: o.handler || '',
    pastorConfirmed: !!o.pastorConfirmed,
    directorConfirmed: !!o.directorConfirmed,
    note: o.note || ''
  };
}

function updateOfferingLiveTotal() {
  const s = Number(document.getElementById('off-sunday').value || 0);
  const t = Number(document.getElementById('off-thanksgiving').value || 0);
  const ti = Number(document.getElementById('off-tithe').value || 0);
  const o = Number(document.getElementById('off-other').value || 0);
  document.getElementById('off-live-total').textContent = formatWon(s + t + ti + o);
}

function getQuarterlyOfferingSums(yearStr) {
  const q = { 1: 0, 2: 0, 3: 0, 4: 0 };
  Object.keys(state.offerings || {}).forEach(d => {
    if (!d.startsWith(yearStr + '-')) return;
    const qr = getQuarterOfDate(d);
    q[qr] += getOffering(d).total;
  });
  return { ...q, yearTotal: q[1] + q[2] + q[3] + q[4] };
}

function renderOfferingsPanel() {
  if (!isAdmin()) return;
  const curDate = state.selectedDate;
  const curYear = curDate.split('-')[0];
  const curQuarter = getQuarterOfDate(curDate);
  const curOff = getOffering(curDate);
  const sums = getQuarterlyOfferingSums(curYear);

  document.getElementById('offering-date-subtitle').textContent = `${formatDateLabel(curDate)} 기준 주일·감사·십일조·기타헌금 입력 및 자동 합계`;
  document.getElementById('off-kpi-date-label').textContent = curDate.slice(5).replace('-', '/');
  document.getElementById('off-kpi-quarter-label').textContent = `${curYear}년 ${curQuarter}분기`;
  document.getElementById('off-kpi-year-label').textContent = `${curYear}년`;
  document.getElementById('off-kpi-week').textContent = formatWon(curOff.total);
  document.getElementById('off-kpi-quarter').textContent = formatWon(sums[curQuarter]);
  document.getElementById('off-kpi-year').textContent = formatWon(sums.yearTotal);

  document.getElementById('off-q1-sum').textContent = formatWon(sums[1]);
  document.getElementById('off-q2-sum').textContent = formatWon(sums[2]);
  document.getElementById('off-q3-sum').textContent = formatWon(sums[3]);
  document.getElementById('off-q4-sum').textContent = formatWon(sums[4]);

  document.getElementById('off-sunday').value = curOff.sunday || '';
  document.getElementById('off-thanksgiving').value = curOff.thanksgiving || '';
  document.getElementById('off-tithe').value = curOff.tithe || '';
  document.getElementById('off-other').value = curOff.other || '';
  updateOfferingLiveTotal();
  document.getElementById('off-handler').value = curOff.handler || '';
  document.getElementById('off-pastor-check').checked = curOff.pastorConfirmed;
  document.getElementById('off-director-check').checked = curOff.directorConfirmed;
  document.getElementById('off-note').value = curOff.note || '';

  const histBody = document.getElementById('offering-history-body');
  const datesAsc = Object.keys(state.offerings || {})
    .filter(d => {
      const o = getOffering(d);
      return o.total > 0 || o.note || o.handler || o.pastorConfirmed || o.directorConfirmed;
    })
    .sort((a, b) => a.localeCompare(b));

  if (datesAsc.length === 0) {
    histBody.innerHTML = `<tr><td colspan="12" class="py-6 text-center text-slate-400">아직 기록된 헌금 내역이 없습니다. 위 항목에 금주 헌금을 입력해 보세요.</td></tr>`;
  } else {
    const runningByYear = {};
    const enriched = datesAsc.map(d => {
      const y = d.split('-')[0];
      const o = getOffering(d);
      runningByYear[y] = (runningByYear[y] || 0) + o.total;
      return { date: d, quarter: getQuarterOfDate(d), ...o, cumulative: runningByYear[y] };
    }).reverse();

    histBody.innerHTML = enriched.slice(0, 12).map(row => `
      <tr class="hover:bg-slate-50/70">
        <td class="py-2 px-3 font-semibold text-slate-800">${escapeHtml(formatDateLabel(row.date))}</td>
        <td class="py-2 px-3 text-center"><span class="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 font-semibold">${row.quarter}분기</span></td>
        <td class="py-2 px-3 text-right text-slate-600">${formatWon(row.sunday)}</td>
        <td class="py-2 px-3 text-right text-slate-600">${formatWon(row.thanksgiving)}</td>
        <td class="py-2 px-3 text-right text-slate-600">${formatWon(row.tithe)}</td>
        <td class="py-2 px-3 text-right text-slate-600">${formatWon(row.other)}</td>
        <td class="py-2 px-3 text-right font-bold text-emerald-700">${formatWon(row.total)}</td>
        <td class="py-2 px-3 text-right font-semibold text-slate-700">${formatWon(row.cumulative)}</td>
        <td class="py-2 px-3 text-slate-700 font-medium">${escapeHtml(row.handler || '-')}</td>
        <td class="py-2 px-3 text-center">${row.pastorConfirmed ? '<span class="px-1.5 py-0.5 rounded-full bg-indigo-100 text-indigo-700 font-bold">확인</span>' : '<span class="text-slate-400">미확인</span>'}</td>
        <td class="py-2 px-3 text-center">${row.directorConfirmed ? '<span class="px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold">확인</span>' : '<span class="text-slate-400">미확인</span>'}</td>
        <td class="py-2 px-3 text-slate-500">${escapeHtml(row.note || '-')}</td>
      </tr>
    `).join('');
  }
}

function renderOfficerDashboard() {
  if (!isAdmin()) return;
  renderOfferingsPanel();
  document.getElementById('dept-name-input').value = state.deptName || '중등1부';
  document.getElementById('pastor-name-input').value = state.officerInfo.pastorName || '';
  document.getElementById('pastor-phone-input').value = state.officerInfo.pastorPhone || '';
  document.getElementById('secretary-name-input').value = state.officerInfo.secretaryName || '';
  document.getElementById('secretary-phone-input').value = state.officerInfo.secretaryPhone || '';

  // SMS API config fields
  const cfg = state.smsConfig || {};
  document.getElementById('sms-api-key').value = cfg.apiKey || '';
  document.getElementById('sms-user-id').value = cfg.userId || '';
  document.getElementById('sms-sender-phone').value = cfg.senderPhone || '';
  document.getElementById('sms-test-mode').checked = cfg.testMode !== false;
  const badge = document.getElementById('sms-api-status-badge');
  const ready = !!(cfg.apiKey && cfg.userId && cfg.senderPhone);
  badge.textContent = ready ? (cfg.testMode ? '연동됨 (테스트 모드)' : '실발송 연동됨') : '미설정';
  badge.className = `px-2.5 py-1 rounded-full text-xs font-semibold ${ready ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-slate-100 text-slate-600'}`;

  const tbody = document.getElementById('officer-class-table-body');
  const classes = getVisibleClasses().filter(c => c !== '전체');

  if (classes.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="py-6 text-center text-xs text-slate-400">등록된 반과 학생이 아직 없습니다.</td></tr>`;
  } else {
    tbody.innerHTML = classes.map(cls => {
      const members = state.students.filter(s => s.className === cls);
      const teachers = Array.from(new Set(members.map(m => m.teacher).filter(Boolean))).join(', ') || '-';
      let present = 0, online = 0, absent = 0, unchecked = 0;
      members.forEach(s => {
        const st = getRecord(state.selectedDate, s.id).status;
        if (st === 'present') present++;
        else if (st === 'online') online++;
        else if (st === 'absent') absent++;
        else unchecked++;
      });
      const attended = present + online;
      const rate = members.length > 0 ? Math.round((attended / members.length) * 100) : 0;
      const statusBadge = members.length === 0
        ? `<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-500">학생 없음</span>`
        : (unchecked === 0
          ? `<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">체크 완료</span>`
          : `<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">미체크 ${unchecked}명</span>`);

      return `
        <tr class="hover:bg-slate-50/70">
          <td class="py-2.5 px-3.5 font-bold text-slate-900">${escapeHtml(cls)}</td>
          <td class="py-2.5 px-3.5 text-slate-600">${escapeHtml(teachers)}</td>
          <td class="py-2.5 px-3.5 text-center font-medium text-slate-700">${members.length}명</td>
          <td class="py-2.5 px-3.5 text-center font-semibold text-emerald-700">${attended}명 <span class="text-[11px] font-normal text-slate-500">(${present}/${online})</span></td>
          <td class="py-2.5 px-3.5 text-center text-rose-600 font-medium">${absent}명</td>
          <td class="py-2.5 px-3.5 text-center font-bold text-indigo-700">${rate}%</td>
          <td class="py-2.5 px-3.5 text-right">${statusBadge}</td>
        </tr>
      `;
    }).join('');
  }

  // Accounts Table (Scoped to current department; pending signups shown first!)
  const scopedAccounts = state.accounts.filter(a => {
    const aDept = a.dept || state.deptName;
    if (isSystemAdmin()) return a.role === 'admin' || aDept === state.deptName;
    return a.role !== 'admin' && aDept === state.deptName;
  });
  const pendingCount = scopedAccounts.filter(a => a.status === 'pending').length;
  const pendingBadge = document.getElementById('pending-accounts-badge');
  pendingBadge.classList.toggle('hidden', pendingCount === 0);
  pendingBadge.textContent = `승인 대기 ${pendingCount}명`;

  const canApprove = canApproveAccounts();
  const addAccBtn = document.getElementById('open-add-account-btn');
  if (addAccBtn) addAccBtn.classList.toggle('hidden', !canApprove);

  const sortedAccounts = [...scopedAccounts].sort((a, b) => (a.status === 'pending' ? -1 : 1) - (b.status === 'pending' ? -1 : 1));
  const accBody = document.getElementById('accounts-table-body');
  accBody.innerHTML = sortedAccounts.map(acc => {
    const isSelf = state.currentUser && acc.id === state.currentUser.id;
    const isPending = acc.status === 'pending';
    const roleBadgeCls = acc.role === 'admin'
      ? 'bg-slate-900 text-white'
      : (acc.role === 'director'
        ? 'bg-indigo-600 text-white'
        : (acc.role === 'officer' ? 'bg-amber-100 text-amber-800' : 'bg-indigo-50 text-indigo-700'));
    return `
      <tr class="hover:bg-slate-50/70 ${isPending ? 'bg-amber-50/60' : ''}">
        <td class="py-2.5 px-3.5 font-bold text-slate-900">${escapeHtml(acc.name)} ${acc.loginId ? `<span class="text-xs font-normal text-slate-400">(${escapeHtml(acc.loginId)})</span>` : ''} ${isSelf ? '<span class="ml-1 text-[11px] text-indigo-600">(현재 로그인)</span>' : ''}</td>
        <td class="py-2.5 px-3.5">
          <span class="px-2 py-0.5 rounded-full text-[11px] font-semibold ${roleBadgeCls}">
            ${escapeHtml(getRoleTitle(acc.role))}
          </span>
        </td>
        <td class="py-2.5 px-3.5 text-slate-700">${escapeHtml(acc.role !== 'teacher' ? (acc.assignedClass && acc.assignedClass !== '전체' ? acc.assignedClass + ' + 전체 열람' : '전체 반 열람') : acc.assignedClass + ' 전용')}</td>
        <td class="py-2.5 px-3.5 text-xs text-slate-600">${escapeHtml(acc.phone || '-')}</td>
        <td class="py-2.5 px-3.5 text-center">
          ${isPending
            ? '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-700">승인 대기</span>'
            : '<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700">승인됨</span>'}
        </td>
        <td class="py-2.5 px-3.5 text-right whitespace-nowrap">
          ${canApprove ? `
            ${isPending ? `<button type="button" data-acc-id="${acc.id}" data-approve-role="teacher" class="approve-acc-btn px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold mr-1">일반 승인</button><button type="button" data-acc-id="${acc.id}" data-approve-role="officer" class="approve-acc-btn px-2 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold mr-1">임원 승인</button><button type="button" data-acc-id="${acc.id}" data-approve-role="director" class="approve-acc-btn px-2 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold mr-2">부장·교역자</button>` : ''}
            <button type="button" data-acc-id="${acc.id}" class="edit-acc-btn text-xs font-semibold text-indigo-600 hover:text-indigo-800 mr-2">수정</button>
            ${isSelf ? '' : `<button type="button" data-acc-id="${acc.id}" class="delete-acc-btn text-xs font-semibold text-rose-600 hover:text-rose-800">${isPending ? '거절' : '삭제'}</button>`}
          ` : '<span class="text-xs text-slate-400">열람 전용</span>'}
        </td>
      </tr>
    `;
  }).join('');

  accBody.querySelectorAll('.approve-acc-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (!canApproveAccounts()) return;
      const target = state.accounts.find(a => a.id === btn.dataset.accId);
      if (target) {
        const nextRole = btn.dataset.approveRole || 'teacher';
        const nextClass = (nextRole !== 'teacher' && target.assignedClass === '미배정') ? '전체' : target.assignedClass;
        if (isSupabaseEnv() && isUuid(target.id)) {
          const { error } = await supabase.from('profiles').update({ status: 'approved', role: nextRole, assigned_class: nextClass }).eq('id', target.id);
          if (error) {
            showToast('승인 처리 실패: ' + error.message);
            return;
          }
        }
        target.status = 'approved';
        target.role = nextRole;
        target.title = getRoleTitle(nextRole);
        target.assignedClass = nextClass;
        saveState();
        renderOfficerDashboard();
        showToast(`${target.name}님을 [${target.title}] 권한으로 승인했습니다.`);
      }
    });
  });
  accBody.querySelectorAll('.edit-acc-btn').forEach(btn => {
    btn.addEventListener('click', () => openAccountModal(btn.dataset.accId));
  });
  accBody.querySelectorAll('.delete-acc-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const rmId = btn.dataset.accId;
      const acc = state.accounts.find(a => a.id === rmId);
      if (!confirm(`'${acc ? acc.name : '해당'}' 계정을 정말 삭제(거절)하시겠습니까?`)) return;
      if (isSupabaseEnv() && isUuid(rmId)) {
        const { error } = await sbDeleteAccount(rmId);
        if (error) {
          showToast('계정 삭제 실패: ' + error.message);
          return;
        }
      }
      state.accounts = state.accounts.filter(a => a.id !== rmId);
      saveState();
      renderOfficerDashboard();
      if (isSystemAdmin()) renderMasterConsole();
      showToast('계정이 삭제(거절)되었습니다.');
    });
  });
}

function renderAnalyticsTab() {
  if (!isAdmin()) return;
  renderOfficerDashboard();

  const recordedDatesAsc = [...state.dates]
    .filter(d => {
      const dayMap = state.records[d] || {};
      return Object.values(dayMap).some(r => r && (r.status === 'present' || r.status === 'online' || r.status === 'absent'));
    })
    .sort((a, b) => a.localeCompare(b));
  const orderedDates = recordedDatesAsc.length > 0
    ? recordedDatesAsc.slice(-12)
    : [...state.dates].filter(d => !state.selectedDate || d <= state.selectedDate).sort((a, b) => a.localeCompare(b)).slice(-8);
  const labels = orderedDates.map(d => d.slice(5).replace('-', '/'));
  const presentData = [], onlineData = [], absentData = [];

  orderedDates.forEach(d => {
    let p = 0, o = 0, a = 0;
    state.students.forEach(s => {
      const st = getRecord(d, s.id).status;
      if (st === 'present') p++;
      else if (st === 'online') o++;
      else if (st === 'absent') a++;
    });
    presentData.push(p);
    onlineData.push(o);
    absentData.push(a);
  });

  const ctx = document.getElementById('trend-chart').getContext('2d');
  if (trendChartInstance) trendChartInstance.destroy();
  trendChartInstance = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        { label: '현장 출석', data: presentData, backgroundColor: '#10b981', borderRadius: 6 },
        { label: '온라인', data: onlineData, backgroundColor: '#0284c7', borderRadius: 6 },
        { label: '결석', data: absentData, backgroundColor: '#f43f5e', borderRadius: 6 }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        x: { stacked: true, grid: { display: false } },
        y: { stacked: true, beginAtZero: true, ticks: { stepSize: 1 } }
      },
      plugins: {
        legend: { position: 'bottom', labels: { usePointStyle: true, padding: 16 } }
      }
    }
  });

  // Weekly Total Attendance Summary Table (newest first)
  const weeklyBody = document.getElementById('weekly-total-table-body');
  const totalStudentsCount = state.students.length;
  const recordedDatesDesc = [...state.dates].sort((a, b) => b.localeCompare(a)).filter(d => {
    const dayMap = state.records[d] || {};
    const hasRec = Object.values(dayMap).some(r => r && (r.status === 'present' || r.status === 'online' || r.status === 'absent'));
    const hasOff = getOffering(d).total > 0;
    return hasRec || hasOff || d === state.selectedDate;
  });
  if (recordedDatesDesc.length === 0) {
    weeklyBody.innerHTML = `<tr><td colspan="7" class="py-6 text-center text-slate-400">집계된 주일 출석 기록이 없습니다.</td></tr>`;
  } else {
    weeklyBody.innerHTML = recordedDatesDesc.map(d => {
      let p = 0, o = 0, a = 0;
      state.students.forEach(s => {
        const st = getRecord(d, s.id).status;
        if (st === 'present') p++;
        else if (st === 'online') o++;
        else if (st === 'absent') a++;
      });
      const att = p + o;
      const rate = totalStudentsCount > 0 ? Math.round((att / totalStudentsCount) * 100) : 0;
      const off = getOffering(d).total;
      return `
        <tr class="hover:bg-slate-50/70 ${d === state.selectedDate ? 'bg-indigo-50/40' : ''}">
          <td class="py-2.5 px-3.5 font-semibold text-slate-800">${escapeHtml(formatDateLabel(d))}</td>
          <td class="py-2.5 px-3.5 text-center text-slate-600">${totalStudentsCount}명</td>
          <td class="py-2.5 px-3.5 text-center font-bold text-emerald-700">${att}명</td>
          <td class="py-2.5 px-3.5 text-center text-slate-600">${p} / ${o}</td>
          <td class="py-2.5 px-3.5 text-center text-rose-600 font-medium">${a}명</td>
          <td class="py-2.5 px-3.5 text-center font-bold text-indigo-700">${rate}%</td>
          <td class="py-2.5 px-3.5 text-right font-semibold text-slate-700">${formatWon(off)}</td>
        </tr>
      `;
    }).join('');
  }

  document.getElementById('analytics-date-subtitle').textContent = `${formatDateLabel(state.selectedDate)} 기준`;
  const breakdownEl = document.getElementById('class-breakdown-list');
  const classes = getVisibleClasses().filter(c => c !== '전체');

  breakdownEl.innerHTML = classes.length === 0
    ? `<p class="text-xs text-slate-400 py-6 text-center">등록된 반이 없습니다.</p>`
    : classes.map(cls => {
      const members = state.students.filter(s => s.className === cls);
      const total = members.length;
      const attended = members.filter(s => {
        const st = getRecord(state.selectedDate, s.id).status;
        return st === 'present' || st === 'online';
      }).length;
      const rate = total > 0 ? Math.round((attended / total) * 100) : 0;
      return `
        <div class="space-y-1.5">
          <div class="flex items-center justify-between text-sm">
            <span class="font-semibold text-slate-800">${escapeHtml(cls)}</span>
            <span class="text-xs font-medium text-slate-600">${attended}/${total}명 (${rate}%)</span>
          </div>
          <div class="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
            <div class="h-full bg-indigo-600 rounded-full transition-all" style="width: ${rate}%"></div>
          </div>
        </div>
      `;
    }).join('');

  const absentListEl = document.getElementById('consecutive-absent-list');
  const streakStudents = state.students
    .map(s => ({ student: s, streak: getConsecutiveAbsences(s.id) }))
    .filter(item => item.streak >= 2)
    .sort((a, b) => b.streak - a.streak);

  document.getElementById('absent-streak-count').textContent = `${streakStudents.length}명`;

  if (streakStudents.length === 0) {
    absentListEl.innerHTML = `<div class="p-6 rounded-xl bg-emerald-50/70 border border-emerald-100 text-center text-sm text-emerald-700 font-medium">2주 이상 연속 결석 중인 학생이 없습니다.</div>`;
  } else {
    absentListEl.innerHTML = streakStudents.map(({ student, streak }) => `
      <div class="p-4 rounded-xl border border-rose-100 bg-rose-50/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div class="space-y-1">
          <div class="flex items-center gap-2">
            <span class="font-bold text-slate-900">${escapeHtml(student.name)}</span>
            <span class="px-2 py-0.5 rounded-md text-xs font-semibold bg-white border border-slate-200 text-slate-700">${escapeHtml(student.className)}</span>
            <span class="px-2 py-0.5 rounded-full text-xs font-bold bg-rose-100 text-rose-700">${streak}주 연속 결석</span>
          </div>
          <p class="text-xs text-slate-600">
            ${student.parent ? `보호자: ${escapeHtml(student.parent)}` : '보호자 연락처 미등록'}
            ${student.teacher ? ` · 담임: ${escapeHtml(student.teacher)}` : ''}
          </p>
        </div>
        <button type="button" data-id="${student.id}" class="care-draft-btn px-3.5 py-2 bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-xl text-xs font-semibold transition flex items-center gap-1.5 whitespace-nowrap shadow-sm">
          <i data-lucide="message-square-heart" class="w-4 h-4"></i>
          <span>안부 문자 초안</span>
        </button>
      </div>
    `).join('');

    absentListEl.querySelectorAll('.care-draft-btn').forEach(btn => {
      btn.addEventListener('click', () => openCareModal(btn.dataset.id));
    });
  }

  const selectedMonth = state.selectedDate.split('-')[1];
  document.getElementById('birthday-month-label').textContent = `${Number(selectedMonth)}월 생일 및 새친구`;
  const specialEl = document.getElementById('special-care-list');
  const birthdays = state.students.filter(s => s.birthday && s.birthday.startsWith(`${selectedMonth}-`));
  const newcomers = state.students.filter(s => s.newcomer);

  const itemsHtml = [];
  birthdays.forEach(s => {
    itemsHtml.push(`
      <div class="p-3 rounded-xl bg-amber-50/60 border border-amber-100 flex items-center justify-between">
        <div>
          <p class="text-sm font-bold text-slate-900">${escapeHtml(s.name)} <span class="text-xs font-normal text-slate-500">(${escapeHtml(s.className)})</span></p>
          <p class="text-xs text-amber-700 font-medium">생일: ${escapeHtml(s.birthday.replace('-', '월 '))}일</p>
        </div>
        <span class="px-2 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-800">생일 축하</span>
      </div>
    `);
  });
  newcomers.forEach(s => {
    const attCnt = getStudentAttendanceCount(s.id);
    const ready = attCnt >= NEWCOMER_TARGET_WEEKS;
    itemsHtml.push(`
      <div class="p-3 rounded-xl ${ready ? 'bg-emerald-50/80 border-emerald-200' : 'bg-indigo-50/60 border-indigo-100'} border flex items-center justify-between gap-2">
        <div>
          <p class="text-sm font-bold text-slate-900">${escapeHtml(s.name)} <span class="text-xs font-normal text-slate-500">(${escapeHtml(s.className)})</span></p>
          <p class="text-xs ${ready ? 'text-emerald-700 font-semibold' : 'text-indigo-700'}">${ready ? `${attCnt}회 출석 달성! 정착 전환 가능` : `누적 ${attCnt}/${NEWCOMER_TARGET_WEEKS}회 출석 · ${escapeHtml(s.note || '정착 관심 필요')}`}</p>
        </div>
        ${ready
          ? `<button type="button" data-grad-sid="${s.id}" class="grad-newcomer-btn px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shrink-0">정착 완료</button>`
          : `<span class="px-2 py-0.5 rounded-full text-xs font-semibold bg-indigo-100 text-indigo-800 shrink-0">${attCnt}/${NEWCOMER_TARGET_WEEKS}회</span>`}
      </div>
    `);
  });

  specialEl.innerHTML = itemsHtml.length > 0
    ? itemsHtml.join('')
    : `<p class="text-sm text-slate-400 py-4 text-center">이번 달 생일자 또는 새친구가 없습니다.</p>`;
  specialEl.querySelectorAll('.grad-newcomer-btn').forEach(btn => {
    btn.addEventListener('click', () => graduateNewcomer(btn.dataset.gradSid));
  });
}

// Tab 3: Bulletin & Parent SMS
function getFilteredBulletinStudents() {
  const visible = getVisibleStudents();
  return visible.filter(s => {
    if (isAdmin() && state.bulletinClassFilter !== '전체' && s.className !== state.bulletinClassFilter) return false;
    const rec = getRecord(state.selectedDate, s.id);
    if (state.bulletinPresetFilter === 'attended' && rec.status !== 'present' && rec.status !== 'online') return false;
    if (state.bulletinPresetFilter === 'absent' && rec.status !== 'absent') return false;
    if (state.bulletinPresetFilter === 'newcomer' && !s.newcomer) return false;
    return true;
  });
}

function renderBulletinImages() {
  const listEl = document.getElementById('bulletin-image-list');
  const previewImgsEl = document.getElementById('bulletin-preview-images');
  const attachBadgeEl = document.getElementById('preview-attach-badge');

  if (state.bulletinImages.length === 0) {
    listEl.classList.add('hidden');
    listEl.innerHTML = '';
    previewImgsEl.classList.add('hidden');
    previewImgsEl.innerHTML = '';
    attachBadgeEl.classList.add('hidden');
    return;
  }

  listEl.classList.remove('hidden');
  listEl.innerHTML = state.bulletinImages.map(img => `
    <div class="relative rounded-xl border border-indigo-200 bg-white p-1.5 shadow-sm">
      <img src="${img.dataUrl}" alt="${escapeHtml(img.name)}" class="w-full h-24 object-cover rounded-lg bg-slate-100" />
      <div class="mt-1 flex items-center justify-between gap-1 px-0.5">
        <span class="text-[11px] font-medium text-slate-700 truncate">${escapeHtml(img.name)}</span>
        <button type="button" data-img-id="${img.id}" class="remove-img-btn text-rose-500 hover:text-rose-700 text-[11px] font-bold shrink-0">삭제</button>
      </div>
    </div>
  `).join('');

  listEl.querySelectorAll('.remove-img-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.bulletinImages = state.bulletinImages.filter(i => i.id !== btn.dataset.imgId);
      renderBulletinImages();
      updateBulletinCounterAndPreview();
    });
  });

  previewImgsEl.classList.remove('hidden');
  previewImgsEl.innerHTML = state.bulletinImages.map(img => `
    <img src="${img.dataUrl}" alt="${escapeHtml(img.name)}" class="h-28 w-auto max-w-full rounded-lg border border-emerald-200 shadow-sm shrink-0 object-contain bg-white" />
  `).join('');

  attachBadgeEl.classList.remove('hidden');
  attachBadgeEl.textContent = `PNG 첨부 ${state.bulletinImages.length}장 (MMS)`;
}

function updateBulletinCounterAndPreview() {
  const text = document.getElementById('bulletin-message').value;
  const bytes = getByteLength(text);
  const hasImages = state.bulletinImages.length > 0;
  const typeLabel = hasImages
    ? `MMS · 이미지 ${state.bulletinImages.length}장 첨부`
    : (bytes <= 90 ? '단문 SMS' : (bytes <= 2000 ? '장문 LMS' : '2,000byte 초과'));
  const counterEl = document.getElementById('sms-byte-counter');
  counterEl.textContent = `${bytes} / ${bytes <= 90 && !hasImages ? 90 : 2000} byte (${typeLabel})`;
  counterEl.className = `text-xs font-semibold ${bytes > 2000 ? 'text-rose-600' : (hasImages ? 'text-indigo-600' : 'text-slate-500')}`;

  const visible = getVisibleStudents();
  const firstSelected = visible.find(s => state.selectedRecipientIds.includes(s.id));
  const previewEl = document.getElementById('bulletin-preview-text');
  if (!text.trim()) {
    previewEl.textContent = '작성된 문자 내용이 여기에 미리보기로 표시됩니다.';
  } else {
    const sampleName = firstSelected ? firstSelected.name : (visible[0] ? visible[0].name : '학생');
    previewEl.textContent = text.replace(/\{학생이름\}/g, sampleName);
  }
}

function renderBulletinTab() {
  const visible = getVisibleStudents();
  const visibleIds = new Set(visible.map(s => s.id));
  state.selectedRecipientIds = state.selectedRecipientIds.filter(id => visibleIds.has(id));

  const quickBtnsEl = document.getElementById('bulletin-quick-class-btns');
  const classes = getVisibleClasses();

  quickBtnsEl.innerHTML = classes.map(cls => {
    const label = cls === '전체' ? '중등1부 전체 학부모' : `${cls} 학부모 전체`;
    return `<button type="button" data-quick-class="${escapeHtml(cls)}" class="quick-class-btn px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 transition">${escapeHtml(label)}</button>`;
  }).join('');

  quickBtnsEl.querySelectorAll('.quick-class-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const cls = btn.dataset.quickClass;
      state.bulletinClassFilter = cls;
      state.bulletinPresetFilter = 'all';
      document.getElementById('bulletin-preset-filter').value = 'all';
      const targets = cls === '전체' ? visible : visible.filter(s => isSameClass(s.className, cls));
      state.selectedRecipientIds = targets.map(s => s.id);
      renderBulletinTab();
      showToast(`${cls === '전체' ? '중등1부 전체' : cls} 학부모 ${targets.length}명을 선택했습니다.`);
    });
  });

  const classSelect = document.getElementById('bulletin-class-filter');
  if (!classes.includes(state.bulletinClassFilter)) state.bulletinClassFilter = classes[0] || '전체';
  classSelect.innerHTML = classes.map(c =>
    `<option value="${escapeHtml(c)}" ${c === state.bulletinClassFilter ? 'selected' : ''}>${escapeHtml(c)}</option>`
  ).join('');
  classSelect.disabled = !isAdmin();

  const listStudents = getFilteredBulletinStudents();
  const recipientList = document.getElementById('bulletin-recipient-list');
  if (listStudents.length === 0) {
    recipientList.innerHTML = `<div class="py-8 text-center text-xs text-slate-400">등록된 학생이 없거나 조건에 맞는 학생이 없습니다.</div>`;
  } else {
    recipientList.innerHTML = listStudents.map(s => {
      const phone = extractPhone(s.parent);
      const checked = state.selectedRecipientIds.includes(s.id);
      return `
        <label class="flex items-center justify-between gap-2 p-3 hover:bg-slate-50 cursor-pointer">
          <div class="flex items-center gap-2.5 min-w-0">
            <input type="checkbox" data-id="${s.id}" class="bulletin-chk w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500" ${checked ? 'checked' : ''} />
            <div class="min-w-0">
              <p class="text-sm font-semibold text-slate-900 truncate">${escapeHtml(s.name)} <span class="text-xs font-normal text-indigo-600">(${escapeHtml(s.className)})</span></p>
              <p class="text-xs text-slate-500 truncate">${escapeHtml(s.parent || '보호자 연락처 미등록')}</p>
            </div>
          </div>
          <span class="text-[11px] font-medium px-2 py-0.5 rounded-full shrink-0 ${phone ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-400'}">${phone ? '번호있음' : '번호없음'}</span>
        </label>
      `;
    }).join('');

    recipientList.querySelectorAll('.bulletin-chk').forEach(chk => {
      chk.addEventListener('change', () => {
        const id = chk.dataset.id;
        if (chk.checked) {
          if (!state.selectedRecipientIds.includes(id)) state.selectedRecipientIds.push(id);
        } else {
          state.selectedRecipientIds = state.selectedRecipientIds.filter(x => x !== id);
        }
        renderBulletinSelectionSummary();
      });
    });
  }

  renderBulletinImages();
  renderBulletinSelectionSummary();
  updateBulletinCounterAndPreview();
  renderSmsHistory();
}

function renderBulletinSelectionSummary() {
  const visible = getVisibleStudents();
  const selectedStudents = visible.filter(s => state.selectedRecipientIds.includes(s.id));
  const phoneCount = selectedStudents.filter(s => extractPhone(s.parent)).length;
  document.getElementById('bulletin-selected-badge').textContent = `${selectedStudents.length}명 선택됨`;
  document.getElementById('bulletin-phone-count').textContent = `연락처 보유: ${phoneCount}명`;
  updateBulletinCounterAndPreview();
}

function renderSmsHistory() {
  const list = document.getElementById('sms-history-list');
  const filteredHistory = isAdmin()
    ? state.smsHistory
    : state.smsHistory.filter(h => !h.scopeClass || h.scopeClass === state.currentUser.assignedClass);

  document.getElementById('sms-history-count').textContent = `${filteredHistory.length}건`;
  if (filteredHistory.length === 0) {
    list.innerHTML = `<div class="py-6 text-center text-xs text-slate-400">아직 발송 기록이 없습니다.</div>`;
    return;
  }
  list.innerHTML = filteredHistory.map(item => `
    <div class="p-3.5 rounded-xl border border-slate-100 bg-slate-50/70 space-y-1">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="text-xs font-bold text-indigo-700">${escapeHtml(item.sentAt)} · ${escapeHtml(item.senderName || '')} · 수신 ${item.count}명</span>
        <span class="text-[11px] font-medium text-slate-500 truncate max-w-xs">${escapeHtml(item.recipientsPreview)}</span>
      </div>
      ${item.imageNames && item.imageNames.length > 0 ? `<div class="text-[11px] font-semibold text-indigo-600">첨부 이미지: ${escapeHtml(item.imageNames.join(', '))}</div>` : ''}
      <p class="text-xs text-slate-700 whitespace-pre-line line-clamp-3">${escapeHtml(item.message)}</p>
    </div>
  `).join('');
}

// Tab 4: Roster (Filterable by Class AND School!)
let selectedRosterIds = new Set();
let lastFilteredRosterIds = [];

function updateRosterBulkUI() {
  const selBtn = document.getElementById('delete-selected-students-btn');
  const allBtn = document.getElementById('delete-all-students-btn');
  const allChk = document.getElementById('roster-select-all-chk');
  const selCnt = selectedRosterIds.size;
  if (selBtn) {
    selBtn.textContent = `선택 삭제 (${selCnt})`;
    selBtn.disabled = selCnt === 0;
  }
  if (allBtn) {
    allBtn.disabled = lastFilteredRosterIds.length === 0;
    allBtn.classList.toggle('opacity-40', lastFilteredRosterIds.length === 0);
  }
  if (allChk) {
    allChk.checked = lastFilteredRosterIds.length > 0 && lastFilteredRosterIds.every(id => selectedRosterIds.has(id));
  }
}

async function bulkDeleteStudentsByIds(idsToDelete, labelText) {
  if (!idsToDelete || idsToDelete.length === 0) return;
  const uuidIds = idsToDelete.filter(id => isUuid(id));
  if (isSupabaseEnv() && uuidIds.length > 0) {
    const { error } = await supabase.from('students').delete().in('id', uuidIds);
    if (error) {
      showToast('학생 일괄 삭제 실패: ' + error.message);
      return;
    }
  }
  const delSet = new Set(idsToDelete);
  state.students = state.students.filter(s => !delSet.has(s.id));
  idsToDelete.forEach(id => selectedRosterIds.delete(id));
  snapshotCurrentDept();
  saveState();
  renderAll();
  showToast(`${labelText} ${idsToDelete.length}명이 삭제되었습니다.`);
}

function getStudentGrade(stu) {
  const raw = String((stu && stu.className) || '').trim();
  const m = raw.match(/(\d+)\s*(?:학년|-|\.)/);
  if (m) return `${m[1]}학년`;
  return '기타/미분류';
}

function renderRosterTab() {
  const visible = getVisibleStudents();
  const admin = isAdmin();
  const gradeWrap = document.getElementById('roster-grade-filter-wrap');
  if (gradeWrap) gradeWrap.classList.toggle('hidden', !admin);
  const classWrap = document.getElementById('roster-class-filter-wrap');
  classWrap.classList.toggle('hidden', !admin);

  // 1. Grade filter
  const gradesSet = new Set(visible.map(s => getStudentGrade(s)));
  const gradeList = ['전체', ...Array.from(gradesSet).sort((a, b) => a.localeCompare(b, 'ko', { numeric: true }))];
  if (!admin || !gradeList.includes(state.rosterGradeFilter)) state.rosterGradeFilter = '전체';
  const gradeSelect = document.getElementById('roster-grade-filter');
  if (gradeSelect) {
    gradeSelect.innerHTML = gradeList.map(g => {
      const cnt = g === '전체' ? visible.length : visible.filter(s => getStudentGrade(s) === g).length;
      return `<option value="${escapeHtml(g)}" ${g === state.rosterGradeFilter ? 'selected' : ''}>${escapeHtml(g)} (${cnt}명)</option>`;
    }).join('');
  }
  const gradeScoped = (!admin || state.rosterGradeFilter === '전체')
    ? visible
    : visible.filter(s => getStudentGrade(s) === state.rosterGradeFilter);

  // 2. Class filter (within selected grade)
  const classesSet = new Set(gradeScoped.map(s => s.className).filter(Boolean));
  const classes = ['전체', ...Array.from(classesSet).sort((a, b) => a.localeCompare(b, 'ko', { numeric: true }))];
  if (!admin) {
    state.rosterClassFilter = state.currentUser.assignedClass;
  } else if (!classes.includes(state.rosterClassFilter)) {
    state.rosterClassFilter = '전체';
  }
  const classSelect = document.getElementById('roster-class-filter');
  classSelect.innerHTML = classes.map(cls => {
    const cnt = cls === '전체' ? gradeScoped.length : gradeScoped.filter(s => isSameClass(s.className, cls)).length;
    return `<option value="${escapeHtml(cls)}" ${cls === state.rosterClassFilter ? 'selected' : ''}>${escapeHtml(cls)} (${cnt}명)</option>`;
  }).join('');
  const classScoped = (!admin || state.rosterClassFilter === '전체')
    ? gradeScoped
    : gradeScoped.filter(s => isSameClass(s.className, state.rosterClassFilter));

  // 3. Gender filter
  const genderOptions = ['전체', '남', '여'];
  if (classScoped.some(s => !s.gender)) genderOptions.push('미입력');
  if (!genderOptions.includes(state.rosterGenderFilter)) state.rosterGenderFilter = '전체';
  const genderSelect = document.getElementById('roster-gender-filter');
  if (genderSelect) {
    genderSelect.innerHTML = genderOptions.map(gd => {
      const cnt = gd === '전체'
        ? classScoped.length
        : (gd === '미입력' ? classScoped.filter(s => !s.gender).length : classScoped.filter(s => s.gender === gd).length);
      return `<option value="${escapeHtml(gd)}" ${gd === state.rosterGenderFilter ? 'selected' : ''}>${escapeHtml(gd)} (${cnt}명)</option>`;
    }).join('');
  }
  const genderScoped = state.rosterGenderFilter === '전체'
    ? classScoped
    : (state.rosterGenderFilter === '미입력'
      ? classScoped.filter(s => !s.gender)
      : classScoped.filter(s => s.gender === state.rosterGenderFilter));

  // 4. School filter
  const schoolsSet = new Set(genderScoped.map(s => (s.school || '').trim() || '미입력'));
  const schoolList = ['전체', ...Array.from(schoolsSet).sort((a, b) => a.localeCompare(b, 'ko'))];
  if (!schoolList.includes(state.rosterSchoolFilter)) state.rosterSchoolFilter = '전체';

  const schoolSelect = document.getElementById('roster-school-filter');
  schoolSelect.innerHTML = schoolList.map(sch => {
    const cnt = sch === '전체'
      ? genderScoped.length
      : genderScoped.filter(s => ((s.school || '').trim() || '미입력') === sch).length;
    return `<option value="${escapeHtml(sch)}" ${sch === state.rosterSchoolFilter ? 'selected' : ''}>${escapeHtml(sch)} (${cnt}명)</option>`;
  }).join('');

  const pillsEl = document.getElementById('roster-school-pills');
  pillsEl.innerHTML = schoolList.map(sch => {
    const active = sch === state.rosterSchoolFilter;
    const cnt = sch === '전체'
      ? genderScoped.length
      : genderScoped.filter(s => ((s.school || '').trim() || '미입력') === sch).length;
    return `
      <button type="button" data-school="${escapeHtml(sch)}" class="roster-school-pill px-2.5 py-1 rounded-full text-xs font-semibold transition whitespace-nowrap border ${
        active ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
      }">${escapeHtml(sch)} (${cnt})</button>
    `;
  }).join('');

  pillsEl.querySelectorAll('.roster-school-pill').forEach(btn => {
    btn.addEventListener('click', () => {
      state.rosterSchoolFilter = btn.dataset.school;
      renderRosterTab();
    });
  });

  const hasActiveFilter = (admin && state.rosterGradeFilter !== '전체')
    || (admin && state.rosterClassFilter !== '전체')
    || state.rosterGenderFilter !== '전체'
    || state.rosterSchoolFilter !== '전체';
  const resetBtn = document.getElementById('roster-reset-filters-btn');
  if (resetBtn) resetBtn.classList.toggle('hidden', !hasActiveFilter);

  const filtered = state.rosterSchoolFilter === '전체'
    ? genderScoped
    : genderScoped.filter(s => ((s.school || '').trim() || '미입력') === state.rosterSchoolFilter);

  const mCnt = filtered.filter(s => s.gender === '남').length;
  const fCnt = filtered.filter(s => s.gender === '여').length;
  document.getElementById('roster-total-badge').textContent = (mCnt || fCnt) ? `${filtered.length}명 (남 ${mCnt} · 여 ${fCnt})` : `${filtered.length}명`;
  const tbody = document.getElementById('roster-table-body');

  const filteredIds = filtered.map(s => s.id);
  const filteredIdSet = new Set(filteredIds);
  Array.from(selectedRosterIds).forEach(id => { if (!filteredIdSet.has(id)) selectedRosterIds.delete(id); });
  lastFilteredRosterIds = filteredIds;
  updateRosterBulkUI();

  if (visible.length === 0) {
    tbody.innerHTML = `<tr><td colspan="11" class="py-10 text-center text-slate-400 text-sm">등록된 학생이 없습니다. 오른쪽 위 '학생 추가' 또는 'CSV 불러오기'로 학생을 등록해 주세요.</td></tr>`;
    return;
  }
  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="11" class="py-10 text-center text-slate-400 text-sm">선택한 학교에 해당하는 학생이 없습니다.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered.map(s => `
    <tr class="hover:bg-slate-50/70 transition ${selectedRosterIds.has(s.id) ? 'bg-rose-50/40' : ''}">
      <td class="py-3 pl-4 pr-2 w-10">
        <input type="checkbox" data-sid="${s.id}" class="roster-row-chk w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer" ${selectedRosterIds.has(s.id) ? 'checked' : ''} />
      </td>
      <td class="py-3 px-4 font-bold text-slate-900">
        <div class="flex items-center gap-2.5">
          <button type="button" data-avatar-sid="${s.id}" class="roster-avatar-btn w-8 h-8 rounded-full overflow-hidden bg-indigo-50 text-indigo-700 font-bold text-xs flex items-center justify-center shrink-0 border border-indigo-100">
            ${s.photo ? `<img src="${s.photo}" alt="${escapeHtml(s.name)}" class="w-full h-full object-cover" />` : escapeHtml((s.name || '?').slice(0, 1))}
          </button>
          <span>${escapeHtml(s.name)}</span>
          ${s.newcomer ? `<span class="px-1.5 py-0.5 rounded text-[11px] font-semibold bg-amber-100 text-amber-800">새친구</span>` : ''}
        </div>
      </td>
      <td class="py-3 px-4 text-center">${s.gender ? `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold ${s.gender === '남' ? 'bg-sky-100 text-sky-800' : 'bg-rose-100 text-rose-700'}">${escapeHtml(s.gender)}</span>` : '<span class="text-slate-300">-</span>'}</td>
      <td class="py-3 px-4"><span class="px-2 py-0.5 rounded-md text-xs font-semibold bg-indigo-50 text-indigo-700">${escapeHtml(s.className)}</span></td>
      <td class="py-3 px-4 text-slate-700 text-xs sm:text-sm font-medium">${escapeHtml(s.school || '-')}</td>
      <td class="py-3 px-4 text-slate-600 text-xs sm:text-sm">${escapeHtml(s.birthday || '-')}</td>
      <td class="py-3 px-4"><span class="px-2 py-0.5 rounded-full text-[11px] font-semibold ${
        (s.baptism === '세례' || s.baptism === '입교') ? 'bg-sky-100 text-sky-800' :
        (s.baptism === '유아세례' || s.baptism === '학습') ? 'bg-emerald-100 text-emerald-800' :
        'bg-slate-100 text-slate-500'
      }">${escapeHtml(s.baptism || '해당사항 없음')}</span></td>
      <td class="py-3 px-4 text-slate-600 text-xs sm:text-sm">${escapeHtml(s.parent || '-')}</td>
      <td class="py-3 px-4 text-slate-600 text-xs sm:text-sm">${escapeHtml(s.teacher || '-')}</td>
      <td class="py-3 px-4 text-slate-500 text-xs">${escapeHtml(s.note || '-')}</td>
      <td class="py-3 px-4 text-right whitespace-nowrap">
        <button type="button" data-id="${s.id}" class="edit-student-btn text-xs font-semibold text-indigo-600 hover:text-indigo-800 mr-2">수정</button>
        <button type="button" data-id="${s.id}" class="delete-student-btn text-xs font-semibold text-rose-600 hover:text-rose-800">삭제</button>
      </td>
    </tr>
  `).join('');

  tbody.querySelectorAll('.roster-row-chk').forEach(chk => {
    chk.addEventListener('change', () => {
      const sid = chk.dataset.sid;
      if (chk.checked) selectedRosterIds.add(sid);
      else selectedRosterIds.delete(sid);
      chk.closest('tr').classList.toggle('bg-rose-50/40', chk.checked);
      updateRosterBulkUI();
    });
  });
  tbody.querySelectorAll('.roster-avatar-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const stu = state.students.find(x => x.id === btn.dataset.avatarSid);
      if (stu && stu.photo) openLightbox(stu.photo, `${stu.name} (${stu.className})`, stu.school || '', null);
    });
  });
  tbody.querySelectorAll('.edit-student-btn').forEach(btn => {
    btn.addEventListener('click', () => openStudentModal(btn.dataset.id));
  });
  tbody.querySelectorAll('.delete-student-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const stuId = btn.dataset.id;
      const stu = state.students.find(s => s.id === stuId);
      if (!confirm(`'${stu ? stu.name : '해당'}' 학생을 명단에서 삭제하시겠습니까?\n(출결 기록도 함께 삭제됩니다.)`)) return;
      if (isSupabaseEnv() && isUuid(stuId)) {
        const { error } = await supabase.from('students').delete().eq('id', stuId);
        if (error) {
          showToast('학생 삭제 실패: ' + error.message);
          return;
        }
      }
      state.students = state.students.filter(s => s.id !== stuId);
      saveState();
      renderAll();
      showToast('학생이 명단에서 삭제되었습니다.');
    });
  });
}

function getPeriodDates(yearStr, period) {
  const y = String(yearStr);
  return state.dates.filter(d => {
    if (!d.startsWith(y + '-')) return false;
    const m = Number(d.split('-')[1]);
    if (period === 'Q1') return m >= 1 && m <= 3;
    if (period === 'Q2') return m >= 4 && m <= 6;
    if (period === 'Q3') return m >= 7 && m <= 9;
    if (period === 'Q4') return m >= 10 && m <= 12;
    return true;
  });
}

function computeCumulativeStats(yearStr, period, classFilter) {
  const periodDates = getPeriodDates(yearStr, period);
  // Recorded Sundays = dates in period where at least 1 student has non-unchecked record (or all dates in period if none)
  const activeDates = periodDates.filter(d => {
    const dayMap = state.records[d] || {};
    return Object.values(dayMap).some(r => r && (r.status === 'present' || r.status === 'online' || r.status === 'absent'));
  });
  const evalDates = activeDates.length > 0 ? activeDates : periodDates;
  const visible = getVisibleStudents();
  const targetStudents = (!isAdmin() || classFilter === '전체')
    ? visible
    : visible.filter(s => isSameClass(s.className, classFilter));

  const rows = targetStudents.map(s => {
    let present = 0, online = 0, absent = 0, verse = 0, talent = 0;
    evalDates.forEach(d => {
      const rec = getRecord(d, s.id);
      if (rec.status === 'present') present++;
      else if (rec.status === 'online') online++;
      else if (rec.status === 'absent') absent++;
      if (rec.verse) verse++;
      talent += rec.talent;
    });
    const attended = present + online;
    const denom = activeDates.length;
    const rate = denom > 0 ? Math.round((attended / denom) * 100) : 0;
    const isPerfect = denom > 0 && attended === denom;
    return { student: s, present, online, attended, absent, rate, verse, talent, isPerfect };
  });

  rows.sort((a, b) => b.attended - a.attended || b.rate - a.rate || b.talent - a.talent || a.student.name.localeCompare(b.student.name));
  return { rows, totalWeeks: activeDates.length, periodDatesCount: periodDates.length };
}

function renderAwardsTab() {
  const years = Array.from(new Set(state.dates.map(d => d.split('-')[0]))).sort((a, b) => b.localeCompare(a));
  if (years.length === 0) years.push(String(new Date().getFullYear()));
  if (!years.includes(state.awardsYear)) state.awardsYear = years[0];

  const yearSel = document.getElementById('awards-year-select');
  yearSel.innerHTML = years.map(y => `<option value="${y}" ${y === state.awardsYear ? 'selected' : ''}>${y}년</option>`).join('');

  document.getElementById('awards-period-select').value = state.awardsPeriod;

  const classes = getVisibleClasses();
  const clsSel = document.getElementById('awards-class-select');
  if (!classes.includes(state.awardsClass)) state.awardsClass = classes[0] || '전체';
  clsSel.innerHTML = classes.map(c => `<option value="${escapeHtml(c)}" ${c === state.awardsClass ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('');
  clsSel.disabled = !isAdmin();

  const { rows, totalWeeks } = computeCumulativeStats(state.awardsYear, state.awardsPeriod, state.awardsClass);
  const periodLabels = { all: '연간 전체', Q1: '1분기(1~3월)', Q2: '2분기(4~6월)', Q3: '3분기(7~9월)', Q4: '4분기(10~12월)' };
  document.getElementById('cumulative-table-title').textContent = `${state.awardsYear}년 ${periodLabels[state.awardsPeriod]} 누적 현황`;
  document.getElementById('cumulative-weeks-badge').textContent = `기록된 ${totalWeeks}주 집계`;
  document.getElementById('award-attendance-sub').textContent = `${totalWeeks}주 기준`;

  // Period cumulative offering summary (Quarterly + Yearly)
  const qSums = getQuarterlyOfferingSums(state.awardsYear);
  const periodOffTotal = state.awardsPeriod === 'all'
    ? qSums.yearTotal
    : qSums[Number(state.awardsPeriod.replace('Q', ''))];
  document.getElementById('awards-offering-title').textContent = `${state.awardsYear}년 ${periodLabels[state.awardsPeriod]} 누적 헌금 합계`;
  document.getElementById('awards-offering-total').textContent = formatWon(periodOffTotal);
  document.getElementById('awards-offering-detail').innerHTML = `
    <span>1분기 ${formatWon(qSums[1])}</span>
    <span>·</span>
    <span>2분기 ${formatWon(qSums[2])}</span>
    <span>·</span>
    <span>3분기 ${formatWon(qSums[3])}</span>
    <span>·</span>
    <span>4분기 ${formatWon(qSums[4])}</span>
    <span>·</span>
    <span class="font-bold text-amber-300">연간 ${formatWon(qSums.yearTotal)}</span>
  `;

  // Award Card 1: 올출 / 출결왕
  const attEl = document.getElementById('award-attendance-list');
  const attTop = rows.filter(r => r.attended > 0).slice(0, 5);
  attEl.innerHTML = attTop.length === 0
    ? `<p class="text-slate-400 py-2">아직 출석 기록이 없습니다.</p>`
    : attTop.map((r, i) => `
      <div class="flex items-center justify-between bg-white/80 rounded-xl px-3 py-2 border border-emerald-100">
        <div class="flex items-center gap-2 min-w-0">
          <span class="font-bold ${i === 0 ? 'text-emerald-700' : 'text-slate-500'}">${i + 1}위</span>
          <span class="font-bold text-slate-900 truncate">${escapeHtml(r.student.name)}</span>
          <span class="text-[11px] text-slate-500">${escapeHtml(r.student.className)}</span>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          ${r.isPerfect ? `<span class="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-bold">올출</span>` : ''}
          <span class="font-bold text-emerald-700">${r.attended}주 (${r.rate}%)</span>
        </div>
      </div>
    `).join('');

  // Award Card 2: 암송왕
  const verseEl = document.getElementById('award-verse-list');
  const verseTop = [...rows].filter(r => r.verse > 0).sort((a, b) => b.verse - a.verse).slice(0, 5);
  verseEl.innerHTML = verseTop.length === 0
    ? `<p class="text-slate-400 py-2">누적 암송 기록이 없습니다.</p>`
    : verseTop.map((r, i) => `
      <div class="flex items-center justify-between bg-white/80 rounded-xl px-3 py-2 border border-indigo-100">
        <div class="flex items-center gap-2 min-w-0">
          <span class="font-bold ${i === 0 ? 'text-indigo-700' : 'text-slate-500'}">${i + 1}위</span>
          <span class="font-bold text-slate-900 truncate">${escapeHtml(r.student.name)}</span>
          <span class="text-[11px] text-slate-500">${escapeHtml(r.student.className)}</span>
        </div>
        <span class="font-bold text-indigo-700 shrink-0">${r.verse}회</span>
      </div>
    `).join('');

  // Award Card 3: 달란트왕
  const talentEl = document.getElementById('award-talent-list');
  const talentTop = [...rows].filter(r => r.talent > 0).sort((a, b) => b.talent - a.talent).slice(0, 5);
  talentEl.innerHTML = talentTop.length === 0
    ? `<p class="text-slate-400 py-2">누적 달란트 기록이 없습니다.</p>`
    : talentTop.map((r, i) => `
      <div class="flex items-center justify-between bg-white/80 rounded-xl px-3 py-2 border border-amber-100">
        <div class="flex items-center gap-2 min-w-0">
          <span class="font-bold ${i === 0 ? 'text-amber-700' : 'text-slate-500'}">${i + 1}위</span>
          <span class="font-bold text-slate-900 truncate">${escapeHtml(r.student.name)}</span>
          <span class="text-[11px] text-slate-500">${escapeHtml(r.student.className)}</span>
        </div>
        <span class="font-bold text-amber-800 shrink-0">${r.talent}T</span>
      </div>
    `).join('');

  // Cumulative Table
  const tbody = document.getElementById('cumulative-table-body');
  if (rows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="10" class="py-10 text-center text-slate-400 text-sm">집계할 학생이 없습니다. 명단 · 엑셀 탭에서 학생을 추가해 주세요.</td></tr>`;
    return;
  }

  const maxVerse = Math.max(0, ...rows.map(r => r.verse));
  const maxTalent = Math.max(0, ...rows.map(r => r.talent));

  tbody.innerHTML = rows.map((r, idx) => {
    const badges = [];
    if (r.isPerfect) badges.push('<span class="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[11px] font-bold">올출</span>');
    if (maxVerse > 0 && r.verse === maxVerse) badges.push('<span class="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[11px] font-bold">암송왕</span>');
    if (maxTalent > 0 && r.talent === maxTalent) badges.push('<span class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[11px] font-bold">달란트왕</span>');
    return `
      <tr class="hover:bg-slate-50/70">
        <td class="py-3 px-4 font-bold text-slate-500">${idx + 1}</td>
        <td class="py-3 px-4 font-bold text-slate-900">${escapeHtml(r.student.name)}</td>
        <td class="py-3 px-4"><span class="px-2 py-0.5 rounded-md text-xs font-semibold bg-indigo-50 text-indigo-700">${escapeHtml(r.student.className)}</span></td>
        <td class="py-3 px-4 text-center font-bold text-emerald-700">${r.attended}주</td>
        <td class="py-3 px-4 text-center text-slate-600">${r.present} / ${r.online}</td>
        <td class="py-3 px-4 text-center text-rose-600 font-medium">${r.absent}주</td>
        <td class="py-3 px-4 text-center font-bold text-indigo-700">${r.rate}%</td>
        <td class="py-3 px-4 text-center font-semibold text-indigo-600">${r.verse}회</td>
        <td class="py-3 px-4 text-center font-semibold text-amber-700">${r.talent}T</td>
        <td class="py-3 px-4 text-right whitespace-nowrap space-x-1">${badges.join('') || '<span class="text-slate-300">-</span>'}</td>
      </tr>
    `;
  }).join('');
}

function renderHeroAttendanceBanner() {
  if (!isAdmin()) return;
  const sel = document.getElementById('officer-date-select');
  sel.innerHTML = state.dates.map(d =>
    `<option value="${d}" ${d === state.selectedDate ? 'selected' : ''} class="text-slate-900">${escapeHtml(formatDateLabel(d))}</option>`
  ).join('');

  const total = state.students.length;
  let p = 0, o = 0, a = 0, u = 0;
  state.students.forEach(s => {
    const st = getRecord(state.selectedDate, s.id).status;
    if (st === 'present') p++;
    else if (st === 'online') o++;
    else if (st === 'absent') a++;
    else u++;
  });
  const att = p + o;
  const rate = total > 0 ? Math.round((att / total) * 100) : 0;
  const classesCnt = new Set(state.students.map(s => s.className).filter(Boolean)).size;

  document.getElementById('hero-date-label').textContent = formatDateLabel(state.selectedDate);
  document.getElementById('hero-attended-count').textContent = `${att}명`;
  document.getElementById('hero-attended-sub').textContent = `현장 ${p}명 · 온라인 ${o}명`;
  document.getElementById('hero-total-count').textContent = `${total}명`;
  document.getElementById('hero-class-count').textContent = `${classesCnt}개 반 등록`;
  document.getElementById('hero-rate').textContent = `${rate}%`;
  document.getElementById('hero-absent-sub').textContent = `결석 ${a} · 미체크 ${u}`;
  const curYear = state.selectedDate.split('-')[0];
  const curQ = getQuarterOfDate(state.selectedDate);
  const qSums = getQuarterlyOfferingSums(curYear);
  document.getElementById('hero-offering').textContent = formatWon(getOffering(state.selectedDate).total);
  document.getElementById('hero-offering-sub').textContent = `${curQ}분기 ${formatWon(qSums[curQ])} · 연간 ${formatWon(qSums.yearTotal)}`;
}

function getBulletinImagesList(b) {
  if (!b) return [];
  if (Array.isArray(b.images) && b.images.length > 0) return b.images;
  if (b.imageDataUrl) return [{ id: 'legacy_0', name: b.imageName || '주보.png', dataUrl: b.imageDataUrl }];
  return [];
}

function renderNoticeEditorPreviews() {
  const prevWrap = document.getElementById('notice-editor-img-preview');
  if (!pendingNoticeImages || pendingNoticeImages.length === 0) {
    prevWrap.classList.add('hidden');
    prevWrap.innerHTML = '';
    return;
  }
  prevWrap.classList.remove('hidden');
  prevWrap.innerHTML = pendingNoticeImages.map((img, idx) => `
    <div class="rounded-xl border border-indigo-200 bg-slate-50 p-1.5 shadow-sm flex flex-col gap-1">
      <img src="${img.dataUrl}" alt="${escapeHtml(img.name)}" class="w-full h-24 object-cover rounded-lg bg-white" />
      <div class="flex items-center justify-between gap-1 px-0.5">
        <span class="text-[11px] font-medium text-slate-700 truncate">${idx + 1}. ${escapeHtml(img.name)}</span>
        <button type="button" data-nimg-id="${img.id}" class="rm-notice-img-btn text-[11px] font-bold text-rose-600 hover:text-rose-800 shrink-0">삭제</button>
      </div>
    </div>
  `).join('');

  prevWrap.querySelectorAll('.rm-notice-img-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      pendingNoticeImages = pendingNoticeImages.filter(x => x.id !== btn.dataset.nimgId);
      renderNoticeEditorPreviews();
    });
  });
}

function renderNoticeTab() {
  const admin = isAdmin();
  document.getElementById('notice-editor-card').classList.toggle('hidden', !admin);
  const curDate = state.selectedDate;
  const b = (state.weeklyBulletins && state.weeklyBulletins[curDate]) || { sermon: '', verse: '', body: '', link: '', images: [] };
  const imgs = getBulletinImagesList(b);

  if (admin) {
    document.getElementById('notice-editor-date-sub').textContent = `${formatDateLabel(curDate)} 주보 · 광고(이미지 여러 장 첨부 가능)를 저장하면 모든 선생님께 즉시 공유됩니다.`;
    document.getElementById('notice-sermon').value = b.sermon || '';
    document.getElementById('notice-verse').value = b.verse || '';
    document.getElementById('notice-body').value = b.body || '';
    document.getElementById('notice-link').value = b.link || '';
    pendingNoticeImages = imgs.map(i => ({ ...i }));
    renderNoticeEditorPreviews();
  }

  document.getElementById('notice-viewer-date').textContent = `${formatDateLabel(curDate)} 기준${imgs.length > 0 ? ` · 첨부 이미지 ${imgs.length}장` : ''}`;
  const viewer = document.getElementById('notice-viewer-content');
  if (!b.sermon && !b.verse && !b.body && imgs.length === 0) {
    viewer.innerHTML = `<div class="py-10 text-center text-slate-400 text-sm border border-dashed border-slate-200 rounded-xl">이번 주 등록된 광고 및 주보가 아직 없습니다.</div>`;
  } else {
    const imgsHtml = imgs.length > 0
      ? `<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">${imgs.map((img, i) => `
          <button type="button" data-view-nimg="${i}" class="view-notice-img-btn group rounded-xl overflow-hidden border border-slate-200 bg-slate-50 p-2 flex flex-col items-center gap-1.5 hover:border-indigo-300 transition">
            <img src="${img.dataUrl}" alt="${escapeHtml(img.name)}" class="max-h-80 w-auto max-w-full rounded-lg object-contain" />
            <span class="text-[11px] font-semibold text-slate-500 group-hover:text-indigo-600">${i + 1}페이지 · 크게 보기 / 다운로드</span>
          </button>
        `).join('')}</div>`
      : '';
    viewer.innerHTML = `
      ${imgsHtml}
      <div class="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-sm">
        ${b.sermon ? `<p><strong class="text-indigo-700">오늘의 말씀:</strong> ${escapeHtml(b.sermon)}</p>` : ''}
        ${b.verse ? `<p><strong class="text-amber-700">암송 구절:</strong> ${escapeHtml(b.verse)}</p>` : ''}
        ${b.body ? `<div class="pt-1 border-t border-slate-200/70 whitespace-pre-line text-slate-700 leading-relaxed">${escapeHtml(b.body)}</div>` : ''}
        ${b.link ? `<p class="pt-1 text-xs"><a href="${escapeHtml(b.link)}" target="_blank" rel="noopener" class="text-indigo-600 underline font-semibold">온라인 주보 링크 열기</a></p>` : ''}
      </div>
    `;
    viewer.querySelectorAll('.view-notice-img-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const img = imgs[Number(btn.dataset.viewNimg)];
        if (img) openLightbox(img.dataUrl, `${formatDateLabel(curDate)} 주보 (${img.name})`, `${state.deptName || '주일온'} 주보`, null);
      });
    });
  }
}

function renderAll() {
  if (!state.currentUser) return;
  renderAttendanceTab();
  if (state.activeTab === 'analytics' && isAdmin()) { renderHeroAttendanceBanner(); renderAnalyticsTab(); }
  if (state.activeTab === 'awards' && isAdmin()) renderAwardsTab();
  if (state.activeTab === 'offering' && isAdmin()) renderOfferingsPanel();
  if ((state.activeTab === 'plan' || state.activeTab === 'minutes') && isAdmin()) renderPlanningTab();
  if (state.activeTab === 'notice') renderNoticeTab();
  if (state.activeTab === 'gallery') renderGalleryTab();
  if (state.activeTab === 'bulletin') renderBulletinTab();
  renderRosterTab();
  if (window.lucide) lucide.createIcons();
}

function switchTab(tabName) {
  const adminOnlyTabs = ['analytics', 'awards', 'offering', 'plan', 'minutes'];
  if (adminOnlyTabs.includes(tabName) && !isAdmin()) {
    showToast('임원 · 교역자 · 관리자 전용 메뉴입니다.');
    return;
  }
  state.activeTab = tabName;
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  const allTabIds = ['attendance', 'analytics', 'awards', 'offering', 'plan', 'minutes', 'notice', 'gallery', 'bulletin', 'roster'];
  allTabIds.forEach(t => {
    const el = document.getElementById('tab-' + t);
    if (el) el.classList.toggle('hidden', t !== tabName);
  });

  if (tabName === 'analytics') { renderHeroAttendanceBanner(); renderAnalyticsTab(); }
  else if (tabName === 'awards') renderAwardsTab();
  else if (tabName === 'offering') renderOfferingsPanel();
  else if (tabName === 'plan' || tabName === 'minutes') renderPlanningTab();
  else if (tabName === 'notice') renderNoticeTab();
  else if (tabName === 'gallery') renderGalleryTab();
  else if (tabName === 'bulletin') renderBulletinTab();
  if (window.lucide) lucide.createIcons();
}

// Modals
function getRegisteredClassOptions() {
  const set = new Set();
  state.accounts.forEach(a => {
    if (a.assignedClass && a.assignedClass !== '전체') set.add(a.assignedClass);
  });
  state.students.forEach(s => {
    if (s.className) set.add(s.className);
  });
  return Array.from(set).sort();
}

function findTeacherForClass(clsName) {
  const target = String(clsName || '').trim();
  if (!target) return '';
  const matched = state.accounts
    .filter(a => a.status !== 'pending' && isSameClass(a.assignedClass, target))
    .map(a => a.name)
    .filter(Boolean);
  return matched.join(', ');
}

function openStudentModal(studentId = null) {
  const modal = document.getElementById('student-modal');
  const dl = document.getElementById('registered-class-list');
  if (dl) {
    dl.innerHTML = getRegisteredClassOptions().map(c => `<option value="${escapeHtml(c)}"></option>`).join('');
  }
  const title = document.getElementById('student-modal-title');
  const classInput = document.getElementById('form-class');
  const teacherInput = document.getElementById('form-teacher');
  document.getElementById('student-form').reset();
  pendingStudentPhoto = null;

  if (studentId) {
    const s = getVisibleStudents().find(item => item.id === studentId);
    if (!s) return;
    title.textContent = '학생 정보 수정';
    document.getElementById('form-student-id').value = s.id;
    document.getElementById('form-name').value = s.name;
    document.getElementById('form-gender').value = s.gender || '';
    classInput.value = s.className;
    document.getElementById('form-school').value = s.school || '';
    document.getElementById('form-birthday').value = s.birthday || '';
    document.getElementById('form-parent').value = s.parent || '';
    teacherInput.value = s.teacher || '';
    document.getElementById('form-baptism').value = s.baptism || '해당사항 없음';
    document.getElementById('form-note').value = s.note || '';
    document.getElementById('form-newcomer').checked = !!s.newcomer;
    renderStudentPhotoPreview(s.photo || '');
  } else {
    title.textContent = '새 학생 추가';
    document.getElementById('form-student-id').value = '';
    renderStudentPhotoPreview('');
    if (!isAdmin()) {
      classInput.value = state.currentUser.assignedClass;
      teacherInput.value = state.currentUser.name;
    } else if (state.selectedClass && state.selectedClass !== '전체') {
      classInput.value = state.selectedClass;
      teacherInput.value = state.currentUser.name;
    }
  }

  classInput.readOnly = !isAdmin();
  classInput.classList.toggle('bg-slate-100', !isAdmin());
  modal.classList.remove('hidden');
  modal.classList.add('flex');
}

function closeStudentModal() {
  document.getElementById('student-modal').classList.add('hidden');
  document.getElementById('student-modal').classList.remove('flex');
}

function buildCareMessage(student, streak, tone) {
  const dept = state.deptName || '주일학교';
  const teacher = student.teacher || (state.currentUser ? state.currentUser.name : `${dept} 교사`);
  const parentName = student.parent ? student.parent.split(' ')[0] : '학부모님';
  const streakText = streak >= 2 ? `${streak}주째 예배에 보이지 않아` : `요즘 어떻게 지내는지`;
  if (tone === 'short') {
    return `안녕하세요 ${parentName}! ${dept} ${student.className} ${teacher}입니다. ${student.name} 학생이 ${streakText} 안부 여쭙니다. 이번 주일에는 교회에서 반갑게 만날 수 있기를 기도하며 기다리겠습니다!`;
  }
  return `샬롬, ${parentName} 안녕하세요. ${dept} ${student.className} ${teacher}입니다.\n\n${student.name} 학생이 ${streakText} 혹시 가정에 어려운 일이나 학업·건강상 염려되는 부분이 있는지 안부 여쭙고자 연락드렸습니다.\n\n이번 주도 ${student.name} 학생과 가정을 위해 기도하겠습니다. 돌아오는 주일에 기쁜 얼굴로 다시 만나길 소망합니다!`;
}

function openCareModal(studentId) {
  const student = getVisibleStudents().find(s => s.id === studentId);
  if (!student) return;
  state.careTargetStudentId = studentId;
  const streak = getConsecutiveAbsences(studentId);
  document.getElementById('care-modal-subtitle').textContent = `${student.name} (${student.className}) · ${streak >= 1 ? streak + '주 연속 결석 · ' : ''}${student.parent || '연락처 미등록'}`;
  document.getElementById('care-message-text').value = buildCareMessage(student, streak, state.careTone);
  const modal = document.getElementById('care-modal');
  modal.classList.remove('hidden');
  modal.classList.add('flex');
}

function closeCareModal() {
  document.getElementById('care-modal').classList.add('hidden');
  document.getElementById('care-modal').classList.remove('flex');
}

function buildAttendanceReportText(scopeClass) {
  const visible = getVisibleStudents();
  const targets = scopeClass === '전체' ? visible : visible.filter(s => isSameClass(s.className, scopeClass));
  const total = targets.length;
  let present = 0, online = 0, absent = 0, unchecked = 0, verse = 0;
  const absentNames = [], newcomerNames = [];

  targets.forEach(s => {
    if (s.newcomer) newcomerNames.push(s.name);
    const rec = getRecord(state.selectedDate, s.id);
    if (rec.status === 'present') present++;
    else if (rec.status === 'online') online++;
    else if (rec.status === 'absent') {
      absent++;
      absentNames.push(`${s.name}${scopeClass === '전체' ? `(${s.className})` : ''}`);
    } else unchecked++;
    if (rec.verse) verse++;
  });

  const attended = present + online;
  const rate = total > 0 ? Math.round((attended / total) * 100) : 0;
  const dept = state.deptName || '주일학교';
  const titleScope = scopeClass === '전체' ? `${dept} 전체` : `${dept} ${scopeClass}`;
  const reporter = state.currentUser ? state.currentUser.name : '';

  let classBreakdownText = '';
  if (scopeClass === '전체' && isAdmin()) {
    const classes = getVisibleClasses().filter(c => c !== '전체');
    if (classes.length > 0) {
      classBreakdownText = '\n\n[반별 출석 현황]\n' + classes.map(cls => {
        const members = state.students.filter(s => s.className === cls);
        const att = members.filter(s => {
          const st = getRecord(state.selectedDate, s.id).status;
          return st === 'present' || st === 'online';
        }).length;
        return `- ${cls}: ${att}/${members.length}명`;
      }).join('\n');
    }
  }

  return `[${titleScope} 출결 보고] ${formatDateLabel(state.selectedDate)}\n` +
    `교역자님·부장님, ${reporter}입니다. 금주 출결 현황 보고드립니다.\n\n` +
    `• 재적: ${total}명 / 출석: ${attended}명 (${rate}%)\n` +
    `• 세부: 현장 ${present}명, 온라인 ${online}명, 결석 ${absent}명${unchecked > 0 ? `, 미체크 ${unchecked}명` : ''}\n` +
    `• 결석자: ${absentNames.length > 0 ? absentNames.join(', ') : '없음'}` +
    (verse > 0 ? `\n• 말씀 암송: ${verse}명` : '') +
    (newcomerNames.length > 0 ? `\n• 새친구: ${newcomerNames.join(', ')}` : '') +
    classBreakdownText;
}



function applyBulletinTemplate(type) {
  const dateStr = formatDateLabel(state.selectedDate);
  const dept = state.deptName || '주일학교';
  const scopeLabel = isAdmin() ? dept : `${dept} ${state.currentUser.assignedClass}`;
  const sermon = document.getElementById('b-sermon').value.trim();
  const verse = document.getElementById('b-verse').value.trim();
  const notice = document.getElementById('b-notice').value.trim();
  const link = document.getElementById('b-link').value.trim();
  const linkLine = link ? `\n▶ 온라인 주보 보기: ${link}` : '';
  const attachNote = state.bulletinImages.length > 0
    ? '\n※ 첨부된 주보/광고 이미지(PNG)를 함께 확인해 주세요.'
    : '\n※ 이번 주 주보/광고 이미지를 함께 보내드립니다.';

  let msg = '';
  if (type === 'bulletin') {
    msg = `[${scopeLabel} 주일 주보 안내] ${dateStr}\n샬롬! 오늘도 {학생이름} 학생과 함께 예배드리게 되어 감사합니다.\n` +
      (sermon ? `\n• 오늘의 말씀: ${sermon}` : '') +
      (verse ? `\n• 금주 암송 구절: ${verse}` : '') +
      (notice ? `\n• 주요 광고: ${notice}` : '') +
      `${linkLine}${attachNote}\n\n가정에서도 말씀을 함께 나누며 복된 한 주 보내시길 기도합니다.`;
  } else {
    msg = `[${scopeLabel} 행사 · 광고 안내]\n안녕하세요, {학생이름} 학생 학부모님!\n${dept}에서 안내 말씀드립니다.\n` +
      (notice ? `\n• 안내 사항: ${notice}` : '\n• 자세한 내용은 첨부된 안내 이미지를 확인해 주세요.') +
      `${linkLine}${attachNote}\n\n궁금하신 점은 담임 교사에게 편히 연락해 주세요. 감사합니다!`;
  }
  document.getElementById('bulletin-message').value = msg;
  updateBulletinCounterAndPreview();
}

function downloadCSV(filename, csvContent) {
  const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function parseCSV(text) {
  const rows = [];
  let row = [], current = '', inQuotes = false;
  const clean = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i], next = clean[i + 1];
    if (ch === '"' && inQuotes && next === '"') { current += '"'; i++; }
    else if (ch === '"') inQuotes = !inQuotes;
    else if (ch === ',' && !inQuotes) { row.push(current.trim()); current = ''; }
    else if ((ch === '\n' || ch === '\r') && !inQuotes) {
      if (ch === '\r' && next === '\n') i++;
      row.push(current.trim());
      if (row.some(cell => cell !== '')) rows.push(row);
      row = []; current = '';
    } else current += ch;
  }
  row.push(current.trim());
  if (row.some(cell => cell !== '')) rows.push(row);
  return rows;
}

function escapeCSV(val) {
  const str = String(val ?? '');
  return (str.includes(',') || str.includes('"') || str.includes('\n')) ? `"${str.replace(/"/g, '""')}"` : str;
}

const SESSION_KEY = 'juilon_saved_login_id';

// Event Listeners: Simple Initial Setup & ID/Password Login
document.getElementById('setup-form').addEventListener('submit', async e => {
  e.preventDefault();
  const rawDept = document.getElementById('setup-dept').value.trim();
  const loginId = document.getElementById('setup-login-id').value.trim();
  const pin = document.getElementById('setup-pin').value.trim();
  if (!rawDept || !loginId || !pin) return;

  if (isSupabaseEnv()) {
    const email = toAuthEmail(loginId);
    const { data: authData, error: signUpErr } = await supabase.auth.signUp({ email, password: pin });
    if (signUpErr) {
      showToast('초기 마스터 생성 실패: ' + signUpErr.message);
      return;
    }
    if (!authData.session) {
      await supabase.auth.signInWithPassword({ email, password: pin });
    }
    const { data: bootRes, error: bootErr } = await supabase.rpc('bootstrap_master', {
      dept_name: rawDept,
      login_id_val: loginId
    });
    if (bootErr) {
      showToast('초기 부서 설정 실패: ' + bootErr.message);
      return;
    }
    state.hasRemoteAccounts = true;
    await sbLoadBootInfo();
    const deptId = (bootRes && bootRes.dept_id) || state.deptIdMap[rawDept];
    const masterProfile = {
      id: authData.user.id,
      loginId,
      name: '마스터',
      role: 'admin',
      title: '마스터',
      dept: '전체',
      deptId,
      assignedClass: '전체',
      status: 'approved',
      pin: '******'
    };
    state.currentUser = masterProfile;
    await sbLoadDepartmentData(deptId);
    loginAs(masterProfile);
    return;
  }

  state.deptName = rawDept;
  state.departments = [rawDept];
  state.deptData = {};
  snapshotCurrentDept();
  const firstAcc = {
    id: 'u_' + Date.now(),
    loginId,
    name: '마스터',
    role: 'admin',
    title: '마스터',
    dept: '전체',
    assignedClass: '전체',
    pin
  };
  state.accounts.push(firstAcc);
  try { localStorage.setItem(SESSION_KEY, firstAcc.id); } catch (err) {}
  saveState();
  loginAs(firstAcc);
});

document.getElementById('login-form').addEventListener('submit', async e => {
  e.preventDefault();
  const rawId = document.getElementById('login-id-input').value.trim().toLowerCase();
  const pin = document.getElementById('login-pin-input').value.trim();
  const remember = document.getElementById('login-remember-chk').checked;
  const errEl = document.getElementById('login-error-msg');

  if (isSupabaseEnv()) {
    const email = toAuthEmail(rawId);
    const { data, error } = await supabase.auth.signInWithPassword({ email, password: pin });
    if (error || !data.user) {
      errEl.textContent = '아이디 또는 비밀번호가 일치하지 않습니다.';
      errEl.classList.remove('hidden');
      return;
    }
    const { data: prof, error: profErr } = await sbFetchMyProfile(data.user.id);
    if (profErr || !prof) {
      errEl.textContent = '사용자 프로필 정보를 찾을 수 없습니다.' + (profErr && profErr.message ? ` (${profErr.message})` : '');
      errEl.classList.remove('hidden');
      await supabase.auth.signOut();
      return;
    }
    if (prof.status === 'pending') {
      errEl.textContent = '가입 승인 대기 중입니다. 관리자(임원·교역자) 승인 후 로그인할 수 있습니다.';
      errEl.classList.remove('hidden');
      await supabase.auth.signOut();
      return;
    }
    errEl.classList.add('hidden');
    await sbLoadBootInfo();
    const revDept = {};
    Object.entries(state.deptIdMap).forEach(([k, v]) => { revDept[v] = k; });
    const account = {
      id: prof.id,
      loginId: prof.login_id,
      email: prof.email,
      name: prof.name,
      role: prof.role,
      title: getRoleTitle(prof.role),
      dept: prof.role === 'admin' ? '전체' : (revDept[prof.dept_id] || state.deptName),
      deptId: prof.dept_id,
      assignedClass: prof.assigned_class || '미배정',
      phone: prof.phone || '',
      status: prof.status,
      pin: '******'
    };
    state.currentUser = account;
    const targetDeptId = prof.dept_id || state.currentDeptId || Object.values(state.deptIdMap)[0];
    await sbLoadDepartmentData(targetDeptId);
    loginAs(account);
    return;
  }
  const acc = state.accounts.find(a => {
    if (a.pin !== pin) return false;
    const loginId = String(a.loginId || '').trim().toLowerCase();
    const fullName = String(a.name || '').trim().toLowerCase();
    return (loginId && rawId === loginId) || (fullName && rawId === fullName);
  });
  if (!acc) {
    errEl.textContent = '아이디 또는 비밀번호가 일치하지 않습니다.';
    errEl.classList.remove('hidden');
    return;
  }
  if (acc.status === 'pending') {
    errEl.textContent = '가입 승인 대기 중입니다. 관리자(임원·교역자) 승인 후 로그인할 수 있습니다.';
    errEl.classList.remove('hidden');
    return;
  }
  errEl.classList.add('hidden');
  try {
    if (remember) localStorage.setItem(SESSION_KEY, acc.id);
    else localStorage.removeItem(SESSION_KEY);
  } catch (err) {}
  loginAs(acc);
});

document.getElementById('hero-offering-card').addEventListener('click', () => {
  if (isAdmin()) switchTab('offering');
});

document.getElementById('logout-btn').addEventListener('click', logout);
document.getElementById('sync-btn').addEventListener('click', () => syncFromSheet(true));

// Tabs & Attendance Listeners
document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

document.getElementById('date-select').addEventListener('change', e => {
  state.selectedDate = e.target.value;
  renderAll();
});

document.getElementById('add-next-sunday-btn').addEventListener('click', () => {
  const latest = state.dates.length > 0 ? state.dates[0] : getLatestSundayISO();
  const [y, m, d] = latest.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const addDays = dt.getDay() === 0 ? 7 : (7 - dt.getDay());
  dt.setDate(dt.getDate() + addDays);
  const nextSun = toISO(dt);
  if (!state.dates.includes(nextSun)) {
    state.dates.push(nextSun);
    state.dates.sort((a, b) => b.localeCompare(a));
  }
  state.selectedDate = nextSun;
  if (isSupabaseEnv() && state.currentDeptId) supabase.from('dept_settings').upsert({ dept_id: state.currentDeptId, dates_json: state.dates, updated_at: new Date().toISOString() }).then(() => {});
  saveState();
  renderAll();
  showToast(`${formatDateLabel(nextSun)} 주일이 자동 추가되었습니다.`);
});

document.getElementById('fill-year-sundays-btn').addEventListener('click', () => {
  const curYear = Number((state.selectedDate || getLatestSundayISO()).split('-')[0]);
  const allSundays = getAllSundaysOfYear(curYear);
  const set = new Set(state.dates);
  let added = 0;
  allSundays.forEach(s => {
    if (!set.has(s)) { set.add(s); added++; }
  });
  state.dates = Array.from(set).sort((a, b) => b.localeCompare(a));
  if (isSupabaseEnv() && state.currentDeptId) supabase.from('dept_settings').upsert({ dept_id: state.currentDeptId, dates_json: state.dates, updated_at: new Date().toISOString() }).then(() => {});
  saveState();
  renderAll();
  showToast(`${curYear}년 주일 ${allSundays.length}주(${added}주 신규 추가)가 자동 등록되었습니다.`);
});

document.getElementById('awards-year-select').addEventListener('change', e => {
  state.awardsYear = e.target.value;
  renderAwardsTab();
});
document.getElementById('awards-period-select').addEventListener('change', e => {
  state.awardsPeriod = e.target.value;
  renderAwardsTab();
});
document.getElementById('awards-class-select').addEventListener('change', e => {
  state.awardsClass = e.target.value;
  renderAwardsTab();
});
document.getElementById('export-period-csv-btn').addEventListener('click', () => {
  const { rows, totalWeeks } = computeCumulativeStats(state.awardsYear, state.awardsPeriod, state.awardsClass);
  const headers = ['순위', '이름', '반', '집계주수', '누적출석', '현장', '온라인', '결석', '출석률(%)', '누적암송', '누적달란트', '올출여부'];
  const lines = [headers.map(escapeCSV).join(',')];
  rows.forEach((r, idx) => {
    lines.push([
      idx + 1, r.student.name, r.student.className, totalWeeks, r.attended, r.present, r.online, r.absent, r.rate, r.verse, r.talent, r.isPerfect ? '올출' : ''
    ].map(escapeCSV).join(','));
  });
  downloadCSV(`중등1부_${state.awardsYear}_${state.awardsPeriod}_누적집계.csv`, lines.join('\n'));
  showToast('분기/누적 출결 CSV를 내려받았습니다.');
});

document.getElementById('mark-remaining-absent-btn').addEventListener('click', () => {
  const visible = getVisibleStudents();
  const targetStudents = state.selectedClass === '전체' ? visible : visible.filter(s => isSameClass(s.className, state.selectedClass));
  let count = 0;
  const changedRows = [];
  if (!state.records[state.selectedDate]) state.records[state.selectedDate] = {};
  targetStudents.forEach(s => {
    const rec = getRecord(state.selectedDate, s.id);
    if (rec.status === 'unchecked') {
      const nextRec = { ...rec, status: 'absent' };
      state.records[state.selectedDate][s.id] = nextRec;
      changedRows.push({
        dept_id: state.currentDeptId,
        student_id: s.id,
        service_date: state.selectedDate,
        status: 'absent',
        verse_checked: !!nextRec.verse,
        talent_points: Number(nextRec.talent || 0)
      });
      count++;
    }
  });
  if (isSupabaseEnv() && state.currentDeptId && changedRows.length > 0) {
    supabase.from('attendance_records').upsert(changedRows, { onConflict: 'student_id,service_date' }).then(() => {});
  }
  saveState();
  renderAll();
  showToast(count > 0 ? `미체크 학생 ${count}명을 결석 처리했습니다.` : '미체크 상태인 학생이 없습니다.');
});

document.getElementById('go-class-sms-btn').addEventListener('click', () => {
  const visible = getVisibleStudents();
  const cls = isAdmin() ? state.selectedClass : state.currentUser.assignedClass;
  state.bulletinClassFilter = cls;
  state.bulletinPresetFilter = 'all';
  document.getElementById('bulletin-preset-filter').value = 'all';
  const targets = cls === '전체' ? visible : visible.filter(s => isSameClass(s.className, cls));
  state.selectedRecipientIds = targets.map(s => s.id);
  switchTab('bulletin');
  showToast(`${cls === '전체' ? '중등1부 전체' : cls} 학부모 ${targets.length}명이 선택되었습니다.`);
});

document.getElementById('copy-summary-btn').addEventListener('click', () => {
  copyText(buildAttendanceReportText(state.selectedClass));
});

document.getElementById('attendance-search').addEventListener('input', e => {
  state.searchQuery = e.target.value;
  renderAttendanceList();
});

document.getElementById('status-filter').addEventListener('change', e => {
  state.statusFilter = e.target.value;
  renderAttendanceList();
});



// Officer & SMS Config Listeners
document.querySelectorAll('.save-officer-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const nextOffInfo = {
      pastorName: document.getElementById('pastor-name-input').value.trim(),
      pastorPhone: document.getElementById('pastor-phone-input').value.trim(),
      secretaryName: document.getElementById('secretary-name-input').value.trim(),
      secretaryPhone: document.getElementById('secretary-phone-input').value.trim()
    };
    state.officerInfo = nextOffInfo;
    if (isSupabaseEnv() && state.currentDeptId) supabase.from('departments').update({ pastor_name: nextOffInfo.pastorName, pastor_phone: nextOffInfo.pastorPhone, secretary_name: nextOffInfo.secretaryName, secretary_phone: nextOffInfo.secretaryPhone }).eq('id', state.currentDeptId).then(() => {});
    saveState();
    showToast('교역자 · 부장 연락처가 저장되었습니다.');
  });
});

document.getElementById('save-sms-config-btn').addEventListener('click', () => {
  const nextSmsCfg = {
    apiKey: document.getElementById('sms-api-key').value.trim(),
    userId: document.getElementById('sms-user-id').value.trim(),
    senderPhone: document.getElementById('sms-sender-phone').value.trim(),
    testMode: document.getElementById('sms-test-mode').checked
  };
  state.smsConfig = nextSmsCfg;
  if (isSupabaseEnv() && state.currentDeptId) supabase.from('departments').update({ sms_config: nextSmsCfg }).eq('id', state.currentDeptId).then(() => {});
  saveState();
  renderOfficerDashboard();
  showToast('알리고 문자 발송 API 설정이 저장되었습니다.');
});

document.getElementById('save-dept-name-btn').addEventListener('click', () => {
  const oldDept = state.deptName;
  const val = document.getElementById('dept-name-input').value.trim() || '주일학교';
  if (val === oldDept) return;
  if (state.departments.includes(val)) {
    showToast(`이미 '${val}' 부서가 등록되어 있습니다.`);
    return;
  }
  snapshotCurrentDept();
  state.deptData[val] = state.deptData[oldDept];
  delete state.deptData[oldDept];
  if (state.deptIdMap && state.deptIdMap[oldDept]) {
    state.deptIdMap[val] = state.deptIdMap[oldDept];
    delete state.deptIdMap[oldDept];
  }
  state.departments = state.departments.map(d => d === oldDept ? val : d);
  state.accounts.forEach(a => { if (a.dept === oldDept) a.dept = val; });
  state.deptName = val;
  if (isSupabaseEnv() && state.currentDeptId) {
    supabase.from('departments').update({ name: val }).eq('id', state.currentDeptId).then(() => {});
  }
  saveState();
  applyRolePermissionsUI();
  renderAll();
  showToast(`부서명이 '${val}'(으)로 변경되었습니다.`);
});

function renderMasterConsole() {
  if (!isSystemAdmin()) return;
  snapshotCurrentDept();
  const depts = Array.isArray(state.departments) ? state.departments : [];
  document.getElementById('master-dept-count').textContent = `총 ${depts.length}개 부서`;
  const dirDeptSel = document.getElementById('master-dir-dept');
  if (dirDeptSel) {
    const prevVal = dirDeptSel.value;
    dirDeptSel.innerHTML = depts.map(d => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join('');
    if (prevVal && depts.includes(prevVal)) dirDeptSel.value = prevVal;
  }
  const listEl = document.getElementById('master-dept-list');
  listEl.innerHTML = depts.map(d => {
    const b = state.deptData[d] || {};
    const stCount = Array.isArray(b.students) ? b.students.length : 0;
    const offCount = state.accounts.filter(a => (a.role === 'director' || a.role === 'officer') && a.status !== 'pending' && (a.dept || state.deptName) === d).length;
    const pendCount = state.accounts.filter(a => a.status === 'pending' && (a.dept || state.deptName) === d).length;
    const isCurrent = d === state.deptName;
    return `
      <div class="p-3.5 rounded-xl border ${isCurrent ? 'border-indigo-300 bg-indigo-50/50' : 'border-slate-200 bg-white'} flex flex-col justify-between gap-2.5">
        <div class="flex items-start justify-between gap-2">
          <div>
            <div class="flex items-center gap-1.5">
              <span class="text-sm font-bold text-slate-900">${escapeHtml(d)}</span>
              ${isCurrent ? '<span class="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-indigo-600 text-white">현재 화면</span>' : ''}
            </div>
            <p class="text-[11px] text-slate-500 mt-0.5">학생 ${stCount}명 · 임원·교역자 ${offCount}명${pendCount > 0 ? ` · <strong class="text-rose-600">승인대기 ${pendCount}명</strong>` : ''}</p>
          </div>
        </div>
        <div class="flex items-center justify-between gap-1.5">
          <div>
            ${depts.length > 1
              ? `<button type="button" data-delete-dept="${escapeHtml(d)}" class="master-delete-dept-btn px-2.5 py-1.5 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-rose-600 text-xs font-semibold transition">부서 삭제</button>`
              : ''}
          </div>
          <div>
            ${isCurrent
              ? '<span class="text-[11px] font-semibold text-indigo-700">현재 부서 열람 중</span>'
              : `<button type="button" data-enter-dept="${escapeHtml(d)}" class="master-enter-dept-btn px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition">이 부서로 입장</button>`}
          </div>
        </div>
      </div>
    `;
  }).join('');

  listEl.querySelectorAll('.master-enter-dept-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const targetDept = btn.dataset.enterDept;
      if (!targetDept) return;
      switchActiveDepartment(targetDept);
      if (isSupabaseEnv() && state.deptIdMap[targetDept]) {
        await sbLoadDepartmentData(state.deptIdMap[targetDept]);
      }
      saveState();
      applyRolePermissionsUI();
      renderAll();
      closeMasterModal();
      showToast(`'${targetDept}' 부서 화면으로 전환했습니다.`);
    });
  });

  listEl.querySelectorAll('.master-delete-dept-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const targetDept = btn.dataset.deleteDept;
      if (!targetDept) return;
      if (state.departments.length <= 1) {
        showToast('최소 1개의 부서는 남겨두어야 합니다.');
        return;
      }
      if (!confirm(`정말 '${targetDept}' 부서를 삭제하시겠습니까?\n해당 부서의 학생 명단·출결·헌금·주보 데이터가 모두 삭제됩니다.`)) return;
      const targetDeptId = state.deptIdMap ? state.deptIdMap[targetDept] : null;
      if (isSupabaseEnv() && targetDeptId) {
        const { error } = await supabase.from('departments').delete().eq('id', targetDeptId);
        if (error) {
          showToast('부서 삭제 실패: ' + error.message);
          return;
        }
      }
      const wasCurrent = state.deptName === targetDept;
      state.departments = state.departments.filter(d => d !== targetDept);
      delete state.deptData[targetDept];
      if (state.deptIdMap) delete state.deptIdMap[targetDept];
      if (wasCurrent && state.departments.length > 0) {
        const nextDept = state.departments[0];
        switchActiveDepartment(nextDept, { skipSnapshot: true });
        if (isSupabaseEnv() && state.deptIdMap[nextDept]) {
          await sbLoadDepartmentData(state.deptIdMap[nextDept]);
        }
      }
      saveState();
      applyRolePermissionsUI();
      renderAll();
      renderMasterConsole();
      showToast(`'${targetDept}' 부서가 삭제되었습니다.`);
    });
  });

  const pendingAll = state.accounts.filter(a => a.status === 'pending');
  document.getElementById('master-pending-count').textContent = `${pendingAll.length}명 대기 중`;
  const pendEl = document.getElementById('master-pending-list');
  if (pendingAll.length === 0) {
    pendEl.innerHTML = '<div class="p-4 rounded-xl bg-slate-50 border border-slate-200 text-center text-xs text-slate-400">현재 전체 부서에 승인 대기 중인 가입 신청이 없습니다.</div>';
  } else {
    pendEl.innerHTML = pendingAll.map(acc => `
      <div class="p-3 rounded-xl bg-amber-50/60 border border-amber-200 flex flex-wrap items-center justify-between gap-2">
        <div class="min-w-0">
          <div class="flex items-center gap-1.5 flex-wrap">
            <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-200 text-amber-900">${escapeHtml(acc.dept || state.deptName)}</span>
            <span class="text-xs font-bold text-slate-900">${escapeHtml(acc.name)}</span>
            <span class="text-[11px] text-slate-500">(${escapeHtml(acc.loginId || '')})</span>
          </div>
          <p class="text-[11px] text-slate-600 mt-0.5">희망 반: ${escapeHtml(acc.assignedClass || '미배정')} · 연락처: ${escapeHtml(acc.phone || '-')}</p>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <button type="button" data-acc-id="${acc.id}" data-approve-role="teacher" class="master-approve-btn px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold">일반 승인</button>
          <button type="button" data-acc-id="${acc.id}" data-approve-role="officer" class="master-approve-btn px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold">임원 승인</button>
          <button type="button" data-acc-id="${acc.id}" data-approve-role="director" class="master-approve-btn px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold">부장·교역자</button>
          <button type="button" data-acc-id="${acc.id}" class="master-reject-btn px-2 py-1 rounded-lg bg-white border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs font-semibold">거절</button>
        </div>
      </div>
    `).join('');

    pendEl.querySelectorAll('.master-approve-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const target = state.accounts.find(a => a.id === btn.dataset.accId);
        if (!target) return;
        const nextRole = btn.dataset.approveRole || 'teacher';
        target.status = 'approved';
        target.role = nextRole;
        target.title = getRoleTitle(nextRole);
        if (nextRole !== 'teacher' && target.assignedClass === '미배정') target.assignedClass = '전체';
        if (isSupabaseEnv() && isUuid(target.id)) supabase.from('profiles').update({ status: 'approved', role: nextRole, assigned_class: target.assignedClass }).eq('id', target.id).then(() => {});
        saveState();
        applyRolePermissionsUI();
        renderOfficerDashboard();
        renderMasterConsole();
        showToast(`[${target.dept || state.deptName}] ${target.name}님을 ${target.title} 권한으로 승인했습니다.`);
      });
    });

    pendEl.querySelectorAll('.master-reject-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const rmId = btn.dataset.accId;
        state.accounts = state.accounts.filter(a => a.id !== rmId);
        if (isSupabaseEnv() && isUuid(rmId)) sbDeleteAccount(rmId).then(() => {});
        saveState();
        applyRolePermissionsUI();
        renderOfficerDashboard();
        renderMasterConsole();
        showToast('가입 신청을 거절(삭제)했습니다.');
      });
    });
  }
  if (window.lucide) lucide.createIcons();
}

function openMasterModal() {
  if (!isSystemAdmin()) return;
  renderMasterConsole();
  const m = document.getElementById('master-modal');
  m.classList.remove('hidden');
  m.classList.add('flex');
}

function closeMasterModal() {
  const m = document.getElementById('master-modal');
  m.classList.add('hidden');
  m.classList.remove('flex');
}

document.getElementById('open-master-btn').addEventListener('click', openMasterHome);

const mhRefreshBtn = document.getElementById('mh-refresh-btn');
if (mhRefreshBtn) {
  mhRefreshBtn.addEventListener('click', async () => {
    await sbLoadMasterOverview();
    renderMasterHomeView();
    showToast('전체 부서 최신 현황을 새로고침했습니다.');
  });
}
const mhLogoutBtn = document.getElementById('mh-logout-btn');
if (mhLogoutBtn) mhLogoutBtn.addEventListener('click', logout);
const mhPwBtn = document.getElementById('mh-pw-btn');
if (mhPwBtn) {
  mhPwBtn.addEventListener('click', () => {
    const btn = document.getElementById('open-my-pw-btn');
    if (btn) btn.click();
  });
}
const mhCopyGlobalInviteBtn = document.getElementById('mh-copy-global-invite-btn');
if (mhCopyGlobalInviteBtn) {
  mhCopyGlobalInviteBtn.addEventListener('click', async () => {
    const code = masterOverview.globalInviteCode || '';
    if (!code) { showToast('초대 코드가 없습니다. [코드 재발급] 버튼을 눌러 주세요.'); return; }
    const appUrl = window.location.origin;
    const msg = `[주일온 부장·교역자 부서 개설 초대 안내]\n\n1. 접속 주소: ${appUrl}\n2. 하단 [처음 오셨나요? 회원가입 신청] 클릭\n3. 소속 부서에서 [+ 새 부서 직접 개설] 선택 후 담당 부서명 입력 (예: 중등1부, 고등2부)\n4. 담당 반: 전체\n5. 부장·교역자 초대 코드: ${code}\n\n※ 위 초대 코드를 입력하고 가입하시면 부서가 자동 개설되며, 별도 승인 대기 없이 즉시 부서 마스터로 입장해 소속 선생님·임원을 직접 승인하실 수 있습니다.`;
    try {
      await navigator.clipboard.writeText(msg);
      showToast('부장·교역자 부서 개설 초대 안내문이 복사되었습니다.');
    } catch (_) {
      prompt('아래 안내문을 복사해 전달하세요:', msg);
    }
  });
}
const mhRotateGlobalInviteBtn = document.getElementById('mh-rotate-global-invite-btn');
if (mhRotateGlobalInviteBtn) {
  mhRotateGlobalInviteBtn.addEventListener('click', async () => {
    if (!isSystemAdmin()) return;
    if (!confirm('공통 부장·교역자 초대 코드를 새로 발급하시겠습니까?\n기존 코드는 더 이상 사용할 수 없습니다.')) return;
    if (isSupabaseEnv()) {
      const { data: newCode, error } = await supabase.rpc('rotate_global_director_invite');
      if (error) { showToast('코드 재발급 실패: ' + error.message); return; }
      masterOverview.globalInviteCode = newCode;
      renderMasterHomeView();
      showToast(`새 공통 초대 코드(${newCode})가 발급되었습니다.`);
    }
  });
}
const mhAddDeptForm = document.getElementById('mh-add-dept-form');
if (mhAddDeptForm) {
  mhAddDeptForm.addEventListener('submit', async e => {
    e.preventDefault();
    if (!isSystemAdmin()) return;
    const input = document.getElementById('mh-new-dept-input');
    const newDept = input.value.trim();
    if (!newDept) return;
    if (state.departments.includes(newDept)) {
      showToast(`이미 '${newDept}' 부서가 개설되어 있습니다.`);
      return;
    }
    if (isSupabaseEnv()) {
      const { data, error } = await supabase.from('departments').insert({ name: newDept }).select().single();
      if (error || !data) {
        showToast('부서 개설 실패: ' + (error ? error.message : ''));
        return;
      }
      state.deptIdMap[newDept] = data.id;
      if (!masterOverview.inviteCodes) masterOverview.inviteCodes = {};
      masterOverview.inviteCodes[newDept] = data.director_invite_code || '';
    }
    state.departments.push(newDept);
    state.deptData[newDept] = createEmptyDeptBucket();
    masterOverview.byDept[newDept] = { students: 0, present: 0, offering: 0 };
    input.value = '';
    saveState();
    renderMasterHomeView();
    showToast(`'${newDept}' 부서가 개설되었습니다.`);
  });
}
const mhIssueDirForm = document.getElementById('mh-issue-director-form');
if (mhIssueDirForm) {
  mhIssueDirForm.addEventListener('submit', async e => {
    e.preventDefault();
    if (!isSystemAdmin()) return;
    const dept = document.getElementById('mh-dir-dept').value;
    const name = document.getElementById('mh-dir-name').value.trim();
    const loginId = document.getElementById('mh-dir-id').value.trim();
    const pin = document.getElementById('mh-dir-pin').value.trim();
    if (!dept || !name || !loginId || !pin) return;
    if (state.accounts.some(a => String(a.loginId || '').toLowerCase() === loginId.toLowerCase())) {
      showToast('이미 사용 중인 아이디입니다.');
      return;
    }
    if (isSupabaseEnv()) {
      const deptId = state.deptIdMap[dept];
      const email = toAuthEmail(loginId);
      const tempClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
      const { data, error } = await tempClient.auth.signUp({ email, password: pin });
      if (error || !data.user) {
        showToast('계정 발급 실패: ' + (error ? error.message : ''));
        return;
      }
      const { error: pErr } = await supabase.from('profiles').insert({
        id: data.user.id, email, login_id: loginId, name, role: 'director',
        dept_id: deptId, assigned_class: '전체', phone: '', status: 'approved'
      });
      if (pErr) { showToast('프로필 저장 실패: ' + pErr.message); return; }
      state.accounts.push({
        id: data.user.id, loginId, email, name, role: 'director',
        title: '부장 · 교역자', dept, deptId, assignedClass: '전체', phone: '', pin: '******', status: 'approved'
      });
    } else {
      state.accounts.push({
        id: 'u_' + Date.now(), loginId, name, role: 'director',
        title: '부장 · 교역자', dept, assignedClass: '전체', phone: '', pin, status: 'approved'
      });
    }
    lastMhIssuedDirectorText = `[주일온 · ${dept} 부장·교역자 계정 안내]\n성함: ${name}\n아이디: ${loginId}\n초기 비밀번호: ${pin}\n* 로그인 후 상단 [비번변경]에서 비밀번호를 변경해 주세요.`;
    document.getElementById('mh-dir-result').textContent = `발급 완료: [${dept}] ${name} (${loginId})`;
    document.getElementById('mh-copy-dir-btn').classList.remove('hidden');
    document.getElementById('mh-dir-name').value = '';
    document.getElementById('mh-dir-id').value = '';
    document.getElementById('mh-dir-pin').value = '';
    saveState();
    renderMasterHomeView();
    showToast(`[${dept}] ${name} 부장·교역자 계정이 발급되었습니다.`);
  });
}
const mhCopyDirBtn = document.getElementById('mh-copy-dir-btn');
if (mhCopyDirBtn) {
  mhCopyDirBtn.addEventListener('click', () => {
    if (lastMhIssuedDirectorText) copyText(lastMhIssuedDirectorText);
  });
}
document.getElementById('close-master-modal').addEventListener('click', closeMasterModal);
document.getElementById('done-master-modal').addEventListener('click', closeMasterModal);
document.getElementById('master-add-dept-form').addEventListener('submit', e => {
  e.preventDefault();
  if (!isSystemAdmin()) return;
  const input = document.getElementById('master-new-dept-input');
  const newDept = input.value.trim();
  if (!newDept) {
    showToast('개설할 부서명을 입력해 주세요. (예: 고등2부)');
    return;
  }
  if (state.departments.includes(newDept)) {
    showToast(`이미 '${newDept}' 부서가 개설되어 있습니다.`);
    return;
  }
  if (isSupabaseEnv()) {
    supabase.from('departments').insert({ name: newDept }).select().single().then(({ data, error }) => {
      if (error || !data) {
        showToast('부서 개설 실패: ' + (error ? error.message : ''));
        return;
      }
      state.deptIdMap[newDept] = data.id;
      snapshotCurrentDept();
      if (!state.departments.includes(newDept)) state.departments.push(newDept);
      state.deptData[newDept] = createEmptyDeptBucket();
      renderMasterConsole();
      showToast(`'${newDept}' 부서가 클라우드에 개설되었습니다.`);
    });
    input.value = '';
    return;
  }
  snapshotCurrentDept();
  state.departments.push(newDept);
  state.deptData[newDept] = createEmptyDeptBucket();
  saveState();
  input.value = '';
  renderMasterConsole();
  showToast(`'${newDept}' 부서가 개설되었습니다. 필요 시 [이 부서로 입장]을 눌러 확인하세요.`);
});

let lastIssuedDirectorText = '';
document.getElementById('master-issue-director-form').addEventListener('submit', e => {
  e.preventDefault();
  if (!isSystemAdmin()) return;
  const dept = document.getElementById('master-dir-dept').value;
  const name = document.getElementById('master-dir-name').value.trim();
  const loginId = document.getElementById('master-dir-id').value.trim();
  const pin = document.getElementById('master-dir-pin').value.trim();
  if (!dept || !name || !loginId || !pin) return;
  const dup = state.accounts.some(a => String(a.loginId || '').toLowerCase() === loginId.toLowerCase());
  if (dup) {
    showToast('이미 사용 중인 아이디입니다. 다른 아이디를 입력해 주세요.');
    return;
  }
  if (isSupabaseEnv()) {
    const deptId = state.deptIdMap[dept];
    const email = toAuthEmail(loginId);
    const tempClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    tempClient.auth.signUp({ email, password: pin }).then(async ({ data, error }) => {
      if (error || !data.user) {
        showToast('부장 계정 발급 실패: ' + (error ? error.message : ''));
        return;
      }
      const { error: pErr } = await supabase.from('profiles').insert({
        id: data.user.id,
        email,
        login_id: loginId,
        name,
        role: 'director',
        dept_id: deptId,
        assigned_class: '전체',
        phone: '',
        status: 'approved'
      });
      if (pErr) {
        showToast('프로필 저장 실패: ' + pErr.message);
        return;
      }
      state.accounts.push({
        id: data.user.id, loginId, email, name, role: 'director',
        title: '부장 · 교역자', dept, deptId, assignedClass: '전체', phone: '', pin: '******', status: 'approved'
      });
      lastIssuedDirectorText = `[주일온 · ${dept} 부서 관리자 계정 안내]\n성함: ${name}\n아이디: ${loginId}\n초기 비밀번호: ${pin}\n* 로그인 후 상단 [비번변경]에서 비밀번호를 꼭 변경해 주세요.`;
      document.getElementById('master-dir-result').textContent = `발급 완료: [${dept}] ${name} (${loginId})`;
      document.getElementById('master-copy-dir-btn').classList.remove('hidden');
      document.getElementById('master-dir-name').value = '';
      document.getElementById('master-dir-id').value = '';
      document.getElementById('master-dir-pin').value = '';
      renderMasterConsole();
      renderOfficerDashboard();
      showToast(`[${dept}] ${name} 부장 계정이 클라우드에 발급되었습니다.`);
    });
    return;
  }
  state.accounts.push({
    id: 'u_' + Date.now(),
    loginId,
    name,
    role: 'officer',
    title: '부서 관리자(부장)',
    dept,
    assignedClass: '전체',
    phone: '',
    pin,
    status: 'approved'
  });
  saveState();
  lastIssuedDirectorText = `[주일온 · ${dept} 부서 관리자 계정 안내]\n성함: ${name}\n아이디: ${loginId}\n초기 비밀번호: ${pin}\n* 로그인 후 상단 [비번변경]에서 비밀번호를 꼭 변경해 주세요.`;
  document.getElementById('master-dir-result').textContent = `발급 완료: [${dept}] ${name} (${loginId})`;
  document.getElementById('master-copy-dir-btn').classList.remove('hidden');
  document.getElementById('master-dir-name').value = '';
  document.getElementById('master-dir-id').value = '';
  document.getElementById('master-dir-pin').value = '';
  renderMasterConsole();
  renderOfficerDashboard();
  showToast(`[${dept}] ${name} 부장 계정이 발급되었습니다. 로그아웃 후 바로 테스트해 보세요!`);
});

document.getElementById('master-copy-dir-btn').addEventListener('click', () => {
  if (lastIssuedDirectorText) copyText(lastIssuedDirectorText);
});

document.getElementById('copy-officer-report-btn').addEventListener('click', () => copyText(buildAttendanceReportText('전체')));

// Account Modal Listeners (Add & Edit / Password Change)
function openAccountModal(accountId = null) {
  document.getElementById('account-form').reset();
  const masterOpt = document.getElementById('acc-role-master-opt');
  if (masterOpt) masterOpt.hidden = !isSystemAdmin();
  const titleEl = document.getElementById('account-modal-title');
  const editIdEl = document.getElementById('acc-edit-id');
  if (accountId) {
    const acc = state.accounts.find(a => a.id === accountId);
    if (!acc) return;
    titleEl.textContent = '계정 정보 · 비밀번호 변경';
    editIdEl.value = acc.id;
    document.getElementById('acc-name').value = acc.name || '';
    document.getElementById('acc-login-id').value = acc.loginId || '';
    const roleVal = acc.role === 'admin' ? 'admin|마스터' : (acc.role === 'director' ? 'director|부장 · 교역자' : (acc.role === 'officer' ? 'officer|임원 (총무·서기)' : 'teacher|일반 선생님'));
    document.getElementById('acc-role').value = roleVal;
    document.getElementById('acc-class').value = acc.assignedClass === '전체' ? '' : (acc.assignedClass || '');
    document.getElementById('acc-phone').value = acc.phone || '';
    document.getElementById('acc-pin').value = acc.pin || '';
  } else {
    titleEl.textContent = '교사 · 임원 · 교역자 계정 추가';
    editIdEl.value = '';
  }
  const modal = document.getElementById('account-modal');
  modal.classList.remove('hidden');
  modal.classList.add('flex');
}

document.getElementById('open-add-account-btn').addEventListener('click', () => openAccountModal(null));
function closeAccountModal() {
  document.getElementById('account-modal').classList.add('hidden');
  document.getElementById('account-modal').classList.remove('flex');
}
document.getElementById('close-account-modal').addEventListener('click', closeAccountModal);
document.getElementById('cancel-account-modal').addEventListener('click', closeAccountModal);
document.getElementById('account-form').addEventListener('submit', e => {
  e.preventDefault();
  const editId = document.getElementById('acc-edit-id').value;
  const [role, title] = document.getElementById('acc-role').value.split('|');
  const rawClass = document.getElementById('acc-class').value.trim();
  if (role === 'teacher' && !rawClass) {
    showToast('담임 교사의 담당 반을 입력해 주세요.');
    return;
  }
  const payload = {
    loginId: document.getElementById('acc-login-id').value.trim(),
    name: document.getElementById('acc-name').value.trim(),
    role,
    title,
    dept: role === 'admin' ? '전체' : state.deptName,
    assignedClass: resolveCanonicalClassName(rawClass, state.deptName) || '전체',
    phone: document.getElementById('acc-phone').value.trim(),
    pin: document.getElementById('acc-pin').value.trim()
  };
  if (editId) {
    const idx = state.accounts.findIndex(a => a.id === editId);
    if (idx !== -1) {
      state.accounts[idx] = { ...state.accounts[idx], ...payload };
      if (state.currentUser && state.currentUser.id === editId) {
        state.currentUser = state.accounts[idx];
        applyRolePermissionsUI();
      }
    }
    if (isSupabaseEnv()) {
      supabase.from('profiles').update({
        name: payload.name,
        role: payload.role,
        assigned_class: payload.assignedClass,
        phone: payload.phone
      }).eq('id', editId).then(() => {});
    }
    showToast('계정 정보가 변경되었습니다.');
    saveState();
    closeAccountModal();
    renderOfficerDashboard();
  } else {
    if (isSupabaseEnv()) {
      if (!payload.pin || payload.pin.length < 6) {
        showToast('비밀번호는 6자 이상으로 입력해 주세요.');
        return;
      }
      const email = toAuthEmail(payload.loginId);
      const deptId = payload.role === 'admin' ? null : state.currentDeptId;
      const tempClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: { persistSession: false, autoRefreshToken: false }
      });
      tempClient.auth.signUp({ email, password: payload.pin }).then(async ({ data, error }) => {
        if (error || !data.user) {
          showToast('계정 등록 실패: ' + (error ? error.message : ''));
          return;
        }
        const { error: pErr } = await supabase.from('profiles').insert({
          id: data.user.id,
          email,
          login_id: payload.loginId,
          name: payload.name,
          role: payload.role,
          dept_id: deptId,
          assigned_class: payload.assignedClass,
          phone: payload.phone,
          status: 'approved'
        });
        if (pErr) {
          showToast('프로필 저장 실패: ' + pErr.message);
          return;
        }
        state.accounts.push({ id: data.user.id, ...payload, email, deptId, pin: '******', status: 'approved' });
        saveState();
        closeAccountModal();
        renderOfficerDashboard();
        showToast('새 계정이 등록되었습니다.');
      });
      return;
    }
    state.accounts.push({ id: 'u_' + Date.now(), ...payload });
    showToast('새 계정이 등록되었습니다.');
    saveState();
    closeAccountModal();
    renderOfficerDashboard();
  }
});

document.getElementById('export-weekly-totals-csv-btn').addEventListener('click', () => {
  const datesAsc = [...state.dates].sort((a, b) => a.localeCompare(b));
  const totalCnt = state.students.length;
  const headers = ['예배일', '총재적', '총출석', '현장', '온라인', '결석', '출석률(%)', '금주헌금'];
  const lines = [headers.map(escapeCSV).join(',')];
  datesAsc.forEach(d => {
    let p = 0, o = 0, a = 0;
    state.students.forEach(s => {
      const st = getRecord(d, s.id).status;
      if (st === 'present') p++;
      else if (st === 'online') o++;
      else if (st === 'absent') a++;
    });
    const att = p + o;
    const off = getOffering(d).total;
    if (att === 0 && a === 0 && off === 0) return;
    const rate = totalCnt > 0 ? Math.round((att / totalCnt) * 100) : 0;
    lines.push([d, totalCnt, att, p, o, a, rate, off].map(escapeCSV).join(','));
  });
  downloadCSV(`중등1부_주일별_총출석집계_${state.selectedDate}.csv`, lines.join('\n'));
  showToast('주일별 총 출석 집계 CSV를 내려받았습니다.');
});

// Student Modal Listeners
document.getElementById('open-add-student-btn').addEventListener('click', () => openStudentModal());
document.getElementById('close-student-modal').addEventListener('click', closeStudentModal);
document.getElementById('cancel-student-modal').addEventListener('click', closeStudentModal);
document.getElementById('student-form').addEventListener('submit', async e => {
  e.preventDefault();
  const id = document.getElementById('form-student-id').value;
  const enforcedClass = isAdmin() ? document.getElementById('form-class').value.trim() : state.currentUser.assignedClass;
  const payload = {
    name: document.getElementById('form-name').value.trim(),
    gender: document.getElementById('form-gender').value || '',
    className: enforcedClass,
    school: document.getElementById('form-school').value.trim(),
    birthday: document.getElementById('form-birthday').value.trim(),
    parent: document.getElementById('form-parent').value.trim(),
    teacher: document.getElementById('form-teacher').value.trim(),
    baptism: document.getElementById('form-baptism').value || '해당사항 없음',
    note: document.getElementById('form-note').value.trim(),
    newcomer: document.getElementById('form-newcomer').checked,
    photo: pendingStudentPhoto !== null ? pendingStudentPhoto : (id ? ((state.students.find(x => x.id === id) || {}).photo || '') : '')
  };
  if (isSupabaseEnv() && state.currentDeptId) {
    const dbRow = {
      dept_id: state.currentDeptId,
      name: payload.name,
      gender: payload.gender,
      class_name: payload.className,
      school: payload.school,
      birthday: payload.birthday,
      baptism: payload.baptism,
      parent_contact: payload.parent,
      teacher_name: payload.teacher,
      is_newcomer: payload.newcomer,
      note: payload.note,
      photo_url: payload.photo || ''
    };
    if (id && isUuid(id)) {
      await supabase.from('students').update(dbRow).eq('id', id);
      const idx = state.students.findIndex(s => s.id === id);
      if (idx !== -1) state.students[idx] = { ...state.students[idx], ...payload };
      showToast('학생 정보가 수정되었습니다.');
    } else {
      const { data: inserted, error } = await supabase.from('students').insert(dbRow).select().single();
      if (error || !inserted) {
        showToast('학생 저장 실패: ' + (error ? error.message : ''));
        return;
      }
      state.students.push({ id: inserted.id, ...payload });
      showToast('새 학생이 추가되었습니다.');
    }
    saveState();
    closeStudentModal();
    renderAll();
    return;
  }
  if (id) {
    const idx = state.students.findIndex(s => s.id === id);
    if (idx !== -1) state.students[idx] = { ...state.students[idx], ...payload };
    showToast('학생 정보가 수정되었습니다.');
  } else {
    state.students.push({ id: 's_' + Date.now(), ...payload });
    showToast('새 학생이 추가되었습니다.');
  }
  saveState();
  closeStudentModal();
  renderAll();
});

// Care Modal Listeners
document.getElementById('close-care-modal').addEventListener('click', closeCareModal);
document.getElementById('close-care-modal-btn').addEventListener('click', closeCareModal);
document.getElementById('copy-care-message-btn').addEventListener('click', () => copyText(document.getElementById('care-message-text').value));
document.getElementById('sms-care-message-btn').addEventListener('click', () => {
  const student = getVisibleStudents().find(s => s.id === state.careTargetStudentId);
  const phone = student ? extractPhone(student.parent) : '';
  const msg = document.getElementById('care-message-text').value.trim();
  if (!phone) { showToast('등록된 보호자 번호가 없습니다.'); return; }
  window.location.href = `sms:${phone}?body=${encodeURIComponent(msg)}`;
});
document.getElementById('send-care-api-btn').addEventListener('click', () => {
  const student = getVisibleStudents().find(s => s.id === state.careTargetStudentId);
  const phone = student ? extractPhone(student.parent) : '';
  const msg = document.getElementById('care-message-text').value.trim();
  triggerDirectSms([phone], msg, [], { recipientsPreview: student ? `${student.name} 보호자` : '학부모' });
});
document.querySelectorAll('.tone-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    state.careTone = btn.dataset.tone;
    document.querySelectorAll('.tone-btn').forEach(b => {
      b.className = `tone-btn px-3 py-1.5 rounded-lg text-xs font-semibold ${b.dataset.tone === state.careTone ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700'}`;
    });
    const student = getVisibleStudents().find(s => s.id === state.careTargetStudentId);
    if (student) document.getElementById('care-message-text').value = buildCareMessage(student, getConsecutiveAbsences(student.id), state.careTone);
  });
});

// Bulletin Listeners
document.getElementById('bulletin-class-filter').addEventListener('change', e => {
  state.bulletinClassFilter = e.target.value;
  renderBulletinTab();
});
document.getElementById('bulletin-preset-filter').addEventListener('change', e => {
  state.bulletinPresetFilter = e.target.value;
  renderBulletinTab();
});
document.getElementById('bulletin-select-all-btn').addEventListener('click', () => {
  const set = new Set(state.selectedRecipientIds);
  getFilteredBulletinStudents().forEach(s => set.add(s.id));
  state.selectedRecipientIds = Array.from(set);
  renderBulletinTab();
});
document.getElementById('bulletin-clear-all-btn').addEventListener('click', () => {
  state.selectedRecipientIds = [];
  renderBulletinTab();
});
document.querySelectorAll('.tpl-btn').forEach(btn => btn.addEventListener('click', () => applyBulletinTemplate(btn.dataset.tpl)));
document.getElementById('build-bulletin-btn').addEventListener('click', () => {
  applyBulletinTemplate('bulletin');
  showToast('주보 항목을 본문에 적용했습니다.');
});
document.getElementById('bulletin-message').addEventListener('input', updateBulletinCounterAndPreview);
document.getElementById('bulletin-image-input').addEventListener('change', e => {
  const files = Array.from(e.target.files || []);
  if (files.length === 0) return;
  files.forEach(file => {
    if (!file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = ev => {
      state.bulletinImages.push({
        id: 'img_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
        name: file.name,
        file,
        dataUrl: ev.target.result
      });
      renderBulletinImages();
      updateBulletinCounterAndPreview();
    };
    reader.readAsDataURL(file);
  });
  showToast(`${files.length}개의 주보/광고 이미지를 첨부했습니다.`);
  e.target.value = '';
});
document.getElementById('copy-phones-btn').addEventListener('click', () => {
  const phones = getVisibleStudents().filter(s => state.selectedRecipientIds.includes(s.id)).map(s => extractPhone(s.parent)).filter(Boolean);
  if (phones.length === 0) { showToast('유효한 보호자 연락처가 없습니다.'); return; }
  copyText(phones.join(', '));
});
document.getElementById('copy-bulletin-msg-btn').addEventListener('click', () => {
  const msg = document.getElementById('bulletin-message').value.trim();
  if (!msg) { showToast('복사할 내용을 먼저 작성해 주세요.'); return; }
  copyText(msg);
});
document.getElementById('share-mms-btn').addEventListener('click', async () => {
  const msg = document.getElementById('bulletin-message').value.trim();
  const files = state.bulletinImages.map(i => i.file).filter(Boolean);
  if (!msg && files.length === 0) { showToast('공유할 이미지나 내용을 먼저 준비해 주세요.'); return; }
  const cleanMsg = msg.replace(/\{학생이름\}/g, '자녀');
  if (navigator.share) {
    try {
      const shareData = { title: '중등1부 주보 · 광고 안내', text: cleanMsg };
      if (files.length > 0 && navigator.canShare && navigator.canShare({ files })) shareData.files = files;
      await navigator.share(shareData);
      showToast('공유 창을 열었습니다.');
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') return;
    }
  }
  if (cleanMsg) copyText(cleanMsg);
  showToast('브라우저에서 이미지 직접 공유가 제한되어 문자 내용을 복사했습니다.');
});
document.getElementById('open-sms-app-btn').addEventListener('click', () => {
  const phones = getVisibleStudents().filter(s => state.selectedRecipientIds.includes(s.id)).map(s => extractPhone(s.parent)).filter(Boolean);
  const msg = document.getElementById('bulletin-message').value.trim();
  if (phones.length === 0) { showToast('발송 대상을 먼저 선택해 주세요.'); return; }
  if (!msg) { showToast('문자 내용을 먼저 작성해 주세요.'); return; }
  window.location.href = `sms:${phones.join(',')}?body=${encodeURIComponent(msg.replace(/\{학생이름\}/g, '자녀'))}`;
});
document.getElementById('send-direct-api-btn').addEventListener('click', () => {
  const selectedStudents = getVisibleStudents().filter(s => state.selectedRecipientIds.includes(s.id));
  const msg = document.getElementById('bulletin-message').value.trim();
  if (selectedStudents.length === 0) { showToast('발송 대상을 1명 이상 선택해 주세요.'); return; }
  if (!msg) { showToast('문자 내용을 먼저 작성해 주세요.'); return; }
  const phones = selectedStudents.map(s => extractPhone(s.parent)).filter(Boolean);
  const names = selectedStudents.map(s => s.name);
  const preview = names.length > 3 ? `${names.slice(0, 3).join(', ')} 외 ${names.length - 3}명` : names.join(', ');
  const cleanMsg = msg.replace(/\{학생이름\}/g, '자녀');
  triggerDirectSms(phones, cleanMsg, state.bulletinImages, { recipientsPreview: preview });
});

const rosterSelectAllChk = document.getElementById('roster-select-all-chk');
if (rosterSelectAllChk) {
  rosterSelectAllChk.addEventListener('change', () => {
    if (rosterSelectAllChk.checked) {
      lastFilteredRosterIds.forEach(id => selectedRosterIds.add(id));
    } else {
      lastFilteredRosterIds.forEach(id => selectedRosterIds.delete(id));
    }
    renderRosterTab();
  });
}

const delSelStuBtn = document.getElementById('delete-selected-students-btn');
if (delSelStuBtn) {
  delSelStuBtn.addEventListener('click', async () => {
    const ids = Array.from(selectedRosterIds);
    if (ids.length === 0) return;
    if (!confirm(`선택한 학생 ${ids.length}명을 명단에서 삭제하시겠습니까?\n(해당 학생들의 출결 기록도 함께 삭제됩니다.)`)) return;
    await bulkDeleteStudentsByIds(ids, '선택한 학생');
  });
}

const delAllStuBtn = document.getElementById('delete-all-students-btn');
if (delAllStuBtn) {
  delAllStuBtn.addEventListener('click', async () => {
    const ids = [...lastFilteredRosterIds];
    if (ids.length === 0) {
      showToast('삭제할 학생이 없습니다.');
      return;
    }
    const scopeLabel = (state.rosterGradeFilter === '전체' && state.rosterClassFilter === '전체' && state.rosterGenderFilter === '전체' && state.rosterSchoolFilter === '전체')
      ? `'${state.deptName}' 전체 학생 ${ids.length}명`
      : `현재 필터링된 학생 ${ids.length}명`;
    if (!confirm(`정말 ${scopeLabel}을 모두 삭제하시겠습니까?\n삭제 후에는 복구할 수 없으며 출결 기록도 함께 삭제됩니다.`)) return;
    await bulkDeleteStudentsByIds(ids, '학생');
  });
}

const rosterGradeSel = document.getElementById('roster-grade-filter');
if (rosterGradeSel) {
  rosterGradeSel.addEventListener('change', e => {
    state.rosterGradeFilter = e.target.value;
    state.rosterClassFilter = '전체';
    renderRosterTab();
  });
}
const rosterGenderSel = document.getElementById('roster-gender-filter');
if (rosterGenderSel) {
  rosterGenderSel.addEventListener('change', e => {
    state.rosterGenderFilter = e.target.value;
    renderRosterTab();
  });
}
const rosterResetBtn = document.getElementById('roster-reset-filters-btn');
if (rosterResetBtn) {
  rosterResetBtn.addEventListener('click', () => {
    state.rosterGradeFilter = '전체';
    if (isAdmin()) state.rosterClassFilter = '전체';
    state.rosterGenderFilter = '전체';
    state.rosterSchoolFilter = '전체';
    renderRosterTab();
  });
}

document.getElementById('roster-school-filter').addEventListener('change', e => {
  state.rosterSchoolFilter = e.target.value;
  renderRosterTab();
});

document.getElementById('quick-go-roster-btn').addEventListener('click', () => {
  switchTab('roster');
});

function importStudentRows(rows) {
  if (!rows || rows.length < 2) {
    showToast('불러올 학생 데이터가 없습니다. (1행 제목, 2행부터 학생 정보)');
    return;
  }
  const hdr = rows[0].map(c => String(c || '').trim());
  const colIdx = (kw, fallback = -1) => {
    const idx = hdr.findIndex(h => h.includes(kw));
    return idx !== -1 ? idx : fallback;
  };
  const iName = colIdx('이름', 0);
  const iGender = colIdx('성별');
  const iClass = colIdx('반', iGender === 1 ? 2 : 1);
  const iSchool = colIdx('학교');
  const iBirth = colIdx('생일');
  const iBaptism = colIdx('세례');
  const iParent = colIdx('보호자');
  const iTeacher = colIdx('교사');
  const iNew = colIdx('새친구');
  const iNote = colIdx('비고');

  let added = 0;
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i].map(c => String(c ?? '').trim());
    const get = idx => (idx >= 0 && idx < r.length ? r[idx] : '');
    const name = get(iName);
    if (!name) continue;
    const className = get(iClass);
    state.students.push({
      id: 's_' + Date.now() + '_' + i,
      name,
      gender: get(iGender),
      className: isAdmin() ? (className || '미배정') : state.currentUser.assignedClass,
      school: get(iSchool),
      birthday: get(iBirth),
      baptism: get(iBaptism) || '해당사항 없음',
      parent: get(iParent),
      teacher: get(iTeacher) || (isAdmin() ? '' : state.currentUser.name),
      newcomer: String(get(iNew)).toUpperCase() === 'Y',
      note: get(iNote)
    });
    added++;
  }
  if (isSupabaseEnv() && state.currentDeptId && added > 0) {
    const recent = state.students.slice(-added);
    const rowsToInsert = recent.map(s => ({
      dept_id: state.currentDeptId,
      name: s.name,
      gender: s.gender,
      class_name: s.className,
      school: s.school,
      birthday: s.birthday,
      baptism: s.baptism,
      parent_contact: s.parent,
      teacher_name: s.teacher,
      is_newcomer: s.newcomer,
      note: s.note,
      photo_url: ''
    }));
    supabase.from('students').insert(rowsToInsert).select().then(({ data }) => {
      if (Array.isArray(data)) {
        state.students.splice(state.students.length - added, added, ...data.map(r => ({
          id: r.id, name: r.name, gender: r.gender || '', className: r.class_name,
          school: r.school || '', birthday: r.birthday || '', baptism: r.baptism || '해당사항 없음',
          parent: r.parent_contact || '', teacher: r.teacher_name || '', newcomer: !!r.is_newcomer,
          note: r.note || '', photo: r.photo_url || ''
        })));
        renderAll();
      }
    });
  }
  saveState();
  renderAll();
  showToast(`${added}명의 학생 명단을 성공적으로 불러왔습니다.`);
}

// Excel / CSV Listeners
document.getElementById('download-template-btn').addEventListener('click', () => {
  const header = '이름,성별,반,학교,생일(MM-DD),세례여부,보호자 연락처,담당 교사,새친구(Y/N),비고\n';
  downloadCSV(`${state.deptName || '주일온'}_명단_양식.csv`, header);
  showToast('학교 항목이 포함된 빈 명단 양식 CSV를 내려받았습니다.');
});
document.getElementById('export-csv-btn').addEventListener('click', () => {
  const orderedDates = [...state.dates].sort((a, b) => a.localeCompare(b));
  const headers = ['이름', '성별', '반', '학교', '생일', '세례여부', '보호자 연락처', '담당 교사', '새친구', '비고', ...orderedDates];
  const statusMap = { present: '출석', online: '온라인', absent: '결석', unchecked: '-' };
  const lines = [headers.map(escapeCSV).join(',')];
  getVisibleStudents().forEach(s => {
    const base = [s.name, s.gender || '', s.className, s.school || '', s.birthday, s.baptism || '해당사항 없음', s.parent, s.teacher, s.newcomer ? 'Y' : 'N', s.note];
    const att = orderedDates.map(d => statusMap[getRecord(d, s.id).status] || '-');
    lines.push([...base, ...att].map(escapeCSV).join(','));
  });
  const fileScope = isAdmin() ? `${state.deptName || '주일온'}_전체` : state.currentUser.assignedClass.replace(/\s+/g, '_');
  downloadCSV(`${fileScope}_출석부_${state.selectedDate}.csv`, lines.join('\n'));
  showToast('출석부 CSV 파일을 내보냈습니다.');
});
document.getElementById('csv-import-input').addEventListener('change', e => {
  const file = e.target.files[0];
  if (!file) return;
  const lower = file.name.toLowerCase();
  if ((lower.endsWith('.xlsx') || lower.endsWith('.xls')) && typeof XLSX !== 'undefined') {
    const reader = new FileReader();
    reader.onload = ev => {
      try {
        const wb = XLSX.read(new Uint8Array(ev.target.result), { type: 'array' });
        const sheet = wb.Sheets[wb.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
        importStudentRows(rows);
      } catch (err) {
        showToast('엑셀 파일을 읽지 못했습니다. 양식을 확인하거나 CSV로 저장해 올려주세요.');
      }
    };
    reader.readAsArrayBuffer(file);
  } else {
    const reader = new FileReader();
    reader.onload = ev => {
      importStudentRows(parseCSV(ev.target.result));
    };
    reader.readAsText(file, 'UTF-8');
  }
  e.target.value = '';
});

// Offering Form & CSV Listeners (4 categories + auto total)
document.querySelectorAll('.off-cat-input').forEach(inp => {
  inp.addEventListener('input', updateOfferingLiveTotal);
});

document.getElementById('offering-form').addEventListener('submit', async e => {
  e.preventDefault();
  if (!isAdmin()) return;
  const sunday = Math.max(0, Number(document.getElementById('off-sunday').value || 0));
  const thanksgiving = Math.max(0, Number(document.getElementById('off-thanksgiving').value || 0));
  const tithe = Math.max(0, Number(document.getElementById('off-tithe').value || 0));
  const other = Math.max(0, Number(document.getElementById('off-other').value || 0));
  const amount = sunday + thanksgiving + tithe + other;
  const handler = document.getElementById('off-handler').value.trim();
  const pastorConfirmed = document.getElementById('off-pastor-check').checked;
  const directorConfirmed = document.getElementById('off-director-check').checked;
  const note = document.getElementById('off-note').value.trim();
  if (isSupabaseEnv() && state.currentDeptId) {
    const { error } = await supabase.from('offerings').upsert({
      dept_id: state.currentDeptId,
      service_date: state.selectedDate,
      sunday_amount: sunday,
      thanksgiving_amount: thanksgiving,
      tithe_amount: tithe,
      other_amount: other,
      handler,
      pastor_confirmed: pastorConfirmed,
      director_confirmed: directorConfirmed,
      note,
      updated_at: new Date().toISOString()
    }, { onConflict: 'dept_id,service_date' });
    if (error) {
      showToast('헌금 클라우드 저장 실패: ' + error.message);
      return;
    }
  }
  state.offerings[state.selectedDate] = { sunday, thanksgiving, tithe, other, amount, handler, pastorConfirmed, directorConfirmed, note };
  snapshotCurrentDept();
  saveState();
  renderOfferingsPanel();
  renderHeroAttendanceBanner();
  showToast(`${formatDateLabel(state.selectedDate)} 헌금 총액 ${formatWon(amount)}이 저장되었습니다.`);
});

document.getElementById('export-offering-csv-btn').addEventListener('click', () => {
  const dates = Object.keys(state.offerings || {}).sort((a, b) => a.localeCompare(b));
  const headers = ['예배일', '분기', '주일헌금', '감사헌금', '십일조', '기타헌금', '금주헌금총액', '연간누적합계', '헌금담당자', '교역자확인', '부장확인', '비고'];
  const lines = [headers.map(escapeCSV).join(',')];
  const runningByYear = {};
  dates.forEach(d => {
    const o = getOffering(d);
    if (o.total === 0 && !o.note && !o.handler) return;
    const y = d.split('-')[0];
    runningByYear[y] = (runningByYear[y] || 0) + o.total;
    lines.push([
      d, `${getQuarterOfDate(d)}분기`, o.sunday, o.thanksgiving, o.tithe, o.other, o.total, runningByYear[y],
      o.handler, o.pastorConfirmed ? '확인' : '미확인', o.directorConfirmed ? '확인' : '미확인', o.note
    ].map(escapeCSV).join(','));
  });
  downloadCSV(`${state.deptName || '주일온'}_헌금내역_${state.selectedDate}.csv`, lines.join('\n'));
  showToast('헌금 내역 CSV를 내려받았습니다.');
});

// Tab: Annual Plan & Meeting Minutes
function renderPlanningTab() {
  const admin = isAdmin();
  document.querySelectorAll('.admin-only-plan').forEach(el => el.classList.toggle('hidden', !admin));

  // Year Filter for Annual Plans
  const curY = String(new Date().getFullYear());
  const years = Array.from(new Set([curY, ...state.annualPlans.map(p => String(p.year || curY))])).sort((a, b) => b.localeCompare(a));
  if (!years.includes(state.planYearFilter)) state.planYearFilter = years[0];
  const ySel = document.getElementById('plan-year-filter');
  ySel.innerHTML = years.map(y => `<option value="${y}" ${y === state.planYearFilter ? 'selected' : ''}>${y}년</option>`).join('');

  const plans = state.annualPlans
    .filter(p => String(p.year) === state.planYearFilter)
    .sort((a, b) => Number(a.month) - Number(b.month) || String(a.dateLabel || '').localeCompare(String(b.dateLabel || '')));

  const planBody = document.getElementById('annual-plan-body');
  if (plans.length === 0) {
    planBody.innerHTML = `<tr><td colspan="10" class="py-8 text-center text-slate-400 text-xs sm:text-sm">${state.planYearFilter}년 등록된 연간 계획이 없습니다.${admin ? " '계획 추가' 버튼으로 사역 일정을 등록해 보세요." : ''}</td></tr>`;
  } else {
    planBody.innerHTML = plans.map(p => {
      const stColor = p.status === '완료' ? 'bg-emerald-100 text-emerald-800' : (p.status === '진행중' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600');
      return `
        <tr class="hover:bg-slate-50/70">
          <td class="py-2.5 px-3.5 font-bold text-indigo-700">${escapeHtml(p.month)}월 ${p.dateLabel ? `<span class="text-slate-500 font-normal">(${escapeHtml(p.dateLabel)})</span>` : ''}</td>
          <td class="py-2.5 px-3.5"><span class="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 text-xs font-semibold">${escapeHtml(p.category || '기타')}</span></td>
          <td class="py-2.5 px-3.5 font-bold text-slate-900">${escapeHtml(p.title)}</td>
          <td class="py-2.5 px-3.5 text-slate-600">${escapeHtml(p.manager || '-')}</td>
          <td class="py-2.5 px-3.5 text-right font-semibold text-slate-700">${p.budget ? formatWon(p.budget) : '-'}</td>
          <td class="py-2.5 px-3.5 text-center"><span class="px-2 py-0.5 rounded-full text-[11px] font-bold ${stColor}">${escapeHtml(p.status || '예정')}</span></td>
          <td class="py-2.5 px-3.5 text-slate-500 text-xs">${escapeHtml(p.note || '-')}</td>
          <td class="py-2.5 px-3.5 text-right whitespace-nowrap">
            ${admin ? `<button type="button" data-plan-id="${p.id}" class="edit-plan-btn text-xs font-semibold text-indigo-600 hover:text-indigo-800 mr-2">수정</button><button type="button" data-plan-id="${p.id}" class="delete-plan-btn text-xs font-semibold text-rose-600 hover:text-rose-800">삭제</button>` : '<span class="text-xs text-slate-300">-</span>'}
          </td>
        </tr>
      `;
    }).join('');

    if (admin) {
      planBody.querySelectorAll('.edit-plan-btn').forEach(btn => btn.addEventListener('click', () => openPlanModal(btn.dataset.planId)));
      planBody.querySelectorAll('.delete-plan-btn').forEach(btn => btn.addEventListener('click', () => {
        const planId = btn.dataset.planId;
        state.annualPlans = state.annualPlans.filter(p => p.id !== planId);
        if (isSupabaseEnv()) supabase.from('annual_plans').delete().eq('id', planId).then(() => {});
        saveState();
        renderPlanningTab();
        showToast('연간 계획 항목이 삭제되었습니다.');
      }));
    }
  }

  // Render Meeting Minutes
  const minutesEl = document.getElementById('meeting-minutes-list');
  const minutes = [...state.meetingMinutes].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  if (minutes.length === 0) {
    minutesEl.innerHTML = `<div class="py-8 text-center text-slate-400 text-xs sm:text-sm border border-dashed border-slate-200 rounded-xl">등록된 회의록이 없습니다.${admin ? " '회의록 작성' 버튼을 눌러 회의를 기록해 보세요." : ''}</div>`;
  } else {
    minutesEl.innerHTML = minutes.map(m => `
      <div class="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-2">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-2">
            <span class="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-xs font-bold">${escapeHtml(m.date)}</span>
            <h3 class="text-sm font-bold text-slate-900">${escapeHtml(m.title)}</h3>
            ${m.writer ? `<span class="text-xs text-slate-400">작성: ${escapeHtml(m.writer)}</span>` : ''}
          </div>
          <div class="flex items-center gap-2">
            <button type="button" data-min-id="${m.id}" class="copy-minute-btn px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-xs font-semibold text-slate-700">복사</button>
            ${admin ? `<button type="button" data-min-id="${m.id}" class="edit-minute-btn text-xs font-semibold text-indigo-600 hover:text-indigo-800">수정</button><button type="button" data-min-id="${m.id}" class="delete-minute-btn text-xs font-semibold text-rose-600 hover:text-rose-800">삭제</button>` : ''}
          </div>
        </div>
        ${m.attendees ? `<p class="text-xs text-slate-600"><strong>참석자:</strong> ${escapeHtml(m.attendees)}</p>` : ''}
        ${m.agenda ? `<p class="text-xs text-slate-700 whitespace-pre-line"><strong>주요 안건:</strong> ${escapeHtml(m.agenda)}</p>` : ''}
        <p class="text-xs text-slate-800 whitespace-pre-line"><strong>결정 사항:</strong> ${escapeHtml(m.decisions)}</p>
        ${m.actions ? `<p class="text-xs text-indigo-700 whitespace-pre-line"><strong>향후 과제:</strong> ${escapeHtml(m.actions)}</p>` : ''}
      </div>
    `).join('');

    minutesEl.querySelectorAll('.copy-minute-btn').forEach(btn => btn.addEventListener('click', () => {
      const m = state.meetingMinutes.find(x => x.id === btn.dataset.minId);
      if (!m) return;
      const text = `[${state.deptName || '주일온'} 회의록] ${m.title} (${m.date})\n` +
        (m.attendees ? `• 참석자: ${m.attendees}\n` : '') +
        (m.agenda ? `• 주요 안건: ${m.agenda}\n` : '') +
        `• 결정 사항: ${m.decisions}\n` +
        (m.actions ? `• 향후 과제: ${m.actions}` : '');
      copyText(text);
    }));

    if (admin) {
      minutesEl.querySelectorAll('.edit-minute-btn').forEach(btn => btn.addEventListener('click', () => openMinuteModal(btn.dataset.minId)));
      minutesEl.querySelectorAll('.delete-minute-btn').forEach(btn => btn.addEventListener('click', () => {
        const minId = btn.dataset.minId;
        state.meetingMinutes = state.meetingMinutes.filter(x => x.id !== minId);
        if (isSupabaseEnv()) supabase.from('meeting_minutes').delete().eq('id', minId).then(() => {});
        saveState();
        renderPlanningTab();
        showToast('회의록이 삭제되었습니다.');
      }));
    }
  }
  if (window.lucide) lucide.createIcons();
}

function openPlanModal(planId = null) {
  document.getElementById('plan-form').reset();
  if (planId) {
    const p = state.annualPlans.find(x => x.id === planId);
    if (!p) return;
    document.getElementById('plan-modal-title').textContent = '연간 계획 수정';
    document.getElementById('plan-edit-id').value = p.id;
    document.getElementById('plan-year').value = p.year;
    document.getElementById('plan-month').value = p.month;
    document.getElementById('plan-date-label').value = p.dateLabel || '';
    document.getElementById('plan-title').value = p.title || '';
    document.getElementById('plan-category').value = p.category || '예배';
    document.getElementById('plan-manager').value = p.manager || '';
    document.getElementById('plan-budget').value = p.budget || '';
    document.getElementById('plan-status').value = p.status || '예정';
    document.getElementById('plan-note').value = p.note || '';
  } else {
    document.getElementById('plan-modal-title').textContent = '연간 계획 추가';
    document.getElementById('plan-edit-id').value = '';
    document.getElementById('plan-year').value = state.planYearFilter || String(new Date().getFullYear());
  }
  const modal = document.getElementById('plan-modal');
  modal.classList.remove('hidden');
  modal.classList.add('flex');
}
function closePlanModal() {
  document.getElementById('plan-modal').classList.add('hidden');
  document.getElementById('plan-modal').classList.remove('flex');
}

function openMinuteModal(minId = null) {
  document.getElementById('minute-form').reset();
  if (minId) {
    const m = state.meetingMinutes.find(x => x.id === minId);
    if (!m) return;
    document.getElementById('minute-modal-title').textContent = '회의록 수정';
    document.getElementById('minute-edit-id').value = m.id;
    document.getElementById('minute-date').value = m.date || '';
    document.getElementById('minute-title').value = m.title || '';
    document.getElementById('minute-attendees').value = m.attendees || '';
    document.getElementById('minute-agenda').value = m.agenda || '';
    document.getElementById('minute-decisions').value = m.decisions || '';
    document.getElementById('minute-actions').value = m.actions || '';
  } else {
    document.getElementById('minute-modal-title').textContent = '회의록 작성';
    document.getElementById('minute-edit-id').value = '';
    document.getElementById('minute-date').value = state.selectedDate || getLatestSundayISO();
  }
  const modal = document.getElementById('minute-modal');
  modal.classList.remove('hidden');
  modal.classList.add('flex');
}
function closeMinuteModal() {
  document.getElementById('minute-modal').classList.add('hidden');
  document.getElementById('minute-modal').classList.remove('flex');
}

document.getElementById('plan-year-filter').addEventListener('change', e => {
  state.planYearFilter = e.target.value;
  renderPlanningTab();
});
document.getElementById('open-add-plan-btn').addEventListener('click', () => openPlanModal(null));
document.getElementById('close-plan-modal').addEventListener('click', closePlanModal);
document.getElementById('cancel-plan-modal').addEventListener('click', closePlanModal);
document.getElementById('plan-form').addEventListener('submit', e => {
  e.preventDefault();
  if (!isAdmin()) return;
  const editId = document.getElementById('plan-edit-id').value;
  const payload = {
    year: Number(document.getElementById('plan-year').value),
    month: Number(document.getElementById('plan-month').value),
    dateLabel: document.getElementById('plan-date-label').value.trim(),
    title: document.getElementById('plan-title').value.trim(),
    category: document.getElementById('plan-category').value,
    manager: document.getElementById('plan-manager').value.trim(),
    budget: Number(document.getElementById('plan-budget').value || 0),
    status: document.getElementById('plan-status').value,
    note: document.getElementById('plan-note').value.trim()
  };
  if (editId) {
    const idx = state.annualPlans.findIndex(x => x.id === editId);
    if (idx !== -1) state.annualPlans[idx] = { ...state.annualPlans[idx], ...payload };
    if (isSupabaseEnv()) {
      supabase.from('annual_plans').update({
        year: payload.year, month: payload.month, date_label: payload.dateLabel,
        title: payload.title, category: payload.category, manager: payload.manager,
        budget: payload.budget, status: payload.status, note: payload.note
      }).eq('id', editId).then(() => {});
    }
    showToast('연간 계획이 수정되었습니다.');
  } else {
    const newPlanId = 'p_' + Date.now();
    state.annualPlans.push({ id: newPlanId, ...payload });
    if (isSupabaseEnv() && state.currentDeptId) supabase.from('annual_plans').insert({ dept_id: state.currentDeptId, year: payload.year, month: payload.month, date_label: payload.dateLabel, title: payload.title, category: payload.category, manager: payload.manager, budget: payload.budget, status: payload.status, note: payload.note }).select().single().then(({ data }) => { if (data) { const item = state.annualPlans.find(x => x.id === newPlanId); if (item) item.id = data.id; } });
    showToast('연간 계획이 추가되었습니다.');
  }
  state.planYearFilter = String(payload.year);
  saveState();
  closePlanModal();
  renderPlanningTab();
});

document.getElementById('export-plan-csv-btn').addEventListener('click', () => {
  const plans = state.annualPlans
    .filter(p => String(p.year) === state.planYearFilter)
    .sort((a, b) => Number(a.month) - Number(b.month));
  const headers = ['연도', '월', '상세일자', '구분', '사역·행사명', '담당자', '예산', '상태', '비고'];
  const lines = [headers.map(escapeCSV).join(',')];
  plans.forEach(p => lines.push([p.year, `${p.month}월`, p.dateLabel, p.category, p.title, p.manager, p.budget, p.status, p.note].map(escapeCSV).join(',')));
  downloadCSV(`${state.deptName || '주일온'}_${state.planYearFilter}_연간계획서.csv`, lines.join('\n'));
  showToast('연간 계획서 CSV를 내려받았습니다.');
});

document.getElementById('open-add-minute-btn').addEventListener('click', () => openMinuteModal(null));
document.getElementById('close-minute-modal').addEventListener('click', closeMinuteModal);
document.getElementById('cancel-minute-modal').addEventListener('click', closeMinuteModal);
document.getElementById('minute-form').addEventListener('submit', e => {
  e.preventDefault();
  if (!isAdmin()) return;
  const editId = document.getElementById('minute-edit-id').value;
  const payload = {
    date: document.getElementById('minute-date').value,
    title: document.getElementById('minute-title').value.trim(),
    attendees: document.getElementById('minute-attendees').value.trim(),
    agenda: document.getElementById('minute-agenda').value.trim(),
    decisions: document.getElementById('minute-decisions').value.trim(),
    actions: document.getElementById('minute-actions').value.trim(),
    writer: state.currentUser ? state.currentUser.name : ''
  };
  if (editId) {
    const idx = state.meetingMinutes.findIndex(x => x.id === editId);
    if (idx !== -1) state.meetingMinutes[idx] = { ...state.meetingMinutes[idx], ...payload };
    if (isSupabaseEnv()) {
      supabase.from('meeting_minutes').update({
        meeting_date: payload.date, title: payload.title, attendees: payload.attendees,
        agenda: payload.agenda, decisions: payload.decisions, actions: payload.actions, writer: payload.writer
      }).eq('id', editId).then(() => {});
    }
    showToast('회의록이 수정되었습니다.');
  } else {
    const newMinId = 'm_' + Date.now();
    state.meetingMinutes.push({ id: newMinId, ...payload });
    if (isSupabaseEnv() && state.currentDeptId) {
      supabase.from('meeting_minutes').insert({
        dept_id: state.currentDeptId, meeting_date: payload.date, title: payload.title,
        attendees: payload.attendees, agenda: payload.agenda, decisions: payload.decisions,
        actions: payload.actions, writer: payload.writer
      }).select().single().then(({ data }) => {
        if (data) { const item = state.meetingMinutes.find(x => x.id === newMinId); if (item) item.id = data.id; }
      });
    }
    showToast('새 회의록이 저장되었습니다.');
  }
  saveState();
  closeMinuteModal();
  renderPlanningTab();
});

document.getElementById('officer-date-select').addEventListener('change', e => {
  state.selectedDate = e.target.value;
  renderAll();
});

let pendingNoticeImages = [];
document.getElementById('notice-image-input').addEventListener('change', async e => {
  const files = Array.from(e.target.files || []);
  if (files.length === 0) return;
  for (let i = 0; i < files.length; i++) {
    if (!files[i].type.startsWith('image/')) continue;
    try {
      const dataUrl = await resizeImageFile(files[i], 1080, 0.82);
      pendingNoticeImages.push({
        id: 'nimg_' + Date.now() + '_' + i,
        name: files[i].name,
        dataUrl
      });
    } catch (err) {}
  }
  renderNoticeEditorPreviews();
  showToast(`${files.length}장의 주보 이미지를 추가했습니다. 저장 버튼을 눌러 반영하세요.`);
  e.target.value = '';
});

document.getElementById('notice-form').addEventListener('submit', e => {
  e.preventDefault();
  if (!isAdmin()) return;
  const curDate = state.selectedDate;
  if (isSupabaseEnv() && state.currentDeptId) {
    supabase.from('weekly_bulletins').upsert({
      dept_id: state.currentDeptId, service_date: curDate,
      sermon: document.getElementById('notice-sermon').value.trim(),
      verse: document.getElementById('notice-verse').value.trim(),
      body: document.getElementById('notice-body').value.trim(),
      link: document.getElementById('notice-link').value.trim(),
      images_json: pendingNoticeImages.map(i => ({ ...i })),
      updated_at: new Date().toISOString()
    }, { onConflict: 'dept_id,service_date' }).then(() => {});
  }
  state.weeklyBulletins[curDate] = {
    sermon: document.getElementById('notice-sermon').value.trim(),
    verse: document.getElementById('notice-verse').value.trim(),
    body: document.getElementById('notice-body').value.trim(),
    link: document.getElementById('notice-link').value.trim(),
    images: pendingNoticeImages.map(i => ({ ...i }))
  };
  saveState();
  renderNoticeTab();
  showToast(`${formatDateLabel(curDate)} 주보 · 광고(이미지 ${pendingNoticeImages.length}장)가 저장되어 모든 선생님께 공유되었습니다.`);
});

document.getElementById('use-notice-for-sms-btn').addEventListener('click', () => {
  const b = (state.weeklyBulletins && state.weeklyBulletins[state.selectedDate]) || {};
  const imgs = getBulletinImagesList(b);
  document.getElementById('b-sermon').value = b.sermon || '';
  document.getElementById('b-verse').value = b.verse || '';
  document.getElementById('b-notice').value = b.body || '';
  document.getElementById('b-link').value = b.link || '';
  if (imgs.length > 0) {
    state.bulletinImages = imgs.map((img, i) => ({
      id: 'notice_img_' + Date.now() + '_' + i,
      name: img.name || `주보_${i + 1}.png`,
      dataUrl: img.dataUrl
    }));
  }
  applyBulletinTemplate('bulletin');
  const visible = getVisibleStudents();
  state.selectedRecipientIds = visible.map(s => s.id);
  switchTab('bulletin');
  showToast(`금주 주보 내용과 이미지 ${imgs.length}장이 문자 전송 화면에 자동 적용되었습니다.`);
});

// Self-Signup & My Password Change & Roster Class Filter Listeners
function setAuthModeTab(mode) {
  const isSignup = mode === 'signup';
  const loginBtn = document.getElementById('tab-mode-login');
  const signupBtn = document.getElementById('tab-mode-signup');
  if (loginBtn && signupBtn) {
    loginBtn.className = isSignup
      ? 'py-2 rounded-lg text-xs font-semibold text-slate-600 hover:text-slate-900 transition'
      : 'py-2 rounded-lg text-xs font-bold bg-white text-indigo-700 shadow-sm transition';
    signupBtn.className = isSignup
      ? 'py-2 rounded-lg text-xs font-bold bg-white text-indigo-700 shadow-sm transition'
      : 'py-2 rounded-lg text-xs font-semibold text-slate-600 hover:text-slate-900 transition';
  }
  const hasAccounts = isSupabaseEnv() ? state.hasRemoteAccounts : state.accounts.length > 0;
  if (hasAccounts) {
    document.getElementById('login-form').classList.toggle('hidden', isSignup);
    document.getElementById('signup-form').classList.toggle('hidden', !isSignup);
    document.getElementById('signup-error-msg').classList.add('hidden');
    document.getElementById('auth-heading').textContent = isSignup ? '주일온 회원가입 신청' : '주일온 로그인';
  }
}

document.getElementById('tab-mode-login').addEventListener('click', () => setAuthModeTab('login'));
document.getElementById('tab-mode-signup').addEventListener('click', () => setAuthModeTab('signup'));
document.getElementById('show-signup-btn').addEventListener('click', () => setAuthModeTab('signup'));
document.getElementById('back-to-login-btn').addEventListener('click', () => setAuthModeTab('login'));

document.getElementById('form-class').addEventListener('input', e => {
  const autoTeacher = findTeacherForClass(e.target.value);
  if (autoTeacher) {
    document.getElementById('form-teacher').value = autoTeacher;
  }
});

document.getElementById('su-dept').addEventListener('change', () => {
  const val = document.getElementById('su-dept').value;
  const newWrap = document.getElementById('su-new-dept-wrap');
  const newInput = document.getElementById('su-new-dept-name');
  const isNew = val === '__NEW_DEPT__';
  if (newWrap) newWrap.classList.toggle('hidden', !isNew);
  if (newInput) {
    newInput.required = isNew;
    if (isNew) newInput.focus();
  }
  refreshSignupClassList();
});

document.getElementById('signup-form').addEventListener('submit', async e => {
  e.preventDefault();
  const chosenDept = (document.getElementById('su-dept').value || '').trim();
  const name = document.getElementById('su-name').value.trim();
  const rawClass = document.getElementById('su-class').value.trim();
  const loginId = document.getElementById('su-login-id').value.trim();
  const pin = document.getElementById('su-pin').value.trim();
  const phone = document.getElementById('su-phone').value.trim();
  const inviteCode = (document.getElementById('su-invite-code') ? document.getElementById('su-invite-code').value : '').trim().toUpperCase();
  const errEl = document.getElementById('signup-error-msg');
  if (!chosenDept) {
    errEl.textContent = '소속 부서를 선택해 주세요.';
    errEl.classList.remove('hidden');
    return;
  }

  const isNewDept = chosenDept === '__NEW_DEPT__';
  const newDeptName = (document.getElementById('su-new-dept-name') ? document.getElementById('su-new-dept-name').value : '').trim();
  const targetDeptName = isNewDept ? newDeptName : chosenDept;

  if (isNewDept && !newDeptName) {
    errEl.textContent = '개설할 부서명을 입력해 주세요. (예: 중등1부, 고등2부)';
    errEl.classList.remove('hidden');
    return;
  }
  if (isNewDept && !inviteCode) {
    errEl.textContent = '새 부서 개설은 마스터에게 받은 부장·교역자 초대 코드를 입력해야 합니다.';
    errEl.classList.remove('hidden');
    return;
  }

  if (isSupabaseEnv()) {
    const email = toAuthEmail(loginId);
    const deptId = isNewDept ? null : state.deptIdMap[chosenDept];
    if (!isNewDept && !deptId) {
      errEl.textContent = '선택한 부서 정보를 찾을 수 없습니다.';
      errEl.classList.remove('hidden');
      return;
    }
    if (inviteCode) {
      const { data: codeOk, error: verifyErr } = await supabase.rpc('verify_global_director_invite', {
        code_input: inviteCode
      });
      if (verifyErr || !codeOk) {
        errEl.textContent = '초대 코드가 일치하지 않습니다. 마스터에게 받은 6자리 코드를 다시 확인해 주세요.';
        errEl.classList.remove('hidden');
        return;
      }
    }
    const { data, error } = await supabase.auth.signUp({ email, password: pin });
    if (error || !data.user) {
      errEl.textContent = error ? ('가입 실패: ' + error.message) : '가입 처리 중 오류가 발생했습니다.';
      errEl.classList.remove('hidden');
      return;
    }
    const { error: profErr } = await supabase.from('profiles').insert({
      id: data.user.id,
      email,
      login_id: loginId,
      name,
      role: 'teacher',
      dept_id: deptId,
      assigned_class: rawClass || (inviteCode ? '전체' : '미배정'),
      phone,
      status: 'pending'
    });
    if (profErr) {
      await supabase.auth.signOut();
      errEl.textContent = '프로필 저장 오류: ' + profErr.message;
      errEl.classList.remove('hidden');
      return;
    }
    if (inviteCode) {
      const { data: claimRes, error: claimErr } = await supabase.rpc('claim_director_and_dept', {
        code_input: inviteCode,
        dept_name_input: targetDeptName
      });
      if (!claimErr) {
        errEl.classList.add('hidden');
        document.getElementById('signup-form').reset();
        await sbLoadBootInfo();
        const myProf = await sbFetchMyProfile(data.user.id);
        const finalDeptId = (claimRes && claimRes.dept_id) || (myProf && myProf.dept_id);
        if (myProf && finalDeptId) {
          if (!state.departments.includes(targetDeptName)) state.departments.push(targetDeptName);
          state.deptIdMap[targetDeptName] = finalDeptId;
          await sbLoadDepartmentData(finalDeptId, targetDeptName);
          loginAs({
            id: myProf.id,
            loginId: myProf.login_id,
            email: myProf.email,
            name: myProf.name,
            role: myProf.role,
            title: getRoleTitle(myProf.role),
            dept: targetDeptName,
            deptId: finalDeptId,
            assignedClass: myProf.assigned_class || '전체',
            phone: myProf.phone || '',
            status: myProf.status
          });
          showToast(isNewDept
            ? `'${targetDeptName}' 부서가 개설되었으며 부서 마스터로 입장했습니다!`
            : `${targetDeptName} 부장·교역자(부서 마스터)로 자동 승인되어 입장했습니다!`);
          return;
        }
        await supabase.auth.signOut();
        setAuthModeTab('login');
        showToast(`${targetDeptName} 부장·교역자로 자동 승인되었습니다. 지금 바로 로그인하세요!`);
        return;
      }
    }
    await supabase.auth.signOut();
    errEl.classList.add('hidden');
    document.getElementById('signup-form').reset();
    setAuthModeTab('login');
    showToast('회원가입 신청이 완료되었습니다. 소속 부서 부장·교역자 승인 후 로그인하실 수 있습니다.');
    return;
  }

  const dup = state.accounts.some(a => String(a.loginId || '').toLowerCase() === loginId.toLowerCase());
  if (dup) {
    errEl.textContent = '이미 사용 중인 아이디입니다. 다른 아이디를 입력해 주세요.';
    errEl.classList.remove('hidden');
    return;
  }
  errEl.classList.add('hidden');
  state.accounts.push({
    id: 'u_' + Date.now(),
    loginId,
    name,
    role: 'teacher',
    title: '일반 선생님',
    dept: chosenDept,
    assignedClass: resolveCanonicalClassName(rawClass, chosenDept) || '미배정',
    phone,
    pin,
    status: 'pending'
  });
  saveState();
  document.getElementById('signup-form').reset();
  setAuthModeTab('login');
  showToast('회원가입 신청이 완료되었습니다. 관리자 승인 후 로그인하실 수 있습니다.');
});

document.getElementById('open-my-pw-btn').addEventListener('click', () => {
  const wdSec = document.getElementById('self-withdraw-section');
  if (wdSec) wdSec.classList.toggle('hidden', isSystemAdmin());
  document.getElementById('my-pw-form').reset();
  const modal = document.getElementById('my-pw-modal');
  modal.classList.remove('hidden');
  modal.classList.add('flex');
});
function closeMyPwModal() {
  document.getElementById('my-pw-modal').classList.add('hidden');
  document.getElementById('my-pw-modal').classList.remove('flex');
}
document.getElementById('close-my-pw-modal').addEventListener('click', closeMyPwModal);
document.getElementById('cancel-my-pw-modal').addEventListener('click', closeMyPwModal);
const selfWithdrawBtn = document.getElementById('self-withdraw-btn');
if (selfWithdrawBtn) {
  selfWithdrawBtn.addEventListener('click', async () => {
    if (!state.currentUser || isSystemAdmin()) return;
    if (!confirm('정말 주일온에서 회원 탈퇴하시겠습니까?\n탈퇴 시 계정 정보가 즉시 삭제되며, 나중에 같은 아이디로 다시 가입할 수 있습니다.')) return;
    const myId = state.currentUser.id;
    if (isSupabaseEnv()) {
      const { error } = await supabase.rpc('delete_my_account');
      if (error) {
        showToast('회원 탈퇴 실패: ' + error.message);
        return;
      }
    }
    state.accounts = state.accounts.filter(a => a.id !== myId);
    saveState();
    closeMyPwModal();
    await logout();
    showToast('회원 탈퇴가 완료되었습니다.');
  });
}
document.getElementById('my-pw-form').addEventListener('submit', async e => {
  e.preventDefault();
  if (!state.currentUser) return;
  const cur = document.getElementById('my-pw-current').value.trim();
  const next = document.getElementById('my-pw-new').value.trim();
  if (isSupabaseEnv()) {
    const { error } = await supabase.auth.updateUser({ password: next });
    if (error) {
      showToast('비밀번호 변경 실패: ' + error.message);
      return;
    }
    closeMyPwModal();
    showToast('내 비밀번호가 안전하게 변경되었습니다.');
    return;
  }
  if (state.currentUser.pin !== cur) {
    showToast('현재 비밀번호가 일치하지 않습니다.');
    return;
  }
  state.currentUser.pin = next;
  const idx = state.accounts.findIndex(a => a.id === state.currentUser.id);
  if (idx !== -1) state.accounts[idx].pin = next;
  saveState();
  closeMyPwModal();
  showToast('내 비밀번호가 안전하게 변경되었습니다.');
});

document.getElementById('roster-class-filter').addEventListener('change', e => {
  state.rosterClassFilter = e.target.value;
  state.rosterSchoolFilter = '전체';
  renderRosterTab();
});

let pendingStudentPhoto = null;
let activeLightboxPhotoId = null;

function resizeImageFile(file, maxDim = 960, quality = 0.8) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = ev => {
      const img = new Image();
      img.onload = () => {
        let w = img.width, h = img.height;
        if (w > maxDim || h > maxDim) {
          if (w >= h) { h = Math.round(h * (maxDim / w)); w = maxDim; }
          else { w = Math.round(w * (maxDim / h)); h = maxDim; }
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = reject;
      img.src = ev.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function renderStudentPhotoPreview(dataUrl) {
  const wrap = document.getElementById('form-photo-preview-wrap');
  const rmBtn = document.getElementById('form-photo-remove-btn');
  if (dataUrl) {
    wrap.innerHTML = `<img src="${dataUrl}" alt="프로필 미리보기" class="w-full h-full object-cover" />`;
    rmBtn.classList.remove('hidden');
  } else {
    wrap.innerHTML = `<i data-lucide="user" class="w-7 h-7 text-indigo-400"></i>`;
    rmBtn.classList.add('hidden');
    if (window.lucide) lucide.createIcons();
  }
}

function openLightbox(dataUrl, title, meta, galleryPhotoId = null) {
  activeLightboxPhotoId = galleryPhotoId;
  document.getElementById('lightbox-img').src = dataUrl;
  document.getElementById('lightbox-title').textContent = title || '사진 보기';
  document.getElementById('lightbox-meta').textContent = meta || '';
  const dl = document.getElementById('lightbox-download-link');
  dl.href = dataUrl;
  dl.download = `${(title || 'juilon_photo').replace(/[^a-zA-Z0-9가-힣_-]/g, '_')}.jpg`;

  const delBtn = document.getElementById('lightbox-delete-btn');
  if (galleryPhotoId) {
    const photo = state.galleryPhotos.find(p => p.id === galleryPhotoId);
    const canDel = isAdmin() || (photo && state.currentUser && photo.uploaderId === state.currentUser.id);
    delBtn.classList.toggle('hidden', !canDel);
  } else {
    delBtn.classList.add('hidden');
  }

  const modal = document.getElementById('lightbox-modal');
  modal.classList.remove('hidden');
  modal.classList.add('flex');
}

function closeLightbox() {
  document.getElementById('lightbox-modal').classList.add('hidden');
  document.getElementById('lightbox-modal').classList.remove('flex');
}

function renderGalleryTab() {
  const curY = String(new Date().getFullYear());
  const years = Array.from(new Set([curY, ...state.galleryPhotos.map(p => String((p.date || curY).split('-')[0]))])).sort((a, b) => b.localeCompare(a));
  if (!years.includes(state.galleryYearFilter)) state.galleryYearFilter = years[0];

  const ySel = document.getElementById('gallery-year-filter');
  ySel.innerHTML = `<option value="전체" ${state.galleryYearFilter === '전체' ? 'selected' : ''}>전체 연도</option>` +
    years.map(y => `<option value="${y}" ${y === state.galleryYearFilter ? 'selected' : ''}>${y}년</option>`).join('');
  document.getElementById('gallery-category-filter').value = state.galleryCategoryFilter;

  const filtered = state.galleryPhotos
    .filter(p => {
      if (state.galleryYearFilter !== '전체' && !String(p.date || '').startsWith(state.galleryYearFilter + '-')) return false;
      if (state.galleryCategoryFilter !== '전체' && p.category !== state.galleryCategoryFilter) return false;
      return true;
    })
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

  const grid = document.getElementById('gallery-grid');
  if (filtered.length === 0) {
    grid.innerHTML = `
      <div class="col-span-2 sm:col-span-3 lg:col-span-4 bg-white rounded-2xl border border-dashed border-slate-200 py-14 px-4 text-center space-y-2">
        <p class="text-sm font-semibold text-slate-500">아직 등록된 사진이 없습니다.</p>
        <p class="text-xs text-slate-400">오른쪽 위 <strong>사진 올리기</strong> 버튼으로 예배나 행사 사진을 올려 보관해 보세요.</p>
      </div>
    `;
    return;
  }

  grid.innerHTML = filtered.map(p => `
    <div class="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm hover:shadow-md transition flex flex-col">
      <button type="button" data-photo-id="${p.id}" class="gal-open-btn relative aspect-[4/3] w-full bg-slate-100 overflow-hidden">
        <img src="${p.dataUrl}" alt="${escapeHtml(p.title)}" class="w-full h-full object-cover hover:scale-105 transition duration-300" />
        <span class="absolute top-2 left-2 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-900/75 text-white">${escapeHtml(p.category || '기타')}</span>
      </button>
      <div class="p-3 flex-1 flex flex-col justify-between gap-2">
        <div>
          <p class="text-xs sm:text-sm font-bold text-slate-900 truncate">${escapeHtml(p.title)}</p>
          <p class="text-[11px] text-slate-500 mt-0.5">${escapeHtml(p.date || '')}${p.uploader ? ' · ' + escapeHtml(p.uploader) : ''}</p>
        </div>
        <div class="flex items-center justify-between pt-1.5 border-t border-slate-100">
          <button type="button" data-photo-id="${p.id}" class="gal-open-btn text-[11px] font-semibold text-slate-600 hover:text-indigo-600">크게 보기</button>
          <a href="${p.dataUrl}" download="${escapeHtml((p.title || 'photo').replace(/[^a-zA-Z0-9가-힣_-]/g, '_'))}.jpg" class="text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 inline-flex items-center gap-0.5">
            <span>다운로드</span>
          </a>
        </div>
      </div>
    </div>
  `).join('');

  grid.querySelectorAll('.gal-open-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const p = state.galleryPhotos.find(x => x.id === btn.dataset.photoId);
      if (p) openLightbox(p.dataUrl, p.title, `${p.date} · ${p.category} · 올린 사람: ${p.uploader || '-'}`, p.id);
    });
  });
}

// Student Photo & Gallery Event Listeners
document.getElementById('form-photo-input').addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file || !file.type.startsWith('image/')) return;
  try {
    pendingStudentPhoto = await resizeImageFile(file, 180, 0.78);
    renderStudentPhotoPreview(pendingStudentPhoto);
  } catch (err) {
    showToast('사진을 처리하지 못했습니다.');
  }
  e.target.value = '';
});

document.getElementById('form-photo-remove-btn').addEventListener('click', () => {
  pendingStudentPhoto = '';
  renderStudentPhotoPreview('');
});

document.getElementById('gallery-year-filter').addEventListener('change', e => {
  state.galleryYearFilter = e.target.value;
  renderGalleryTab();
});
document.getElementById('gallery-category-filter').addEventListener('change', e => {
  state.galleryCategoryFilter = e.target.value;
  renderGalleryTab();
});

document.getElementById('open-upload-photo-btn').addEventListener('click', () => {
  document.getElementById('gallery-form').reset();
  document.getElementById('gal-date').value = state.selectedDate || getLatestSundayISO();
  const modal = document.getElementById('gallery-modal');
  modal.classList.remove('hidden');
  modal.classList.add('flex');
});
function closeGalleryModal() {
  document.getElementById('gallery-modal').classList.add('hidden');
  document.getElementById('gallery-modal').classList.remove('flex');
}
document.getElementById('close-gallery-modal').addEventListener('click', closeGalleryModal);
document.getElementById('cancel-gallery-modal').addEventListener('click', closeGalleryModal);

document.getElementById('gallery-form').addEventListener('submit', async e => {
  e.preventDefault();
  const files = Array.from(document.getElementById('gal-files').files || []);
  if (files.length === 0) { showToast('올릴 사진을 1장 이상 선택해 주세요.'); return; }
  const date = document.getElementById('gal-date').value;
  const category = document.getElementById('gal-category').value;
  const title = document.getElementById('gal-title').value.trim();

  showToast(`${files.length}장의 사진을 최적화해 저장하는 중...`);
  let uploaded = 0;
  for (let i = 0; i < files.length; i++) {
    if (!files[i].type.startsWith('image/')) continue;
    try {
      const dataUrl = await resizeImageFile(files[i], 960, 0.8);
      const newPhotoId = 'gal_' + Date.now() + '_' + i;
      const photoTitle = files.length > 1 ? `${title} (${i + 1})` : title;
      const uploaderName = state.currentUser ? state.currentUser.name : '';
      const uploaderId = state.currentUser ? state.currentUser.id : '';
      state.galleryPhotos.unshift({
        id: newPhotoId,
        date,
        category,
        title: photoTitle,
        uploader: uploaderName,
        uploaderId,
        dataUrl
      });
      if (isSupabaseEnv() && state.currentDeptId) {
        supabase.from('gallery_photos').insert({
          dept_id: state.currentDeptId,
          photo_date: date,
          category,
          title: photoTitle,
          uploader: uploaderName,
          uploader_id: uploaderId || null,
          image_data_url: dataUrl
        }).select().single().then(({ data }) => {
          if (data) { const item = state.galleryPhotos.find(x => x.id === newPhotoId); if (item) item.id = data.id; }
        });
      }
      uploaded++;
    } catch (err) {}
  }
  state.galleryYearFilter = date ? date.split('-')[0] : '전체';
  saveState();
  closeGalleryModal();
  renderGalleryTab();
  showToast(`${uploaded}장의 사진이 사진첩에 저장되었습니다.`);
});

document.getElementById('close-lightbox-modal').addEventListener('click', closeLightbox);
document.getElementById('lightbox-delete-btn').addEventListener('click', () => {
  if (!activeLightboxPhotoId) return;
  const photoId = activeLightboxPhotoId;
  state.galleryPhotos = state.galleryPhotos.filter(p => p.id !== photoId);
  if (isSupabaseEnv()) supabase.from('gallery_photos').delete().eq('id', photoId).then(() => {});
  saveState();
  closeLightbox();
  renderGalleryTab();
  showToast('사진이 삭제되었습니다.');
});

function tryAutoLogin() {
  try {
    const savedId = localStorage.getItem(SESSION_KEY);
    if (savedId && !state.currentUser) {
      const found = state.accounts.find(a => a.id === savedId);
      if (found) loginAs(found);
    }
  } catch (err) {}
}

// Init
async function bootApp() {
  if (isSupabaseEnv()) {
    await sbLoadBootInfo();
    const { data: sessData } = await supabase.auth.getSession();
    if (sessData && sessData.session && sessData.session.user) {
      const { data: prof } = await sbFetchMyProfile(sessData.session.user.id);
      if (prof && prof.status === 'approved') {
        const revDept = {};
        Object.entries(state.deptIdMap).forEach(([k, v]) => { revDept[v] = k; });
        const account = {
          id: prof.id, loginId: prof.login_id, email: prof.email, name: prof.name, role: prof.role,
          title: getRoleTitle(prof.role),
          dept: prof.role === 'admin' ? '전체' : (revDept[prof.dept_id] || state.deptName),
          deptId: prof.dept_id, assignedClass: prof.assigned_class || '미배정',
          phone: prof.phone || '', status: prof.status, pin: '******'
        };
        state.currentUser = account;
        const targetDeptId = prof.dept_id || state.currentDeptId || Object.values(state.deptIdMap)[0];
        await sbLoadDepartmentData(targetDeptId);
        loginAs(account);
        return;
      }
    }
    renderLoginScreen();
    return;
  }
  loadState();
  renderLoginScreen();
  tryAutoLogin();
  syncFromSheet(false);
}
bootApp();
  