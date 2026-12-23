import { firebaseConfig } from './config.js';
import { createBackend, normId } from './backend.js';

const ROLES = {
  cross:  { n: 'Cross Bearer',  s: 'Cross',  q: 1, c: '#a9222f', t: '#fff' },
  candle: { n: 'Candle Bearer', s: 'Candle', q: 4, c: '#ff1e8c', t: '#fff' },
  bell:   { n: 'Bell',          s: 'Bell',   q: 1, c: '#ffffff', t: '#a9222f' },
  main:   { n: 'Main Server',   s: 'Server', q: 4, c: '#f5bd18', t: '#4a1219' } };
const SLOTS = ['main-1','candle-1','main-2','candle-2','bell-1','main-3','candle-3','main-4','candle-4','cross-1'];
const ICONS = { cross: 'M10 2h4v6h6v4h-6v10h-4V12H4V8h6z', candle: 'M12 1c3 3 3 6 0 7-3-1-3-4 0-7zM8 10h8v12H8z',
  bell: 'M12 2a2 2 0 012 2c3 1 4 4 4 7v4l2 3H4l2-3v-4c0-3 1-6 4-7a2 2 0 012-2zM10 20h4a2 2 0 01-4 0z', main: 'M5 3h14c0 6-3 9-6 10v6h4v2H7v-2h4v-6C8 12 5 9 5 3z' };
const roleOf = id => ROLES[id.split('-')[0]];
const label = id => { const r = roleOf(id), n = id.split('-')[1]; return r.q > 1 ? r.n + ' ' + n : r.n; };
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const button = (text, cls, fn) => { const b = el('button', cls, text); b.type = 'button'; b.onclick = fn; return b; };

let be = null, user = null, authReady = false, slots = {}, slotsReady = false, members = [], news = [], newsReady = false;
let rolling = true, key = '', busy = false, mine = null, editingId = null, offSlots = null, offMembers = null, memberErr = false;
const isAdmin = () => !!user && user.role === 'admin';
const mySlot = () => user && Object.keys(slots).find(id => slots[id].uid === user.uid || (slots[id].name || '').toLowerCase() === user.name.toLowerCase());

// Next Sunday in Philippine time (stays on today if today is Sunday).
function sunday() { const d = new Date(Date.now() + 8 * 36e5); d.setUTCDate(d.getUTCDate() + (7 - d.getUTCDay()) % 7); return d; }
const dayKey = () => sunday().toISOString().slice(0, 10);
// Fair pick: every number 0..n-1 is equally likely.
function pick(n) { const lim = Math.floor(2 ** 32 / n) * n; let u; do { u = crypto.getRandomValues(new Uint32Array(1))[0]; } while (u >= lim); return u % n; }
const tempPassword = () => { const c = 'abcdefghjkmnpqrstuvwxyz23456789'; return Array.from({ length: 8 }, () => c[pick(c.length)]).join(''); };

/* ---------- gate ---------- */
function showGate(signin) {
  $('gate').hidden = false; $('gate-choice').hidden = !!signin; $('signin').hidden = !signin; $('s-msg').textContent = '';
  if (signin) $('s-id').focus();
}
function updateGate() {
  if (!authReady) return;
  let visitor = false; try { visitor = sessionStorage.getItem('visitor') === '1'; } catch (e) {}
  $('gate').hidden = !!user || visitor;
  if (!$('gate').hidden && !$('signin').hidden === false) showGate(false);
}
$('to-signin').onclick = () => showGate(true);
$('s-back').onclick = () => showGate(false);
$('as-visitor').onclick = () => { try { sessionStorage.setItem('visitor', '1'); } catch (e) {} $('gate').hidden = true; };
$('signin').addEventListener('submit', async e => {
  e.preventDefault(); const m = $('s-msg'); m.textContent = ''; $('s-go').disabled = true;
  try { await be.signIn($('s-id').value, $('s-pw').value); $('s-pw').value = ''; }
  catch (err) { m.textContent = err.code === 'bad' ? 'ID number or password is incorrect.' : err.code === 'busy' ? 'Too many tries. Please wait a few minutes.' : 'Could not sign in. Check your internet connection.'; }
  $('s-go').disabled = false;
});
$('who-btn').onclick = () => { if (user) openAccount(); else { try { sessionStorage.removeItem('visitor'); } catch (e) {} showGate(false); } };

/* ---------- account ---------- */
function openAccount() {
  const forced = !!user.mustChange;
  $('acct-title').textContent = forced ? 'Welcome! Set your password' : 'My account';
  $('acct-info').textContent = forced ? 'Please choose your own password before you continue.' : `${user.name} · ID ${user.id} · ${isAdmin() ? 'Admin' : 'Member'}`;
  $('pw-title').textContent = forced ? 'Your new password' : 'Change password';
  $('signout').hidden = false; $('acct-close').hidden = forced; $('pw-msg').textContent = ''; $('pwform').reset(); $('acct').hidden = false; $('pw1').focus();
}
$('acct-close').onclick = () => { $('acct').hidden = true; };
$('signout').onclick = async () => { $('acct').hidden = true; await be.signOut(); };
$('pwform').addEventListener('submit', async e => {
  e.preventDefault(); const m = $('pw-msg');
  if ($('pw1').value !== $('pw2').value) { m.textContent = 'The two passwords do not match.'; return; }
  try { await be.changePassword($('pw1').value); $('acct').hidden = true; $('pwform').reset(); }
  catch (err) { m.textContent = err.code === 'weak' ? 'Use at least 6 characters.' : err.code === 'recent' ? 'For safety, sign out, sign in again, then change your password.' : 'Could not save the password. Please try again.'; }
});

/* ---------- wheel ---------- */
function drawWheel(mineId) {
  const p = (a, r) => [Math.sin(a) * r, -Math.cos(a) * r].map(v => v.toFixed(2)).join(' ');
  let h = '<g id="spinner">';
  SLOTS.forEach((id, i) => {
    const r = roleOf(id), a = i * Math.PI / 5, b = a + Math.PI / 5, off = !!slots[id] && id !== mineId;
    h += `<path d="M0 0L${p(a, 96)}A96 96 0 0 1 ${p(b, 96)}Z" fill="${off ? '#e6ddd0' : r.c}" stroke="#a9222f" stroke-width="1"/>`;
    h += `<text transform="rotate(${i * 36 + 18 - 90})" x="90" y="3.5" text-anchor="end" font-size="11" font-weight="800" font-family="Figtree,sans-serif" fill="${off ? '#8d8276' : r.t}">${off ? 'Taken' : r.s}</text>`;
  });
  $('wheel').innerHTML = h + '</g><circle r="100" fill="none" stroke="#a9222f" stroke-width="3"/><circle r="17" fill="#fff" stroke="#a9222f" stroke-width="3"/><path d="M-2 -10h4v6h6v4h-6v11h-4v-11h-6v-4h6z" fill="#a9222f"/>';
}
async function spin() {
  if (busy || !user || !slotsReady || mySlot() || !rolling) return;
  const open = SLOTS.filter(id => !slots[id]); if (!open.length) return;
  busy = true; mine = null; drawWheel(null); renderHero();
  $('who').textContent = 'Spinning for ' + user.name; $('result').textContent = ''; $('close').hidden = true; $('modal').hidden = false;
  let got = null;
  try {
    while (open.length && !got) {                           // every open slice is equally likely
      const id = open.splice(pick(open.length), 1)[0];
      try { await be.claimSlot(key, id, user); got = id; } catch (e) { if (e.code !== 'taken') throw e; }
    }
  } catch (err) { $('modal').hidden = true; busy = false; renderAll(); $('status').textContent = 'Your role could not be saved. Please try again.'; return; }
  if (!got) { $('modal').hidden = true; busy = false; renderAll(); $('status').textContent = 'No open role could be claimed. Please try again.'; return; }
  mine = got; drawWheel(got);
  const end = 360 * 6 - (SLOTS.indexOf(got) * 36 + 18), still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const anim = $('spinner').animate([{ transform: 'rotate(0deg)' }, { transform: `rotate(${end}deg)` }], { duration: still ? 1 : 4800, easing: 'cubic-bezier(.12,.7,.12,1)', fill: 'forwards' });
  await anim.finished.catch(() => {});
  $('who').textContent = user.name + ', you are'; $('result').textContent = label(got); $('close').hidden = false; $('close').focus(); busy = false; renderAll();
}
$('close').onclick = () => { $('modal').hidden = true; };

/* ---------- rendering ---------- */
function renderHeader() {
  $('who-btn').textContent = user ? (user.name.split(' ')[0] + (isAdmin() ? ' · Admin' : '')) : 'Sign in';
  $('nav-manage').hidden = !isAdmin();
  const b = $('banner');
  b.hidden = !(be && be.mode === 'demo');
  b.textContent = 'Demo mode: this runs only in this browser and is not secure. Demo logins: ADMIN / admin123 (admin) and 0001 / member123 (member). Add your Firebase settings in config.js to go live.';
}
function renderHero() {
  const b = $('memberbox'); b.textContent = '';
  if (!authReady) { b.append(el('p', 'msg', 'Loading…')); return; }
  if (!user) {
    b.append(el('strong', null, 'Welcome, visitor'), el('p', 'msg', 'You can read announcements and see who is serving this Sunday. Ministry members: sign in to get your role.'));
    b.append(button('Member sign in', 'btn', () => showGate(true))); return;
  }
  b.append(el('strong', null, 'Hello, ' + user.name));
  const m = mySlot();
  if (m) { const p = el('p', 'msg', 'This Sunday you are serving as '); p.append(el('b', null, label(m) + '.')); b.append(p); return; }
  if (!rolling) { b.append(el('p', 'msg', 'Rolling is turned off right now. An admin will assign your role.')); return; }
  const full = SLOTS.every(id => slots[id]);
  b.append(el('p', 'msg', !slotsReady ? 'Loading the roster…' : full ? 'All roles for this Sunday are filled.' : 'Press the button to spin for your role. Every open role is equally likely.'));
  const s = button('Spin for my role', 'btn', spin); s.disabled = !slotsReady || full || busy; b.append(s);
}
function renderRoster() {
  if (busy) return;
  const box = $('roster'); box.textContent = ''; let n = 0;
  for (const [k, r] of Object.entries(ROLES)) {
    const card = el('div', 'role'); card.style.setProperty('--c', k === 'bell' ? '#4a1219' : r.c);
    const h = el('h3'); h.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + ICONS[k] + '"/></svg>'; h.append(r.n);
    const cnt = el('span'); h.append(cnt);
    const ul = el('ul'); let f = 0;
    for (let i = 1; i <= r.q; i++) {
      const id = k + '-' + i, v = slots[id], li = el('li');
      if (v) {
        f++; n++; li.append(el('span', null, v.name)); if (user && v.uid === user.uid) li.className = 'mine';
        if (isAdmin()) li.append(button('Remove', 'x', async () => { try { await be.removeSlot(key, id, v.uid); } catch (e) { $('status').textContent = 'Could not remove. Please try again.'; } }));
      } else { li.className = 'open'; li.textContent = 'Open'; }
      ul.append(li);
    }
    cnt.textContent = f + ' of ' + r.q; card.append(h, ul); box.append(card);
  }
  $('count').textContent = n + ' of 10 assigned';
  $('adminnote').hidden = !isAdmin() || !n;
}
function renderRoll() {
  $('rollctl').hidden = !isAdmin();
  $('roll-text').textContent = rolling ? 'Rolling is ON. Members can spin for their own role.' : 'Rolling is OFF. Members cannot spin. Only admins can put someone on a role.';
  $('roll-btn').textContent = rolling ? 'Turn off rolling' : 'Turn on rolling';
}
$('roll-btn').onclick = async () => { try { await be.setRolling(!rolling); } catch (e) { $('roll-text').textContent = 'Could not change this setting. Please try again.'; } };
function renderAssign() {
  $('assign').hidden = !isAdmin();
  if (!isAdmin()) return;
  const sm = $('a-member'), ss = $('a-slot'), pm = sm.value, ps = ss.value;
  sm.textContent = ''; ss.textContent = '';
  const assigned = new Set(Object.values(slots).map(s => s.uid));
  members.filter(m => m.active !== false && !assigned.has(m.uid)).sort((a, b) => a.name.localeCompare(b.name)).forEach(m => { const o = el('option', null, m.name + ' (' + m.id + ')'); o.value = m.uid; sm.append(o); });
  SLOTS.filter(id => !slots[id]).forEach(id => { const o = el('option', null, label(id)); o.value = id; ss.append(o); });
  sm.value = pm; ss.value = ps;
  if (!sm.options.length) sm.append(el('option', null, 'Everyone has a role'));
  if (!ss.options.length) ss.append(el('option', null, 'No open roles'));
}
$('assign').addEventListener('submit', async e => {
  e.preventDefault(); const m = members.find(x => x.uid === $('a-member').value), id = $('a-slot').value;
  if (!m || !slots[id] === false || !SLOTS.includes(id)) { $('a-msg').textContent = 'Choose a member and an open role.'; return; }
  try { await be.claimSlot(key, id, m); $('a-msg').textContent = m.name + ' is now ' + label(id) + '.'; }
  catch (err) { $('a-msg').textContent = err.code === 'taken' ? 'That role was just taken. Pick another.' : 'Could not assign. Please try again.'; }
});
$('clear').onclick = (() => { let sure = false; return async () => {
  if (!sure) { sure = true; $('clear').textContent = 'Press again to clear everyone'; setTimeout(() => { sure = false; $('clear').textContent = 'Clear all for this Sunday'; }, 4000); return; }
  sure = false; $('clear').textContent = 'Clear all for this Sunday';
  try { await be.clearRoster(key); } catch (e) { $('status').textContent = 'Could not clear the roster.'; } }; })();

function renderNews() {
  const box = $('news'); box.textContent = ''; $('post').hidden = !isAdmin();
  if (!newsReady) { box.append(el('p', 'empty', 'Loading announcements…')); return; }
  if (!news.length) { box.append(el('p', 'empty', 'No announcements yet. Check back soon.')); return; }
  for (const a of news) {
    const card = el('article', 'news'), d = new Date(a.ts), t = el('time');
    t.append(el('small', null, d.toLocaleDateString('en-PH', { month: 'short', timeZone: 'Asia/Manila' })), d.toLocaleDateString('en-PH', { day: 'numeric', timeZone: 'Asia/Manila' }));
    const c = el('div'); c.append(el('h3', null, a.title), el('p', null, a.body)); card.append(t, c);
    if (isAdmin()) {
      const act = el('div', 'acts');
      act.append(button('Edit', 'x', () => { editingId = a.id; $('ptitle').value = a.title; $('pbody').value = a.body; $('pgo').textContent = 'Save changes'; $('pcancel').hidden = false; $('post').scrollIntoView({ behavior: 'smooth' }); }));
      let sure = false; const del = button('Delete', 'x', async () => {
        if (!sure) { sure = true; del.textContent = 'Press again'; return; }
        try { await be.deleteNews(a.id); } catch (e) { $('pmsg').textContent = 'Could not delete. Please try again.'; } });
      act.append(del); card.append(act);
    }
    box.append(card);
  }
}
function resetPost() { editingId = null; $('post').reset(); $('pgo').textContent = 'Post announcement'; $('pcancel').hidden = true; }
$('pcancel').onclick = resetPost;
$('post').addEventListener('submit', async e => {
  e.preventDefault(); const title = $('ptitle').value.trim(), body = $('pbody').value.trim();
  if (!title) { $('pmsg').textContent = 'Add a title first.'; return; }
  try { if (editingId) await be.saveNews(editingId, { title, body }); else await be.addNews({ title, body, ts: Date.now() }); resetPost(); $('pmsg').textContent = 'Saved.'; }
  catch (err) { $('pmsg').textContent = 'Not saved. Please try again.'; }
});

function renderManage() {
  const box = $('mlist'); box.textContent = '';
  if (!isAdmin()) return;
  if (!members.length) { box.append(el('p', 'empty', memberErr ? 'Members could not be loaded.' : 'No members yet.')); $('mcount').textContent = ''; return; }
  $('mcount').textContent = members.length + ' accounts';
  const note = t => { $('m-msg').textContent = t; };
  for (const m of [...members].sort((a, b) => a.name.localeCompare(b.name))) {
    const row = el('div', 'mrow' + (m.active === false ? ' off' : '')), info = el('div', 'minfo');
    info.append(el('b', null, m.name), el('span', null, 'ID ' + m.id));
    if (m.role === 'admin') info.append(el('span', 'badge', 'Admin'));
    if (m.active === false) info.append(el('span', 'badge gray', 'Inactive'));
    if (m.mustChange) info.append(el('span', 'badge gray', 'Has not set password'));
    const act = el('div', 'acts'), self = user && m.uid === user.uid;
    if (!self) {
      act.append(button(m.role === 'admin' ? 'Make member' : 'Make admin', 'x', () => be.setMember(m.uid, { role: m.role === 'admin' ? 'member' : 'admin' }).catch(() => note('Could not change the account type.'))));
      act.append(button(m.active === false ? 'Activate' : 'Deactivate', 'x', () => be.setMember(m.uid, { active: m.active === false }).catch(() => note('Could not update the account.'))));
      act.append(button('Reset password', 'x', async () => { const pw = tempPassword(); try { await be.resetPassword(m, pw); note(`New temporary password for ${m.name} (ID ${m.id}): ${pw}. Give it to them privately.`); } catch (e) { note('Could not reset the password.'); } }));
      let sure = false; const rm = button('Remove', 'x', async () => { if (!sure) { sure = true; rm.textContent = 'Press again'; return; } try { await be.removeMember(m); } catch (e) { note('Could not remove the member.'); } });
      act.append(rm);
    } else info.append(el('span', 'badge gray', 'You'));
    row.append(info, act); box.append(row);
  }
}
$('addm').addEventListener('submit', async e => {
  e.preventDefault(); const msg = $('m-msg'), id = normId($('m-id').value), name = $('m-name').value.trim().replace(/\s+/g, ' '), pw = $('m-pw').value;
  if (!id || !name) { msg.textContent = 'Enter an ID number and a name.'; return; }
  if (pw.length < 6) { msg.textContent = 'The temporary password needs at least 6 characters.'; return; }
  try { await be.addMember({ id, name, role: $('m-role').value, password: pw }); msg.textContent = `Account created. Give ${name} ID ${id} and temporary password ${pw}. They will choose their own password at first sign-in.`; $('addm').reset(); $('m-pw').value = tempPassword(); }
  catch (err) { msg.textContent = err.code === 'exists' ? 'That ID number is already used.' : err.code === 'weak' ? 'Use at least 6 characters for the password.' : 'Could not create the account. Please try again.'; }
});

function renderAll() { renderHeader(); renderHero(); renderRoster(); renderRoll(); renderAssign(); renderNews(); renderManage(); route(); }

/* ---------- data wiring ---------- */
function watchWeek() {
  key = dayKey(); slots = {}; slotsReady = false; if (offSlots) offSlots();
  $('date').textContent = sunday().toLocaleDateString('en-PH', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const slow = setTimeout(() => { if (!slotsReady) $('status').textContent = 'Still trying to reach the roster…'; }, 10000);
  offSlots = be.watchSlots(key, (m, cached, err) => {
    if (err) { clearTimeout(slow); $('status').textContent = 'The roster could not be loaded. Please reload the page.'; renderAll(); return; }
    slots = m; if (!cached) { slotsReady = true; clearTimeout(slow); $('status').textContent = ''; } renderAll();
  });
}
function watchMembers() {
  if (offMembers) { offMembers(); offMembers = null; } members = []; memberErr = false;
  if (isAdmin()) offMembers = be.watchMembers((list, err) => { memberErr = !!err; members = list || []; renderAssign(); renderManage(); });
}
function route() {
  let h = location.hash.slice(1); if (h === 'manage' && !isAdmin()) h = 'home'; if (h !== 'about' && h !== 'manage') h = 'home';
  $('page-home').hidden = h !== 'home'; $('page-about').hidden = h !== 'about'; $('page-manage').hidden = h !== 'manage';
  for (const n of ['home', 'about', 'manage']) $('nav-' + n).toggleAttribute('aria-current', n === h), n === h ? $('nav-' + n).setAttribute('aria-current', 'page') : $('nav-' + n).removeAttribute('aria-current');
}
addEventListener('hashchange', () => { route(); scrollTo(0, 0); });

(async () => {
  renderAll();
  try { be = await createBackend(firebaseConfig); }
  catch (e) { $('memberbox').textContent = 'The site could not connect. Please check your internet connection and reload.'; return; }
  be.onAuth((u, why) => {
    const was = user && user.uid; user = u; authReady = true;
    if (!u && why === 'noaccess') $('s-msg').textContent = 'This account is not active. Please ask an admin.';
    watchMembers(); renderAll(); updateGate();
    if (u && u.uid !== was) { $('gate').hidden = true; $('signin').hidden = true; $('gate-choice').hidden = false; }
    if (u && u.mustChange) openAccount();
  });
  be.watchNews(list => { if (list) { news = list; newsReady = true; } else $('news').textContent = 'Announcements could not be loaded. Please reload the page.'; if (list) renderNews(); });
  be.watchSettings(v => { rolling = v; renderAll(); });
  watchWeek();
  setInterval(() => { if (!busy && dayKey() !== key) watchWeek(); }, 60000);
})();
$('m-pw').value = tempPassword();
