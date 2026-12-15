// ===== 通知のルール（Cron Triggerから5分ごとに呼ばれる） =====
//   朝  ：1weekの「今日が締切」と1monthの「今日の日付」の未完了課題を、ユーザーごとに1通にまとめる
//   1day：開始時刻の1時間前と10分前に、課題ごとに通知する（今日作成した未完了の課題のみ）
// 時刻は全て日本時間（UTC+9、夏時間なし）で判定します。
//
// 任意の環境変数
//   NOTIFY_MORNING_HOUR … 朝の通知を始める時（0〜23、既定は6）。動作確認で一時的に変えられます

import { sendPush } from './push.js';

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const MORNING_WINDOW_MIN = 6 * 60; // 開始時刻から6時間は、遅れて実行されても朝の通知を送る
const MAX_TITLE_CHARS = 24;

// ===== 日本時間の「日付」と「0時からの経過分」 =====
export function jstClock(nowMs) {
  const d = new Date(nowMs + JST_OFFSET_MS);
  return {
    date: d.toISOString().slice(0, 10),
    minutes: d.getUTCHours() * 60 + d.getUTCMinutes(),
  };
}

// 日本時間のその日の0時を、UTCのISO形式にしたもの（created_at と比べる用）
export function jstDayStartIso(date) {
  return new Date(`${date}T00:00:00+09:00`).toISOString();
}

// 'HH:MM' または 'HH:MM:SS' を、0時からの分に変換
export function timeToMinutes(timeStr) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(timeStr || ''));
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function shorten(text, max = MAX_TITLE_CHARS) {
  const chars = Array.from(String(text || ''));
  return chars.length > max ? chars.slice(0, max).join('') + '…' : chars.join('');
}

// ===== 通知の文面 =====
export function buildMorningPayload(tasks, date) {
  const titles = tasks.map((t) => shorten(t.title));
  const shown = titles.slice(0, 3).join('・');
  const rest = titles.length > 3 ? ` ほか${titles.length - 3}件` : '';
  return {
    title: `今日の課題 ${tasks.length}件`,
    body: shown + rest,
    url: '/',
    tag: `morning-${date}`,
  };
}

export function buildDayPayload(task, kind, diffMin) {
  const time = String(task.start_time).slice(0, 5);
  const label = `${shorten(task.title)}（${time}〜）`;
  return {
    title: kind === 'day-60' ? '1時間後に開始' : `まもなく開始（あと${diffMin}分）`,
    body: label,
    url: '/',
    tag: `${kind}-${task.id}`,
  };
}

// 1dayの課題が、今どの通知の対象か（なければnull）
//   day-60：開始まで50分超〜60分以下 ／ day-10：開始まで0分超〜10分以下
//   5分ごとの実行で1回取りこぼしても、次の実行で送れる幅にしてある
export function classifyDayTask(startMinutes, nowMinutes) {
  const diff = startMinutes - nowMinutes;
  if (diff > 50 && diff <= 60) return { kind: 'day-60', diff };
  if (diff > 0 && diff <= 10) return { kind: 'day-10', diff };
  return null;
}

// ===== Supabase とのやりとり =====
function sbHeaders(env, extra = {}) {
  return {
    apikey: env.SUPABASE_SERVICE_KEY,
    Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`,
    ...extra,
  };
}

async function sbGet(env, path) {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, { method: 'GET', headers: sbHeaders(env) });
  const data = await res.json();
  if (!res.ok || !Array.isArray(data)) throw new Error(`Supabaseの取得に失敗しました（${path.split('?')[0]}）`);
  return data;
}

async function fetchMorningTasks(env, date) {
  return sbGet(
    env,
    `tasks?select=id,user_id,title,mode&done=eq.false&mode=in.(week,month)&deadline=eq.${date}`
  );
}

async function fetchDayTasks(env, date) {
  const since = encodeURIComponent(jstDayStartIso(date));
  return sbGet(
    env,
    `tasks?select=id,user_id,title,start_time&done=eq.false&mode=eq.day&start_time=not.is.null&created_at=gte.${since}`
  );
}

async function fetchSubscriptions(env, userIds) {
  if (userIds.length === 0) return [];
  const list = userIds.map(encodeURIComponent).join(',');
  return sbGet(env, `push_subscriptions?select=user_id,endpoint,p256dh,auth&user_id=in.(${list})`);
}

// 「この通知は送る」と先に記録する。すでに記録があれば false（二重送信を防ぐ）
async function claimNotification(env, userId, taskId, kind, date) {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/notification_log?on_conflict=user_id,task_id,kind,ref_date`, {
    method: 'POST',
    headers: sbHeaders(env, {
      'Content-Type': 'application/json',
      Prefer: 'resolution=ignore-duplicates,return=representation',
    }),
    body: JSON.stringify({ user_id: userId, task_id: taskId, kind, ref_date: date }),
  });
  if (!res.ok) throw new Error('通知の記録に失敗しました');
  const rows = await res.json();
  return Array.isArray(rows) && rows.length > 0;
}

// 送れなかったときは記録を消して、次の実行でやり直せるようにする
async function releaseNotification(env, userId, taskId, kind, date) {
  await fetch(
    `${env.SUPABASE_URL}/rest/v1/notification_log?user_id=eq.${encodeURIComponent(userId)}` +
      `&task_id=eq.${encodeURIComponent(taskId)}&kind=eq.${encodeURIComponent(kind)}&ref_date=eq.${date}`,
    { method: 'DELETE', headers: sbHeaders(env) }
  );
}

async function deleteSubscription(env, endpoint, userId) {
  await fetch(
    `${env.SUPABASE_URL}/rest/v1/push_subscriptions?endpoint=eq.${encodeURIComponent(endpoint)}&user_id=eq.${encodeURIComponent(userId)}`,
    { method: 'DELETE', headers: sbHeaders(env) }
  );
}

// ===== そのユーザーの全端末に送る =====
// 戻り値: { sent: 届いた端末数, retry: 一時的な失敗があったか }
async function deliver(env, subs, payload, options) {
  let sent = 0;
  let retry = false;
  const body = JSON.stringify(payload);

  for (const sub of subs) {
    try {
      const result = await sendPush(sub, body, env, options);
      if (result.ok) {
        sent++;
      } else if (result.gone) {
        await deleteSubscription(env, sub.endpoint, sub.user_id); // 使えなくなった端末は消す
      } else {
        retry = true;
      }
    } catch {
      retry = true;
    }
  }
  return { sent, retry };
}

// ===== 本体 =====
export async function runNotifications(env, nowMs = Date.now()) {
  const { date, minutes } = jstClock(nowMs);
  const stats = { morning: 0, day60: 0, day10: 0, skipped: 0, failed: 0 };

  const configured = Number(env.NOTIFY_MORNING_HOUR);
  const morningHour = Number.isInteger(configured) && configured >= 0 && configured <= 23 && env.NOTIFY_MORNING_HOUR !== '' && env.NOTIFY_MORNING_HOUR != null
    ? configured
    : 6;
  const morningStart = morningHour * 60;

  // 送る通知の一覧を作る
  const items = []; // { userId, taskId, kind, payload, options }

  if (minutes >= morningStart && minutes < morningStart + MORNING_WINDOW_MIN) {
    const tasks = await fetchMorningTasks(env, date);
    const byUser = new Map();
    tasks.forEach((t) => {
      if (!byUser.has(t.user_id)) byUser.set(t.user_id, []);
      byUser.get(t.user_id).push(t);
    });
    byUser.forEach((list, userId) => {
      list.sort((a, b) => (a.mode === b.mode ? 0 : a.mode === 'week' ? -1 : 1)); // 1weekを先に
      items.push({
        userId,
        taskId: '',
        kind: 'morning',
        payload: buildMorningPayload(list, date),
        options: { urgency: 'high', ttl: 6 * 3600 },
      });
    });
  }

  const dayTasks = await fetchDayTasks(env, date);
  dayTasks.forEach((task) => {
    const start = timeToMinutes(task.start_time);
    if (start === null) return;
    const hit = classifyDayTask(start, minutes);
    if (!hit) return;
    items.push({
      userId: task.user_id,
      taskId: String(task.id),
      kind: hit.kind,
      payload: buildDayPayload(task, hit.kind, hit.diff),
      options: { urgency: 'high', ttl: 600 },
    });
  });

  if (items.length === 0) return stats;

  // 通知を受け取れる端末があるユーザーだけに絞る
  const userIds = [...new Set(items.map((i) => i.userId))];
  const subs = await fetchSubscriptions(env, userIds);
  const subsByUser = new Map();
  subs.forEach((s) => {
    if (!subsByUser.has(s.user_id)) subsByUser.set(s.user_id, []);
    subsByUser.get(s.user_id).push(s);
  });

  for (const item of items) {
    const userSubs = subsByUser.get(item.userId);
    if (!userSubs || userSubs.length === 0) continue; // 端末がなければ、記録も残さない

    let claimed;
    try {
      claimed = await claimNotification(env, item.userId, item.taskId, item.kind, date);
    } catch {
      stats.failed++;
      continue;
    }
    if (!claimed) {
      stats.skipped++; // 送信済み
      continue;
    }

    const { sent, retry } = await deliver(env, userSubs, item.payload, item.options);

    if (sent === 0 && retry) {
      await releaseNotification(env, item.userId, item.taskId, item.kind, date);
      stats.failed++;
    } else if (sent > 0) {
      if (item.kind === 'morning') stats.morning++;
      else if (item.kind === 'day-60') stats.day60++;
      else stats.day10++;
    }
  }

  return stats;
}
