/* 한알한알 서버 저장 (Supabase REST, 라이브러리 없이 fetch 만 사용).
   - 기기마다 익명 계정을 하나 만들고, 이름별 포도판 기록을 records 테이블에 올려요.
   - 기록의 원본은 그대로 이 기기의 localStorage 이고, 서버는 사본이에요.
   - 처음 켜질 때 이 기기에 남아 있던 이름별 기록을 모두 한 번 올려요. */
(function(){
  const C = window.HANAL_CLOUD || {};
  const ON = !!(C.url && C.anonKey);
  const BASE = 'hanal-grape-v1', SK = 'hanal-sb-session', DK = 'hanal-sync-dirty', IK = 'hanal-sync-init';
  const api = (C.url || '').replace(/\/+$/, '');
  const ls = {
    get(k){ try { return localStorage.getItem(k); } catch(e){ return null; } },
    set(k, v){ try { localStorage.setItem(k, v); } catch(e){} },
    del(k){ try { localStorage.removeItem(k); } catch(e){} }
  };
  let sess = null; try { sess = JSON.parse(ls.get(SK) || 'null'); } catch(e){}

  function keep(s){
    sess = {
      access_token: s.access_token,
      refresh_token: s.refresh_token,
      expires_at: s.expires_at || Math.floor(Date.now()/1000) + (s.expires_in || 3600),
      uid: (s.user && s.user.id) || (sess && sess.uid)
    };
    ls.set(SK, JSON.stringify(sess));
  }
  async function auth(path, body){
    const r = await fetch(api + '/auth/v1/' + path, {
      method: 'POST', headers: { apikey: C.anonKey, 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.msg || j.error_description || j.message || ('auth ' + r.status)); e.status = r.status; throw e; }
    return j;
  }
  let pendingTok = null;
  function token(){
    if (sess && sess.access_token && sess.expires_at - 60 > Date.now()/1000) return Promise.resolve(sess.access_token);
    if (pendingTok) return pendingTok;
    pendingTok = (async () => {
      try {
        if (sess && sess.refresh_token) {
          try { keep(await auth('token?grant_type=refresh_token', { refresh_token: sess.refresh_token })); return sess.access_token; }
          catch(e){ if (e.status !== 400 && e.status !== 401) throw e; }
        }
        keep(await auth('signup', { data: {} }));   /* 익명 로그인 */
        return sess.access_token;
      } finally { pendingTok = null; }
    })();
    return pendingTok;
  }

  function dirty(){ try { return JSON.parse(ls.get(DK) || '[]'); } catch(e){ return []; } }
  function setDirty(a){ ls.set(DK, JSON.stringify(Array.from(new Set(a)))); }
  function readLocal(name){
    try {
      const o = JSON.parse(ls.get(BASE + ':' + name) || 'null');
      return o && o.days && !o.sample ? o : null;   /* 예시 포도판은 올리지 않아요 */
    } catch(e){ return null; }
  }
  async function put(name, data, keepalive){
    const t = await token();
    const r = await fetch(api + '/rest/v1/records?on_conflict=user_id,name', {
      method: 'POST', keepalive: !!keepalive,
      headers: { apikey: C.anonKey, Authorization: 'Bearer ' + t, 'Content-Type': 'application/json',
                 Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ user_id: sess.uid, name, data, updated_at: new Date().toISOString() })
    });
    if (r.status === 401) { sess.expires_at = 0; }
    if (!r.ok) { const t = await r.text().catch(() => ''); throw new Error('save ' + r.status + ' ' + t.slice(0, 200)); }
  }

  let timer = null, busy = false; const redo = new Set();
  async function flush(keepalive){
    clearTimeout(timer); timer = null;
    if (busy) { schedule(); return; }
    const names = dirty(); if (!names.length) return;
    busy = true;
    const left = [];
    for (const n of names) {
      const d = readLocal(n);
      if (!d) continue;
      try { await put(n, d, keepalive); } catch(e){ left.push(n); try { console.warn('[한알한알] 서버 저장 실패:', e && e.message); } catch(_){} }
    }
    /* 올리는 동안 새로 바뀐 이름은 남겨 둬요 */
    const now = dirty().filter(n => !names.includes(n) || redo.has(n));
    redo.clear();
    setDirty(left.concat(now));
    busy = false;
    if (left.length) schedule(30000);
    else if (now.length) schedule();
  }
  function schedule(ms){ clearTimeout(timer); timer = setTimeout(flush, ms || 1500); }

  function changed(name){
    if (!ON || !name) return;
    if (busy) redo.add(name);
    setDirty(dirty().concat([name]));
    schedule();
  }
  function migrate(){
    if (ls.get(IK)) return;
    const names = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.indexOf(BASE + ':') === 0) names.push(k.slice(BASE.length + 1));
      }
    } catch(e){}
    setDirty(dirty().concat(names));
    ls.set(IK, '1');
  }

  if (ON) {
    migrate();
    schedule(800);
    addEventListener('online', () => schedule(500));
    addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && timer) flush(true); });
  }
  window.HanalCloud = { on: ON, changed };
})();
