/* 한알한알 서버 저장 (Supabase REST, 라이브러리 없이 fetch 만 사용).
   - 이름 + 비밀번호로 로그인해요. 이름은 내부에서 이메일 모양 아이디로 바꿔서 Supabase 계정을 만들어요.
   - 로그인하면 서버 기록과 이 기기 기록을 합치고(지워지는 것 없이), 이후 바뀔 때마다 서버에 올려요.
   - 이 기기 localStorage 에도 사본을 두어서, 잠깐 인터넷이 끊겨도 계속 쓸 수 있어요. */
(function(){
  const C = window.HANAL_CLOUD || {};
  const ON = !!(C.url && C.anonKey);
  const BASE = 'hanal-grape-v1', SK = 'hanal-account', DK = 'hanal-sync-dirty';
  const api = (C.url || '').replace(/\/+$/, '');
  const ls = {
    get(k){ try { return localStorage.getItem(k); } catch(e){ return null; } },
    set(k, v){ try { localStorage.setItem(k, v); } catch(e){} },
    del(k){ try { localStorage.removeItem(k); } catch(e){} }
  };
  let sess = null; try { sess = JSON.parse(ls.get(SK) || 'null'); } catch(e){}
  if (sess && !sess.name) sess = null;

  const norm = n => String(n || '').normalize('NFC').trim().replace(/\s+/g, ' ');
  async function idFor(name){
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(norm(name).toLowerCase()));
    const hex = Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
    return 'u' + hex.slice(0, 40) + '@users.hanalhanal.app';
  }
  function keep(s, name){
    sess = {
      access_token: s.access_token,
      refresh_token: s.refresh_token,
      expires_at: s.expires_at || Math.floor(Date.now()/1000) + (s.expires_in || 3600),
      uid: (s.user && s.user.id) || (sess && sess.uid),
      name: name || (sess && sess.name)
    };
    ls.set(SK, JSON.stringify(sess));
  }
  async function auth(path, body){
    let r;
    try {
      r = await fetch(api + '/auth/v1/' + path, {
        method: 'POST', headers: { apikey: C.anonKey, 'Content-Type': 'application/json' }, body: JSON.stringify(body)
      });
    } catch(e){ const x = new Error('network'); x.code = 'network'; throw x; }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const x = new Error(j.msg || j.error_description || j.message || ('auth ' + r.status));
      x.status = r.status; x.code = j.error_code || j.code || ''; throw x;
    }
    return j;
  }
  let pendingTok = null;
  function token(){
    if (!sess) return Promise.reject(new Error('signed_out'));
    if (sess.access_token && sess.expires_at - 60 > Date.now()/1000) return Promise.resolve(sess.access_token);
    if (pendingTok) return pendingTok;
    pendingTok = auth('token?grant_type=refresh_token', { refresh_token: sess.refresh_token })
      .then(j => { keep(j); return sess.access_token; })
      .finally(() => { pendingTok = null; });
    return pendingTok;
  }
  async function rest(path, opt){
    const t = await token();
    const r = await fetch(api + '/rest/v1/' + path, Object.assign({}, opt, {
      headers: Object.assign({ apikey: C.anonKey, Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' }, (opt && opt.headers) || {})
    }));
    if (r.status === 401 && sess) sess.expires_at = 0;
    if (!r.ok) { const t2 = await r.text().catch(() => ''); throw new Error('rest ' + r.status + ' ' + t2.slice(0, 200)); }
    return r;
  }

  /* 이름 + 비밀번호로 로그인. 처음 보는 이름이면 그 자리에서 계정을 만들어요.
     결과: {ok:true, created} 또는 {ok:false, reason:'wrong'|'weak'|'network'|'confirm'|'other', message} */
  async function signIn(name, pw){
    name = norm(name);
    const email = await idFor(name);
    try {
      keep(await auth('token?grant_type=password', { email, password: pw }), name);
      return { ok: true, created: false };
    } catch(e){
      if (e.code === 'network') return { ok: false, reason: 'network' };
      if (e.code === 'email_not_confirmed') return { ok: false, reason: 'confirm' };
      if (e.status !== 400) return { ok: false, reason: 'other', message: e.message };
    }
    try {
      const j = await auth('signup', { email, password: pw, data: { name } });
      if (!j.access_token) return { ok: false, reason: 'confirm' };
      keep(j, name);
      return { ok: true, created: true };
    } catch(e){
      if (e.code === 'network') return { ok: false, reason: 'network' };
      if (e.code === 'user_already_exists' || e.code === 'email_exists' || /already/i.test(e.message)) return { ok: false, reason: 'wrong' };
      if (e.code === 'weak_password' || /password/i.test(e.message)) return { ok: false, reason: 'weak', message: e.message };
      return { ok: false, reason: 'other', message: e.message };
    }
  }
  function signOut(){
    const t = sess && sess.access_token;
    if (t) fetch(api + '/auth/v1/logout', { method: 'POST', headers: { apikey: C.anonKey, Authorization: 'Bearer ' + t } }).catch(() => {});
    sess = null; lastBuddy = ''; ls.del(SK); ls.del(DK);
  }
  const currentName = () => (sess && sess.name) || '';

  /* 서버에 있는 내 포도판 (없으면 null) */
  async function pull(){
    if (!sess) return null;
    const r = await rest('records?select=data,updated_at&user_id=eq.' + encodeURIComponent(sess.uid) + '&name=eq.' + encodeURIComponent(sess.name));
    const a = await r.json();
    return a.length ? a[0].data : null;
  }
  async function put(name, data, keepalive){
    await rest('records?on_conflict=user_id,name', {
      method: 'POST', keepalive: !!keepalive,
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ user_id: sess.uid, name, data, updated_at: new Date().toISOString() })
    });
  }

  /* 두 포도판 합치기: 날짜마다 내용이 더 많은 쪽, 여러 날 할 일은 둘 다, 설정은 최근에 저장된 쪽 */
  function weight(d){ if (!d) return -1; const t = d.tasks || []; return t.length * 2 + t.filter(x => x.d).length * 3 + (d.line ? 1 : 0) + (d.weather ? 1 : 0); }
  function merge(a, b){
    if (!a || !a.days || a.sample) return b;
    if (!b || !b.days || b.sample) return a;
    const newer = (a.savedAt || 0) >= (b.savedAt || 0) ? a : b, older = newer === a ? b : a;
    const out = JSON.parse(JSON.stringify(newer));
    for (const k of Object.keys(older.days || {})) {
      if (!out.days[k] || weight(older.days[k]) > weight(out.days[k])) out.days[k] = older.days[k];
    }
    const ids = new Set((out.longs || []).map(l => l.id));
    out.longs = (out.longs || []).concat((older.longs || []).filter(l => !ids.has(l.id)));
    out.acked = Math.max(a.acked || 0, b.acked || 0);
    if ((older.hist || []).length > (out.hist || []).length) out.hist = older.hist;
    if (!out.motive) out.motive = older.motive || '';
    const podexCards = [a,b].flatMap(r => Array.isArray(r.podexCards) ? r.podexCards : []);
    if (podexCards.length) out.podexCards = [...new Set(podexCards)];
    if (a.podexIntroSeen || b.podexIntroSeen) out.podexIntroSeen = true;
    return out;
  }

  function dirty(){ try { return !!JSON.parse(ls.get(DK) || 'false'); } catch(e){ return false; } }
  function readLocal(name){
    try { const o = JSON.parse(ls.get(BASE + ':' + name) || 'null'); return o && o.days && !o.sample ? o : null; } catch(e){ return null; }
  }
  let timer = null, busy = false, again = false;
  async function flush(keepalive){
    clearTimeout(timer); timer = null;
    if (!sess || !dirty()) return;
    if (busy) { again = true; return; }
    busy = true; again = false;
    const name = sess.name, d = readLocal(name);
    let ok = true;
    if (d) {
      try { await put(name, d, keepalive); }
      catch(e){ ok = false; try { console.warn('[한알한알] 서버 저장 실패:', e && e.message); } catch(_){} }
    }
    busy = false;
    if (ok && !again) ls.set(DK, 'false');
    if (!ok) schedule(30000); else if (again) schedule();
  }
  function schedule(ms){ clearTimeout(timer); timer = setTimeout(flush, ms || 1500); }
  function changed(name){
    if (!ON || !sess || norm(name) !== sess.name) return;
    ls.set(DK, 'true'); if (busy) again = true;
    schedule();
  }

  if (ON) {
    if (sess && dirty()) schedule(800);
    addEventListener('online', () => schedule(500));
    addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && timer) flush(true); });
  }
  /* ---------- 친구 ----------
     친구에게는 포도 요약(오늘 채웠는지, 포도알 수, 채운 날짜)만 올려요. 일기와 할 일 내용은 안 올라가요. */
  async function rpc(fn, args){
    const r = await rest('rpc/' + fn, { method: 'POST', body: JSON.stringify(args || {}) });
    const t = await r.text(); return t ? JSON.parse(t) : null;
  }
  let lastBuddy = '';
  async function pushBuddy(sum){
    if (!sess) return;
    const body = Object.assign({ user_id: sess.uid, name: sess.name, updated_at: new Date().toISOString() }, sum);
    const key = JSON.stringify(Object.assign({}, body, { updated_at: 0 }));
    if (key === lastBuddy) return;
    await rest('buddies?on_conflict=user_id', {
      method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(body)
    });
    lastBuddy = key;
  }
  /* 내가 팔로우하는 사람들 (홈 화면 줄). me 는 내 요약. */
  async function friends(){
    if (!sess) return { me: null, list: [] };
    const cols = 'user_id,name,code,day,day_rate,day_ok,grapes,bunch,size,streak,ok_days,stage,cards,handle,bio,avatar,pic';
    const a = await rest('follows?select=followee_id,created_at&follower_id=eq.' + sess.uid + '&accepted=is.true&order=created_at').then(r => r.json());
    const ids = [sess.uid].concat(a.map(f => f.followee_id));
    const b = await rest('buddies?select=' + cols + '&user_id=in.(' + ids.join(',') + ')').then(r => r.json());
    const by = {}; b.forEach(x => { by[x.user_id] = x; });
    return { me: by[sess.uid] || null, list: a.map(f => Object.assign({ since: f.created_at }, by[f.followee_id] || { user_id: f.followee_id, name: '' })).filter(f => f.name) };
  }
  async function inviteName(code){
    try {
      const r = await fetch(api + '/rest/v1/rpc/invite_name', {
        method: 'POST', headers: { apikey: C.anonKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_code: code })
      });
      return r.ok ? await r.json() : null;
    } catch(e){ return null; }
  }
  const addFriend = code => rpc('add_friend', { p_code: code });
  const removeFriend = id => rpc('remove_friend', { p_friend: id });
  const cheer = id => rpc('send_cheer', { p_to: id });
  const takeCheers = () => rpc('take_cheers');
  const myId = () => (sess && sess.uid) || '';
  const follow = id => rpc('follow', { p_id: id });
  const unfollow = id => rpc('unfollow', { p_id: id });
  const searchPeople = q => rpc('search_people', { p_q: q });
  const profile = id => rpc('profile', { p_id: id });
  const followList = (id, kind) => rpc('follow_list', { p_id: id, p_kind: kind });
  const setHandle = h => rpc('set_handle', { p_handle: h });
  const setProfile = (h, bio, avatar) => rpc('set_profile', { p_handle: h, p_bio: bio, p_pic: avatar });
  const acceptFollow = id => rpc('accept_follow', { p_id: id });
  const removeFollower = id => rpc('remove_follower', { p_id: id });

  window.HanalCloud = { on: ON, signIn, signOut, currentName, pull, merge, changed, norm,
    pushBuddy, friends, inviteName, addFriend, removeFriend, cheer, takeCheers, myId,
    follow, unfollow, searchPeople, profile, followList, acceptFollow, removeFollower, setHandle, setProfile };
  /* 포동이 알림에서 써요: 로그인한 채로 서버 부르기, 엣지 함수 부르기 */
  window.HanalCloud.rest = rest;
  window.HanalCloud.callFn = async (fn, body) => {
    const t = await token();
    const r = await fetch(api + '/functions/v1/' + fn, { method: 'POST', headers: { apikey: C.anonKey, Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    const j = await r.json().catch(() => ({}));
    return Object.assign({ ok: r.ok }, j);
  };
})();
