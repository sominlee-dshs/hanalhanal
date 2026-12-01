// 포동이 저녁 알림 보내기 (Supabase Edge Function)
// - mode "cron": 매시 정각에 pg_cron 이 불러요. 지금(한국 시간) 시각을 고른 사람 중
//   오늘 포도알을 아직 못 채운 사람에게만 알림을 보내요. 하루 한 번만.
// - mode "test": 로그인한 사람이 앱에서 "시험으로 받아 보기"를 누르면 그 사람 기기로 하나 보내요.
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-cron-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });

let secrets: Record<string, string> | null = null;
async function setup() {
  if (secrets) return secrets;
  const { data, error } = await sb.rpc("push_secrets");
  if (error) throw error;
  secrets = data as Record<string, string>;
  webpush.setVapidDetails("https://hanalhanal.vercel.app", secrets.vapid_public, secrets.vapid_private);
  return secrets;
}

// 한국 시간 기준 오늘 날짜(YYYY-MM-DD)와 시각
function kstNow() {
  const d = new Date(Date.now() + 9 * 3600 * 1000);
  return { day: d.toISOString().slice(0, 10), hour: d.getUTCHours() };
}

type Day = { goal?: number; tasks?: { d?: boolean }[]; line?: string };
type Long = { start: string; end: string; fin?: string; done?: Record<string, boolean> };
type Board = { goal?: number; days?: Record<string, Day>; longs?: Long[]; sample?: boolean };

// 앱과 같은 방법으로 오늘 상태 계산: 'empty' | 'partial' | 'done'
function todayState(b: Board | null, s: string) {
  if (!b || !b.days) return { state: "empty" as const, n: 0, d: 0 };
  const day = b.days[s];
  const items: boolean[] = (day?.tasks || []).map((t) => !!t.d);
  for (const l of b.longs || []) {
    if (l.start <= s && s <= l.end && (!l.fin || s <= l.fin)) items.push(!!(l.done && l.done[s]));
  }
  const n = items.length, d = items.filter(Boolean).length;
  if (!n) return { state: "empty" as const, n, d };
  const goal = day?.goal ?? b.goal ?? 100;
  return { state: Math.round((d / n) * 100) >= goal ? ("done" as const) : ("partial" as const), n, d };
}

const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
function message(st: ReturnType<typeof todayState>) {
  if (st.state === "empty") {
    return pick([
      { title: "오늘 일기 아직이야!", body: "포동이가 기다리고 있어. 오늘 한 일 하나만 적어 줄래?" },
      { title: "오늘 포도알이 아직 비어 있어", body: "자기 전에 딱 하나만 체크해 보자!" },
      { title: "포동이 심심해…", body: "오늘 이야기 들려줘. 한 줄이면 충분해!" },
    ]);
  }
  const left = st.n - st.d;
  return pick([
    { title: "포도알 거의 다 왔어!", body: `할 일 ${st.n}개 중에 ${st.d}개 했어. 조금만 더 하면 오늘 포도알이 채워져!` },
    { title: "오늘 포도알 채우러 가자!", body: `남은 할 일이 ${left}개 있어. 포동이가 옆에서 응원할게!` },
  ]);
}

type Sub = { endpoint: string; user_id: string; p256dh: string; auth: string; hour: number };
async function send(sub: Sub, msg: { title: string; body: string }) {
  try {
    await webpush.sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      JSON.stringify({ ...msg, url: "/", tag: "podong-daily" }),
      { TTL: 3 * 3600, urgency: "normal" },
    );
    return "sent";
  } catch (e) {
    const code = (e as { statusCode?: number }).statusCode;
    if (code === 404 || code === 410) {
      await sb.from("push_subs").delete().eq("endpoint", sub.endpoint);
      return "gone";
    }
    console.error("push fail", code, (e as Error).message);
    return "fail";
  }
}

async function boards(userIds: string[]) {
  const out = new Map<string, Board>();
  if (!userIds.length) return out;
  const { data, error } = await sb.from("records").select("user_id,data,updated_at").in("user_id", userIds)
    .order("updated_at", { ascending: false });
  if (error) throw error;
  for (const r of data || []) if (!out.has(r.user_id) && !(r.data as Board)?.sample) out.set(r.user_id, r.data as Board);
  return out;
}

async function runCron(forceHour?: number) {
  const { day, hour } = kstNow();
  const h = forceHour ?? hour;
  const { data: subs, error } = await sb.from("push_subs").select("endpoint,user_id,p256dh,auth,hour")
    .eq("hour", h).or(`last_sent.is.null,last_sent.lt.${day}`);
  if (error) throw error;
  const list = (subs || []) as Sub[];
  const bs = await boards([...new Set(list.map((s) => s.user_id))]);
  const tally = { checked: list.length, sent: 0, skipped: 0, gone: 0, fail: 0 };
  for (const sub of list) {
    const st = todayState(bs.get(sub.user_id) || null, day);
    if (st.state === "done") tally.skipped++;
    else {
      const r = await send(sub, message(st));
      if (r === "sent") tally.sent++; else if (r === "gone") tally.gone++; else tally.fail++;
    }
    await sb.from("push_subs").update({ last_sent: day }).eq("endpoint", sub.endpoint);
  }
  return { day, hour: h, ...tally };
}

async function runTest(req: Request, endpoint?: string) {
  const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: u, error } = await sb.auth.getUser(jwt);
  if (error || !u?.user) return json({ error: "signed_out" }, 401);
  let q = sb.from("push_subs").select("endpoint,user_id,p256dh,auth,hour").eq("user_id", u.user.id);
  if (endpoint) q = q.eq("endpoint", endpoint);
  const { data: subs } = await q;
  const list = (subs || []) as Sub[];
  if (!list.length) return json({ error: "no_subscription" }, 404);
  const results = [];
  for (const s of list) {
    results.push(await send(s, {
      title: "포동이 알림이 켜졌어!",
      body: `저녁 ${s.hour > 12 ? s.hour - 12 : s.hour}시에 오늘 포도알이 비어 있으면 살짝 알려 줄게.`,
    }));
  }
  return json({ results });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const sec = await setup();
    const body = await req.json().catch(() => ({}));
    if (body.mode === "cron") {
      if (req.headers.get("x-cron-key") !== sec.push_cron_key) return json({ error: "forbidden" }, 403);
      return json(await runCron(typeof body.hour === "number" ? body.hour : undefined));
    }
    if (body.mode === "test") return await runTest(req, body.endpoint);
    if (body.mode === "key") return json({ key: sec.vapid_public });
    return json({ error: "unknown mode" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
