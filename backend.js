// Data layer. Uses Firebase when config.js has your settings, otherwise a local demo.
const FB = 'https://www.gstatic.com/firebasejs/10.14.1/';
const DOMAIN = 'servers.srlma.app';          // only used to build hidden login emails
export const normId = s => String(s || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
const rnd = () => Math.random().toString(36).slice(2, 8);

export async function createBackend(cfg) {
  return cfg && cfg.apiKey ? firebaseBackend(cfg) : demoBackend();
}

/* ---------------- Firebase ---------------- */
async function firebaseBackend(cfg) {
  const [{ initializeApp, deleteApp }, A, F] = await Promise.all([
    import(FB + 'firebase-app.js'), import(FB + 'firebase-auth.js'), import(FB + 'firebase-firestore.js')]);
  const app = initializeApp(cfg), auth = A.getAuth(app), db = F.getFirestore(app);
  const { doc, collection, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc, onSnapshot, writeBatch, query, orderBy, serverTimestamp } = F;
  const listeners = new Set();
  const ctx = {};
  const currentUser = async () => {
    const u = auth.currentUser;
    if (!u) return [null];
    try {
      const s = await getDoc(doc(db, 'members', u.uid));
      if (!s.exists() || s.data().active === false) { await A.signOut(auth); return [null, 'noaccess']; }
      return [{ uid: u.uid, ...s.data() }];
    } catch (e) { return [null, 'error']; }
  };
  const push = async () => { const [u, why] = await currentUser(); listeners.forEach(f => f(u, why)); };
  A.onAuthStateChanged(auth, push);
  const fail = (e, map) => { throw { code: (map && map[e.code]) || 'error', raw: e }; };

  async function makeAccount(id, password) {
    const email = `${id.toLowerCase()}-${rnd()}@${DOMAIN}`;
    const sec = initializeApp(cfg, 'creator-' + rnd());           // second app so the admin stays signed in
    try {
      const cred = await A.createUserWithEmailAndPassword(A.getAuth(sec), email, password);
      await A.signOut(A.getAuth(sec));
      return { uid: cred.user.uid, email };
    } catch (e) { fail(e, { 'auth/weak-password': 'weak' }); }
    finally { await deleteApp(sec).catch(() => {}); }
  }
  const slotsRef = d => collection(db, 'masses', d, 'slots');

  return {
    mode: 'firebase',
    onAuth(cb) { listeners.add(cb); push(); },
    async signIn(id, pw) {
      let email;
      try { const m = await getDoc(doc(db, 'loginIds', normId(id))); if (m.exists()) email = m.data().email; }
      catch (e) { fail(e); }
      if (!email) throw { code: 'bad' };
      try { await A.signInWithEmailAndPassword(auth, email, pw); }
      catch (e) { fail(e, { 'auth/too-many-requests': 'busy', 'auth/invalid-credential': 'bad', 'auth/wrong-password': 'bad', 'auth/user-not-found': 'bad' }); }
    },
    signOut: () => A.signOut(auth),
    async changePassword(pw) {
      try { await A.updatePassword(auth.currentUser, pw); }
      catch (e) { fail(e, { 'auth/weak-password': 'weak', 'auth/requires-recent-login': 'recent' }); }
      await updateDoc(doc(db, 'members', auth.currentUser.uid), { mustChange: false });
      await push();
    },
    watchSlots(date, cb) {
      return onSnapshot(slotsRef(date), s => { const m = {}; s.forEach(d => m[d.id] = d.data()); cb(m, s.metadata.fromCache); }, () => cb(null, false, true));
    },
    async claimSlot(date, slot, m) {                                // used for self-claims and admin assignments
      const b = writeBatch(db);
      b.set(doc(db, 'masses', date, 'slots', slot), { uid: m.uid, name: m.name, at: serverTimestamp() });
      b.set(doc(db, 'masses', date, 'people', m.uid), { slot, name: m.name });
      try { await b.commit(); } catch (e) { fail(e, { 'permission-denied': 'taken' }); }
    },
    async removeSlot(date, slot, uid) {
      const b = writeBatch(db);
      b.delete(doc(db, 'masses', date, 'slots', slot));
      if (uid) b.delete(doc(db, 'masses', date, 'people', uid));
      await b.commit();
    },
    async clearRoster(date) {
      const s = await getDocs(slotsRef(date)); const b = writeBatch(db);
      s.forEach(d => { b.delete(d.ref); if (d.data().uid) b.delete(doc(db, 'masses', date, 'people', d.data().uid)); });
      await b.commit();
    },
    watchSettings(cb) { return onSnapshot(doc(db, 'settings', 'rolling'), s => cb(!s.exists() || s.data().enabled !== false), () => cb(true)); },
    setRolling: enabled => setDoc(doc(db, 'settings', 'rolling'), { enabled }),
    watchNews(cb) {
      return onSnapshot(query(collection(db, 'announcements'), orderBy('ts', 'desc')),
        s => cb(s.docs.map(d => ({ ...d.data(), id: d.id }))), () => cb(null, true));
    },
    addNews: a => addDoc(collection(db, 'announcements'), a),
    saveNews: (id, a) => updateDoc(doc(db, 'announcements', id), a),
    deleteNews: id => deleteDoc(doc(db, 'announcements', id)),
    watchMembers(cb) { return onSnapshot(collection(db, 'members'), s => cb(s.docs.map(d => ({ ...d.data(), uid: d.id }))), () => cb(null, true)); },
    async addMember({ id, name, role, password }) {
      id = normId(id);
      if ((await getDoc(doc(db, 'loginIds', id))).exists()) throw { code: 'exists' };
      const { uid, email } = await makeAccount(id, password);
      const b = writeBatch(db);
      b.set(doc(db, 'members', uid), { id, name, role, active: true, mustChange: true, email });
      b.set(doc(db, 'loginIds', id), { email, uid });
      await b.commit();
    },
    async resetPassword(m, password) {                             // new login for the same ID, member sets a new password
      const { uid, email } = await makeAccount(m.id, password);
      const b = writeBatch(db);
      b.delete(doc(db, 'members', m.uid));
      b.set(doc(db, 'members', uid), { id: m.id, name: m.name, role: m.role, active: m.active !== false, mustChange: true, email });
      b.set(doc(db, 'loginIds', m.id), { email, uid });
      await b.commit();
    },
    setMember: (uid, f) => updateDoc(doc(db, 'members', uid), f),
    async removeMember(m) { const b = writeBatch(db); b.delete(doc(db, 'members', m.uid)); b.delete(doc(db, 'loginIds', m.id)); await b.commit(); },
  };
}

/* ---------------- Demo (this browser only, NOT secure) ---------------- */
function demoBackend() {
  const K = 'demo:';
  const get = (k, d) => { try { const v = JSON.parse(localStorage.getItem(K + k)); return v == null ? d : v; } catch (e) { return d; } };
  const put = (k, v) => { try { localStorage.setItem(K + k, JSON.stringify(v)); } catch (e) {} };
  let members = get('members', null);
  if (!members) {
    members = {
      a1: { uid: 'a1', id: 'ADMIN', name: 'Demo Admin', role: 'admin', active: true, mustChange: false, pw: 'admin123' },
      m1: { uid: 'm1', id: '0001', name: 'Demo Server', role: 'member', active: true, mustChange: false, pw: 'member123' } };
    put('members', members);
  }
  const subs = new Set(), auths = new Set();
  const emit = () => subs.forEach(f => f());
  const sess = () => { const m = members[get('session', '')]; return m && m.active ? { ...m } : null; };
  const pushAuth = () => { const u = sess(); if (u) delete u.pw; auths.forEach(f => f(u)); };
  const watch = fn => { subs.add(fn); fn(); return () => subs.delete(fn); };
  const slotsOf = d => get('slots:' + d, {});
  const sync = () => { members = get('members', members); };
  addEventListener('storage', () => { sync(); emit(); pushAuth(); });
  const save = () => { put('members', members); emit(); };
  const need = () => { const u = sess(); if (!u) throw { code: 'error' }; return u; };
  const adminOnly = () => { if (need().role !== 'admin') throw { code: 'error' }; };
  return {
    mode: 'demo',
    onAuth(cb) { auths.add(cb); setTimeout(pushAuth, 0); },
    async signIn(id, pw) {
      sync(); const m = Object.values(members).find(x => x.id === normId(id));
      if (!m || m.pw !== pw || !m.active) throw { code: 'bad' };
      put('session', m.uid); pushAuth();
    },
    async signOut() { put('session', ''); pushAuth(); },
    async changePassword(pw) {
      if (pw.length < 6) throw { code: 'weak' };
      const u = need(); members[u.uid].pw = pw; members[u.uid].mustChange = false; save(); pushAuth();
    },
    watchSlots(d, cb) { return watch(() => cb(slotsOf(d), false)); },
    async claimSlot(d, slot, m) {
      const s = slotsOf(d); const u = need();
      if (s[slot]) throw { code: 'taken' };
      if (u.role !== 'admin' && !get('rolling', true)) throw { code: 'closed' };
      if (u.role !== 'admin' && (u.uid !== m.uid || Object.values(s).some(x => x.uid === m.uid))) throw { code: 'taken' };
      s[slot] = { uid: m.uid, name: m.name }; put('slots:' + d, s); emit();
    },
    watchSettings(cb) { return watch(() => cb(get('rolling', true))); },
    async setRolling(v) { adminOnly(); put('rolling', v); emit(); },
    async removeSlot(d, slot) { adminOnly(); const s = slotsOf(d); delete s[slot]; put('slots:' + d, s); emit(); },
    async clearRoster(d) { adminOnly(); put('slots:' + d, {}); emit(); },
    watchNews(cb) { return watch(() => cb(get('news', []).slice().sort((a, b) => b.ts - a.ts))); },
    async addNews(a) { adminOnly(); const n = get('news', []); n.push({ ...a, id: rnd() }); put('news', n); emit(); },
    async saveNews(id, a) { adminOnly(); put('news', get('news', []).map(n => n.id === id ? { ...n, ...a } : n)); emit(); },
    async deleteNews(id) { adminOnly(); put('news', get('news', []).filter(n => n.id !== id)); emit(); },
    watchMembers(cb) { return watch(() => { sync(); cb(Object.values(members).map(({ pw, ...m }) => m)); }); },
    async addMember({ id, name, role, password }) {
      adminOnly(); sync(); id = normId(id);
      if (Object.values(members).some(m => m.id === id)) throw { code: 'exists' };
      if (password.length < 6) throw { code: 'weak' };
      const uid = 'u' + rnd(); members[uid] = { uid, id, name, role, active: true, mustChange: true, pw: password }; save();
    },
    async resetPassword(m, password) { adminOnly(); if (password.length < 6) throw { code: 'weak' }; members[m.uid].pw = password; members[m.uid].mustChange = true; save(); },
    async setMember(uid, f) { adminOnly(); Object.assign(members[uid], f); save(); pushAuth(); },
    async removeMember(m) { adminOnly(); delete members[m.uid]; save(); },
  };
}
