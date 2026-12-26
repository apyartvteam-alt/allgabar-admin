'use strict';
// These values only name the project. They are not passwords: the Firestore rules decide who may save.
const CONFIG = {
  apiKey: 'AIzaSyAI8R6Wmkafuov-2QZDWseTYAmll2tJZjI',
  project: 'allgabartv',
  repo: 'apyartvteam-alt/movie-app',
  branch: 'main',
};

const $ = (id) => document.getElementById(id);
const DOC = `projects/${CONFIG.project}/databases/(default)/documents/config/links`;
const API = 'https://firestore.googleapis.com/v1/';
const IDLE_MS = 30 * 60 * 1000;
const PLACES = [['bannerTop', 'အပေါ်ဆုံး ကြော်ငြာ'], ['bannerBottom', 'အောက်ဘားတန်းအပေါ်က ကြော်ငြာ']];

let session = null; // { idToken, refreshToken, until, email }
let data = { ads: [], sites: [] };

/* ---------- small helpers ---------- */
let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  $('toast').classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('on'), 3500);
}

function el(tag, props = {}, ...children) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}

function confirmBox(title, text, yes) {
  $('askTitle').textContent = title;
  $('askText').textContent = text;
  $('askYes').textContent = yes;
  $('ask').showModal();
  return new Promise((done) => {
    const end = (answer) => { $('ask').onclose = null; if ($('ask').open) $('ask').close(); done(answer); };
    $('askYes').onclick = () => end(true);
    $('askNo').onclick = () => end(false);
    $('ask').onclose = () => end(false);
  });
}

/** Runs an action with its button disabled and shows any problem. */
async function run(button, action) {
  if (button) button.disabled = true;
  try {
    await action();
  } catch (e) {
    toast(e.message === 'Failed to fetch' ? 'အင်တာနက် စစ်ပြီး ထပ်လုပ်ပါ' : e.message);
  } finally {
    if (button) button.disabled = false;
  }
}

/* ---------- sign in ---------- */
async function signIn(email, password) {
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${CONFIG.apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const j = await r.json();
  if (!r.ok) {
    const code = String(j.error && j.error.message);
    throw new Error(/PASSWORD|EMAIL|CREDENTIALS/.test(code) ? 'Email ဒါမှမဟုတ် password မှားနေပါတယ်'
      : /TOO_MANY/.test(code) ? 'အကြိမ်များလွန်းပါတယ်၊ ခဏနေမှ ထပ်ဝင်ပါ' : 'ဝင်မရပါ: ' + code);
  }
  keep({ idToken: j.idToken, refreshToken: j.refreshToken, until: Date.now() + j.expiresIn * 1000, email: j.email });
}

function keep(s) {
  session = s;
  // Only for this tab: closing it signs out.
  if (s) sessionStorage.setItem('admin', JSON.stringify(s));
  else sessionStorage.removeItem('admin');
}

async function idToken() {
  if (!session) throw new Error('ပြန်ဝင်ပါ');
  if (session.until - Date.now() > 60000) return session.idToken;
  const r = await fetch(`https://securetoken.googleapis.com/v1/token?key=${CONFIG.apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: session.refreshToken }),
  });
  if (!r.ok) { signOut(); throw new Error('သက်တမ်းကုန်သွားလို့ ပြန်ဝင်ပါ'); }
  const j = await r.json();
  keep({ ...session, idToken: j.id_token, refreshToken: j.refresh_token, until: Date.now() + j.expires_in * 1000 });
  return session.idToken;
}

function signOut() {
  keep(null);
  data = { ads: [], sites: [] };
  $('app').hidden = true;
  $('login').hidden = false;
  $('password').value = '';
}

/* ---------- Firestore ---------- */
function encode(v) {
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return { integerValue: String(v) };
  if (typeof v === 'string') return { stringValue: v };
  return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, encode(x)])) } };
}

function decode(v) {
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(decode);
  if ('mapValue' in v) return fields(v.mapValue.fields);
  return null;
}

const fields = (f) => Object.fromEntries(Object.entries(f || {}).map(([k, v]) => [k, decode(v)]));

async function firestore(url, options = {}) {
  const r = await fetch(API + url, {
    ...options,
    headers: { Authorization: 'Bearer ' + await idToken(), 'Content-Type': 'application/json' },
  });
  if (r.status === 404 && !options.method) return null;
  if (r.status === 403) throw new Error('ခွင့်ပြုချက် မရှိပါ။ Firestore Rules ထဲက UID ကို စစ်ပါ');
  if (!r.ok) throw new Error('မအောင်မြင်ပါ (' + r.status + ')');
  return r.json();
}

async function load() {
  const doc = await firestore(DOC);
  data = { ads: [], sites: [], ...fields(doc && doc.fields) };
  draw();
}

/** Saves one field; undefined deletes it. The other fields stay as they are. */
async function save(path, value) {
  const top = path.split('.')[0];
  const body = value === undefined ? {}
    : { [top]: path === top ? encode(value) : encode({ [path.split('.')[1]]: value }) };
  await firestore(`${DOC}?updateMask.fieldPaths=${path}`, { method: 'PATCH', body: JSON.stringify({ fields: body }) });
  await load();
  toast('သိမ်းပြီးပါပြီ');
}

/** Adds or removes list entries without touching what someone else saved meanwhile. */
async function change(field, how, hosts) {
  await firestore(`projects/${CONFIG.project}/databases/(default)/documents:commit`, {
    method: 'POST',
    body: JSON.stringify({ writes: [{ transform: { document: DOC,
      fieldTransforms: [{ fieldPath: field, [how]: { values: hosts.map(encode) } }] } }] }),
  });
  await load();
  toast('သိမ်းပြီးပါပြီ');
}

/* ---------- drawing ---------- */
const hasAd = (b) => !!b && ((b.image || '').startsWith('data:image/') || !!(b.code || '').trim());

const drawn = {};
/** Redraws a form only when its saved data changed, so that half-typed text stays. */
function ifChanged(name, value, redraw) {
  const now = JSON.stringify(value) || 'none';
  if (drawn[name] === now) return;
  drawn[name] = now;
  redraw();
}

function draw() {
  const on = PLACES.filter(([f]) => data[f] && data[f].on && hasAd(data[f])).length;
  $('tiles').replaceChildren(...[
    ['domains', 'ခွင့်ပြုထားတဲ့ ကြော်ငြာ domain', data.ads.length + ' ခု'],
    ['domains', 'App ထဲဖွင့်မယ့် site', data.sites.length + ' ခု'],
    ['banners', 'App ကြော်ငြာ', on ? on + ' နေရာ ပြနေပါတယ်' : 'ပြမနေပါ'],
    ['update', 'App အပ်ဒိတ် box', data.update && data.update.on ? 'ပြနေပါတယ်' : 'ပြမနေပါ'],
    ['settings', 'GitHub token', token() ? 'ထည့်ပြီးသားပါ' : 'မထည့်ရသေးပါ'],
  ].map(([page, name, state]) => el('button', { onclick: () => show(page) }, el('span', { textContent: name }), el('b', { textContent: state }))));

  for (const f of ['ads', 'sites']) {
    $(f + 'Count').textContent = `(${data[f].length})`;
    $(f).replaceChildren(...(data[f].length ? data[f].map((host) => el('li', {}, el('span', { textContent: host }),
      el('button', { className: 'red', textContent: 'ဖျက်', onclick: (e) => run(e.target, async () => {
        if (await confirmBox('ဖျက်မလား', host, 'ဖျက်မယ်')) await change(f, 'removeAllFromArray', [host]);
      }) }))) : [el('li', { className: 'none', textContent: 'မရှိသေးပါ' })]));
  }
  ifChanged('banners', PLACES.map(([f]) => data[f]), () => $('banners').replaceChildren(...PLACES.map(bannerCard)));
  ifChanged('update', data.update, drawUpdate);
  drawToken();
}

function bannerCard([field, name]) {
  const b = data[field];
  const saved = hasAd(b);
  const photo = saved && (b.image || '').startsWith('data:image/');
  const strip = el('div', { className: 'strip' }, photo ? el('img', { src: b.image, alt: 'လက်ရှိ ကြော်ငြာပုံ' })
    : saved ? `Code သိမ်းထားပါတယ် (စာလုံး ${b.code.length})` : 'ကြော်ငြာ မရှိသေးပါ');

  let picked = photo ? b.image : '';
  const file = el('input', { type: 'file', accept: 'image/*' });
  const link = el('input', { type: 'text', value: (b && b.link) || '', placeholder: 'https://example.com' });
  const code = el('textarea', { rows: 8, spellcheck: false, value: (b && b.code) || '', placeholder: '<script>...</script>' });
  file.onchange = () => run(null, async () => {
    if (!file.files[0]) return;
    picked = await bannerImage(file.files[0]);
    strip.replaceChildren(el('img', { src: picked, alt: 'ရွေးထားတဲ့ပုံ' }));
  });
  const photoPart = el('div', { className: 'banner' }, el('label', {}, 'ပုံ (640×100 အကောင်းဆုံး)', file), el('label', {}, 'နှိပ်ရင် ဖွင့်မယ့် link', link));
  const codePart = el('div', { className: 'banner' }, el('label', {}, '320×50 ကြော်ငြာ code', code));
  const tabs = [el('button', { type: 'button', textContent: 'ပုံ + Link' }), el('button', { type: 'button', textContent: 'Code' })];
  let useCode;
  const pick = (c) => {
    useCode = c;
    photoPart.hidden = c; codePart.hidden = !c;
    tabs[0].className = c ? '' : 'on'; tabs[1].className = c ? 'on' : '';
  };
  tabs[0].onclick = () => pick(false); tabs[1].onclick = () => pick(true);
  pick(saved && !photo);

  const buttons = [el('button', { className: 'gold', textContent: 'သိမ်းပြီး ပြမယ်', onclick: (e) => run(e.target, async () => {
    if (useCode) {
      const c = code.value.trim();
      if (!c) throw new Error('Code အရင်ထည့်ပါ');
      if (c.length > 20000) throw new Error('Code ရှည်လွန်းပါတယ်');
      return save(field, { on: true, code: c, image: '', link: '' });
    }
    if (!picked) throw new Error('ပုံ အရင်ရွေးပါ');
    let url = link.value.trim();
    if (!url.includes('://')) url = 'https://' + url;
    if (!/^https?:\/\/[^\s/]+\.\S+$/i.test(url)) throw new Error('Link မမှန်ပါ');
    return save(field, { on: true, code: '', image: picked, link: url });
  }) })];
  if (saved) buttons.push(
    el('button', { className: 'plain', textContent: b.on ? 'ခဏပိတ်မယ်' : 'ပြန်ဖွင့်မယ်', onclick: (e) => run(e.target, () => save(field + '.on', !b.on)) }),
    el('button', { className: 'red', textContent: 'ဖြုတ်မယ်', onclick: (e) => run(e.target, async () => {
      if (await confirmBox('ကြော်ငြာ ဖြုတ်မလား', name, 'ဖြုတ်မယ်')) await save(field, undefined);
    }) }));
  return el('div', { className: 'card banner' }, el('h2', { textContent: name }),
    el('p', { className: 'state', textContent: !saved ? 'မရှိသေးပါ' : b.on ? 'ပြနေပါတယ်' : 'ပိတ်ထားပါတယ်' }),
    strip, el('div', { className: 'tabs' }, ...tabs), photoPart, codePart, el('div', { className: 'row' }, ...buttons));
}

/** Same limits as in the app: small enough for every phone to load at once. */
async function bannerImage(file) {
  if (file.type === 'image/gif') {
    if (file.size > 300 * 1024) throw new Error('GIF က 300 KB ထက် မကြီးရပါ');
    return dataUrl(file);
  }
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch (e) { throw new Error('ပုံကို ဖတ်မရပါ'); }
  const scale = Math.min(1, 960 / bitmap.width, 150 / bitmap.height);
  const canvas = el('canvas', { width: Math.max(1, Math.round(bitmap.width * scale)), height: Math.max(1, Math.round(bitmap.height * scale)) });
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return dataUrl(await new Promise((done) => canvas.toBlob(done, 'image/webp', 0.9)));
}

const dataUrl = (blob) => new Promise((done, fail) => {
  const r = new FileReader();
  r.onload = () => done(r.result);
  r.onerror = () => fail(new Error('ပုံကို ဖတ်မရပါ'));
  r.readAsDataURL(blob);
});

function drawUpdate() {
  const u = data.update;
  $('updateState').textContent = !u ? 'အသိပေးစာ မရှိသေးပါ' : u.on ? 'User တွေကို ပြနေပါတယ်' : 'ပိတ်ထားပါတယ်';
  $('upTitle').value = u ? u.title : 'App version အသစ် ထွက်ပါပြီ';
  $('upText').value = u ? u.text : '';
  $('upLink').value = u ? u.link : '';
  $('upVersion').value = u ? u.version : '';
  $('upToggle').hidden = $('upDelete').hidden = !u;
  if (u) $('upToggle').textContent = u.on ? 'ပိတ်မယ်' : 'ပြန်ဖွင့်မယ်';
  preview();
}

function preview() {
  $('pvTitle').textContent = $('upTitle').value;
  $('pvText').textContent = $('upText').value;
}

/* ---------- GitHub ---------- */
const token = () => sessionStorage.getItem('github') || localStorage.getItem('github') || '';

function drawToken() {
  $('tokenState').textContent = !token() ? 'Token မထည့်ရသေးပါ'
    : localStorage.getItem('github') ? 'ဒီကွန်ပျူတာမှာ မှတ်ထားပါတယ်' : 'ဒီ tab ပိတ်တဲ့အထိ မှတ်ထားပါတယ်';
}

async function github(path, options = {}) {
  if (!token()) { show('settings'); throw new Error('GitHub token အရင်ထည့်ပါ'); }
  const r = await fetch(`https://api.github.com/repos/${CONFIG.repo}/actions/workflows/build.yml/${path}`, {
    ...options,
    cache: 'no-store',
    headers: { Authorization: 'Bearer ' + token(), Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
  });
  if (r.status === 401) throw new Error('Token မမှန်ပါ (သို့) သက်တမ်းကုန်နေပါပြီ');
  if (r.status === 403 || r.status === 404) throw new Error('Token မှာ Actions ခွင့်ပြုချက် မရှိပါ');
  if (!r.ok) throw new Error('GitHub မအောင်မြင်ပါ (' + r.status + ')');
  return r;
}

const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/** Follows the newest run until GitHub says whether the message went out. */
async function follow(before) {
  for (let i = 0; i < 30; i++) {
    await wait(5000);
    const j = await (await github('runs?event=workflow_dispatch&per_page=5')).json();
    const mine = j.workflow_runs.filter((x) => x.run_number > before && x.display_title === 'Notification').pop();
    if (mine && mine.status === 'completed') return mine.conclusion === 'success';
  }
  return null;
}

/* ---------- events ---------- */
function show(page) {
  for (const s of document.querySelectorAll('.app > main > section')) s.hidden = s.id !== 'p-' + page;
  for (const b of document.querySelectorAll('nav > button')) b.classList.toggle('on', b.dataset.page === page);
}
for (const b of document.querySelectorAll('nav > button')) b.onclick = () => show(b.dataset.page);

async function open() {
  $('login').hidden = true;
  $('app').hidden = false;
  $('who').textContent = session.email;
  show('home');
  await load();
}

$('loginForm').onsubmit = async (e) => {
  e.preventDefault();
  $('loginError').textContent = '';
  e.submitter.disabled = true;
  try {
    await signIn($('email').value.trim(), $('password').value);
    $('password').value = '';
    await run(null, open);
  } catch (x) {
    $('loginError').textContent = x.message === 'Failed to fetch' ? 'အင်တာနက် စစ်ပါ' : x.message;
  }
  e.submitter.disabled = false;
};
$('logout').onclick = signOut;
$('reload').onclick = (e) => run(e.target, async () => { await load(); toast('ဖတ်ပြီးပါပြီ'); });

$('pushForm').onsubmit = (e) => {
  e.preventDefault();
  run(e.submitter, async () => {
    const title = $('pushTitle').value.trim();
    const body = $('pushBody').value.trim();
    if (!title) throw new Error('ခေါင်းစဉ် ထည့်ပါ');
    const last = (await (await github('runs?per_page=1')).json()).workflow_runs[0];
    if (!await confirmBox('App သုံးသူ အားလုံးဆီ ပို့မလား', title + '\n' + body, 'ပို့မယ်')) return;
    await github('dispatches', { method: 'POST', body: JSON.stringify({ ref: CONFIG.branch, inputs: { title, body } }) });
    $('pushTitle').value = $('pushBody').value = '';
    $('pushState').textContent = 'ပို့နေပါတယ်၊ ၁ မိနစ်လောက် စောင့်ပါ...';
    const ok = await follow(last ? last.run_number : 0);
    $('pushState').textContent = ok ? 'ပို့ပြီးပါပြီ' : ok === false ? 'မအောင်မြင်ပါ။ GitHub Actions မှာ error ကို ကြည့်ပါ'
      : 'ကြာနေပါတယ်။ ထပ်မပို့ခင် GitHub Actions မှာ စစ်ပါ';
  });
};

$('domainForm').onsubmit = (e) => {
  e.preventDefault();
  run(e.submitter, async () => {
    const hosts = [];
    for (const part of $('domainText').value.split(/[\s,]+/).filter(Boolean)) {
      let host = '';
      try { host = new URL(part.includes('://') ? part : 'https://' + part).hostname.replace(/^www\./, ''); } catch (x) { /* shown below */ }
      if (!/^([a-z0-9-]+\.)+[a-z][a-z0-9-]+$/.test(host)) throw new Error('Domain မမှန်ပါ: ' + part);
      hosts.push(host);
    }
    if (!hosts.length) throw new Error('Domain အရင်ထည့်ပါ');
    await change(e.submitter.value, 'appendMissingElements', hosts);
    $('domainText').value = '';
  });
};

$('upTitle').oninput = $('upText').oninput = preview;
$('updateForm').onsubmit = (e) => {
  e.preventDefault();
  run(e.submitter, async () => {
    const link = $('upLink').value.trim();
    if (!/^https:\/\/[^\s/]+\.\S+$/i.test(link)) throw new Error('Link က https:// နဲ့ စရပါမယ်');
    const version = Number($('upVersion').value);
    if (!Number.isSafeInteger(version) || version < 0) throw new Error('Version နံပါတ် မမှန်ပါ');
    if (version === 0 && !await confirmBox('Version 0 ထားမလား', 'အပ်ဒိတ်လုပ်ပြီးသူကိုပါ app ဝင်တိုင်း ပြနေပါမယ်။', '0 ထားမယ်')) return;
    await save('update', { on: true, title: $('upTitle').value.trim(), text: $('upText').value.trim(), link, version });
  });
};
$('upToggle').onclick = (e) => run(e.target, () => save('update.on', !data.update.on));
$('upDelete').onclick = (e) => run(e.target, async () => {
  if (await confirmBox('အသိပေးစာကို ဖျက်မလား', data.update.title, 'ဖျက်မယ်')) await save('update', undefined);
});
$('findVersion').onclick = (e) => run(e.target, async () => {
  const j = await (await github('runs?status=success&per_page=50')).json();
  const build = j.workflow_runs.find((x) => x.display_title === 'Build APK');
  if (!build) throw new Error('အောင်မြင်တဲ့ Build APK မတွေ့ပါ');
  $('upVersion').value = build.run_number;
  toast('နောက်ဆုံး APK က ' + build.run_number + ' ပါ');
});

$('tokenForm').onsubmit = (e) => {
  e.preventDefault();
  const t = $('token').value.replace(/[^A-Za-z0-9_]/g, '');
  $('token').value = '';
  sessionStorage.removeItem('github');
  localStorage.removeItem('github');
  ($('remember').checked ? localStorage : sessionStorage).setItem('github', t);
  draw();
  run(e.submitter, async () => { await github('runs?per_page=1'); toast('Token အလုပ်လုပ်ပါတယ်'); });
};
$('tokenClear').onclick = () => {
  sessionStorage.removeItem('github');
  localStorage.removeItem('github');
  draw();
  toast('Token ဖျက်ပြီးပါပြီ');
};

// Signs out after half an hour without a touch.
let idle;
function active() {
  clearTimeout(idle);
  idle = setTimeout(() => { if (session) { signOut(); toast('အချိန်ကြာလို့ ထွက်လိုက်ပါပြီ'); } }, IDLE_MS);
}
for (const type of ['pointerdown', 'keydown']) addEventListener(type, active);
active();

try { session = JSON.parse(sessionStorage.getItem('admin')); } catch (e) { session = null; }
if (session) run(null, open);
