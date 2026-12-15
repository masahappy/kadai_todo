// ===== AIToDo：サーバー側の処理（Cloudflare Workers） =====
// Netlify Functions 7つ（get-tasks / save-task / update-task / delete-task /
// get-schedule / save-schedule / ai-advice）と verifyUser を、このファイル1つにまとめたものです。
// 画面（public/ の中のファイル）からは /api/○○ という住所で呼び出されます。
//
// 必要な環境変数（Cloudflareの画面で設定します。ファイルには書きません）
//   SUPABASE_URL          … SupabaseのプロジェクトURL
//   SUPABASE_ANON_KEY     … Supabaseの Publishable key（ログイン確認用）
//   SUPABASE_SERVICE_KEY  … Supabaseの Secret key（データベース操作用）
//   GROQ_API_KEY          … GroqのAPIキー（AIアドバイス用）
//   VAPID_PUBLIC_KEY      … プッシュ通知用の公開キー
//   VAPID_PRIVATE_KEY     … プッシュ通知用の秘密キー（秘密。Cloudflareの画面にだけ登録）
//   VAPID_SUBJECT         … プッシュ通知の連絡先（例：mailto:あなたのメール）
//   NOTIFY_MORNING_HOUR   … （任意）朝の通知を始める時。既定は6。動作確認のときだけ変える

import { sendPush, isAllowedEndpoint } from './push.js';
import { runNotifications } from './notify.js';

// update-task で更新を許可する項目（これ以外の項目は無視する）
const ALLOWED_TASK_FIELDS = ['title', 'subject', 'deadline', 'priority', 'done', 'start_time', 'end_time'];

// ===== 共通の部品 =====

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function requireMethod(request, method) {
  if (request.method !== method) {
    throw new HttpError(405, 'Method Not Allowed');
  }
}

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    throw new HttpError(400, 'リクエストの形式が正しくありません');
  }
}

// データベース（Supabase）へ送るときの共通ヘッダー
function supabaseHeaders(env, extra = {}) {
  return {
    apikey: env.SUPABASE_SERVICE_KEY,
    Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`,
    ...extra,
  };
}

// ===== ログインユーザーの証明書（トークン）が本物か確認する =====
async function verifyUser(request, env) {
  const authHeader = request.headers.get('Authorization');
  if (!authHeader) return null; // 証明書が送られてきていない

  const token = authHeader.replace('Bearer ', '');

  try {
    const response = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: env.SUPABASE_ANON_KEY,
      },
    });

    if (!response.ok) return null; // 偽物、または期限切れ

    const user = await response.json();
    return user.id || null; // 本物なら、その人のuser_idを返す
  } catch {
    return null;
  }
}

// ログインしていなければ、ここで処理を止める（401）
async function requireUser(request, env) {
  const userId = await verifyUser(request, env);
  if (!userId) throw new HttpError(401, 'ログインが必要です');
  return userId;
}

// ===== /api/get-tasks：自分の課題を全部取得 =====
async function getTasks(request, env) {
  const userId = await requireUser(request, env);

  const response = await fetch(
    `${env.SUPABASE_URL}/rest/v1/tasks?select=*&user_id=eq.${encodeURIComponent(userId)}`,
    { method: 'GET', headers: supabaseHeaders(env) }
  );

  const data = await response.json();
  return json(data, response.ok ? 200 : 500);
}

// ===== /api/save-task：課題を1件追加 =====
async function saveTask(request, env) {
  requireMethod(request, 'POST');
  const userId = await requireUser(request, env);

  const task = await readJson(request);
  if (task === null || typeof task !== 'object' || Array.isArray(task)) {
    throw new HttpError(400, 'リクエストの形式が正しくありません');
  }

  // 送られてきた課題に、確認できたuser_idを追加する（なりすまし防止）
  task.user_id = userId;

  const response = await fetch(`${env.SUPABASE_URL}/rest/v1/tasks`, {
    method: 'POST',
    headers: supabaseHeaders(env, {
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    }),
    body: JSON.stringify(task),
  });

  const data = await response.json();
  return json(data, response.ok ? 200 : 500);
}

// ===== /api/update-task：課題を更新（完了切り替え・編集） =====
async function updateTask(request, env) {
  requireMethod(request, 'POST');
  const userId = await requireUser(request, env);

  const body = await readJson(request);
  const id = body && body.id;

  // 許可された項目だけを取り出す
  const updates = {};
  ALLOWED_TASK_FIELDS.forEach((key) => {
    if (body && key in body) updates[key] = body[key];
  });

  if (id === undefined || id === null || id === '' || Object.keys(updates).length === 0) {
    throw new HttpError(400, '更新する内容がありません');
  }

  // 「このidであること」かつ「user_idが自分であること」の課題だけを更新
  const response = await fetch(
    `${env.SUPABASE_URL}/rest/v1/tasks?id=eq.${encodeURIComponent(id)}&user_id=eq.${encodeURIComponent(userId)}`,
    {
      method: 'PATCH',
      headers: supabaseHeaders(env, {
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
      }),
      body: JSON.stringify(updates),
    }
  );

  const data = await response.json();
  return json(data, response.ok ? 200 : 500);
}

// ===== /api/delete-task：課題を1件削除 =====
async function deleteTask(request, env) {
  requireMethod(request, 'POST');
  const userId = await requireUser(request, env);

  const body = await readJson(request);
  const id = body && body.id;
  if (id === undefined || id === null || id === '') {
    throw new HttpError(400, '削除する課題が指定されていません');
  }

  // 「このidであること」かつ「user_idが自分であること」の課題だけを削除
  const response = await fetch(
    `${env.SUPABASE_URL}/rest/v1/tasks?id=eq.${encodeURIComponent(id)}&user_id=eq.${encodeURIComponent(userId)}`,
    { method: 'DELETE', headers: supabaseHeaders(env) }
  );

  return json({ success: response.ok }, response.ok ? 200 : 500);
}

// ===== /api/get-schedule：今週の予定を取得 =====
async function getSchedule(request, env) {
  const userId = await requireUser(request, env);

  const response = await fetch(
    `${env.SUPABASE_URL}/rest/v1/schedules?select=*&user_id=eq.${encodeURIComponent(userId)}`,
    { method: 'GET', headers: supabaseHeaders(env) }
  );

  const data = await response.json();
  if (!response.ok) return json(data, 500);

  // 予定がまだ登録されていない場合は空のオブジェクトを返す
  const schedule = Array.isArray(data) && data.length > 0 ? data[0] : {};
  return json(schedule);
}

// ===== /api/save-schedule：今週の予定を保存（あれば更新、なければ新規作成） =====
async function saveSchedule(request, env) {
  requireMethod(request, 'POST');
  const userId = await requireUser(request, env);

  const schedule = await readJson(request);
  if (schedule === null || typeof schedule !== 'object' || Array.isArray(schedule)) {
    throw new HttpError(400, 'リクエストの形式が正しくありません');
  }
  schedule.user_id = userId;

  const response = await fetch(`${env.SUPABASE_URL}/rest/v1/schedules?on_conflict=user_id`, {
    method: 'POST',
    headers: supabaseHeaders(env, {
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=representation',
    }),
    body: JSON.stringify(schedule),
  });

  const data = await response.json();
  return json(data, response.ok ? 200 : 500);
}

// ===== /api/ai-advice：AIにスケジュールのアドバイスをもらう =====
async function aiAdvice(request, env) {
  requireMethod(request, 'POST');
  await requireUser(request, env); // ログインしていなければ401で止める

  const body = await readJson(request);
  const prompt = body && body.prompt;

  // 入力チェック（文字列であること、長すぎないこと）
  if (typeof prompt !== 'string' || prompt.trim() === '') {
    throw new HttpError(400, 'プロンプトが指定されていません');
  }
  if (prompt.length > 8000) {
    throw new HttpError(400, 'プロンプトが長すぎます');
  }

  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${env.GROQ_API_KEY}`,
    },
    body: JSON.stringify({
      model: 'openai/gpt-oss-120b',
      max_tokens: 1000,
      messages: [{ role: 'user', content: prompt }],
    }),
  });

  const data = await response.json();
  const text = data && data.choices && data.choices[0] && data.choices[0].message
    ? data.choices[0].message.content
    : null;

  if (!text) {
    const message = (data && data.error && data.error.message) || 'AIから応答を取得できませんでした';
    return json({ error: message }, 500);
  }

  return json({ text });
}

// ===== /api/push-public-key：通知の購読に使う公開キーを返す（公開してよい値） =====
async function pushPublicKey(request, env) {
  if (!env.VAPID_PUBLIC_KEY) throw new HttpError(503, '通知の設定がまだ完了していません');
  return json({ publicKey: env.VAPID_PUBLIC_KEY });
}

// ===== /api/push-subscribe：この端末の通知の宛先を登録（同じ端末なら上書き） =====
async function pushSubscribe(request, env) {
  requireMethod(request, 'POST');
  const userId = await requireUser(request, env);

  const body = await readJson(request);
  const endpoint = body && body.endpoint;
  const p256dh = body && body.keys && body.keys.p256dh;
  const auth = body && body.keys && body.keys.auth;

  if (typeof endpoint !== 'string' || typeof p256dh !== 'string' || typeof auth !== 'string') {
    throw new HttpError(400, '購読情報の形式が正しくありません');
  }
  if (endpoint.length > 2000 || p256dh.length > 200 || auth.length > 100) {
    throw new HttpError(400, '購読情報が長すぎます');
  }
  if (!isAllowedEndpoint(endpoint)) {
    throw new HttpError(400, 'この通知の宛先には対応していません');
  }

  // endpoint が同じ行があれば、ユーザーと鍵を上書きする（端末の持ち主が変わった場合も同じ）
  const response = await fetch(`${env.SUPABASE_URL}/rest/v1/push_subscriptions?on_conflict=endpoint`, {
    method: 'POST',
    headers: supabaseHeaders(env, {
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal',
    }),
    body: JSON.stringify({ user_id: userId, endpoint, p256dh, auth }),
  });

  return json({ success: response.ok }, response.ok ? 200 : 500);
}

// ===== /api/push-unsubscribe：この端末の通知の宛先を削除 =====
async function pushUnsubscribe(request, env) {
  requireMethod(request, 'POST');
  const userId = await requireUser(request, env);

  const body = await readJson(request);
  const endpoint = body && body.endpoint;
  if (typeof endpoint !== 'string' || endpoint === '') {
    throw new HttpError(400, '解除する端末が指定されていません');
  }

  // 自分の購読だけを削除できる
  const response = await fetch(
    `${env.SUPABASE_URL}/rest/v1/push_subscriptions?endpoint=eq.${encodeURIComponent(endpoint)}&user_id=eq.${encodeURIComponent(userId)}`,
    { method: 'DELETE', headers: supabaseHeaders(env) }
  );

  return json({ success: response.ok }, response.ok ? 200 : 500);
}

// ===== /api/push-test：自分の登録済み端末すべてに、テスト通知を送る =====
async function pushTest(request, env) {
  requireMethod(request, 'POST');
  const userId = await requireUser(request, env);

  const response = await fetch(
    `${env.SUPABASE_URL}/rest/v1/push_subscriptions?select=endpoint,p256dh,auth&user_id=eq.${encodeURIComponent(userId)}&limit=10`,
    { method: 'GET', headers: supabaseHeaders(env) }
  );
  const subs = await response.json();
  if (!response.ok || !Array.isArray(subs)) throw new HttpError(500, '登録情報を取得できませんでした');
  if (subs.length === 0) throw new HttpError(404, '通知がオンの端末がありません');

  const payload = JSON.stringify({
    title: 'AIToDo',
    body: 'テスト通知です。この通知が見えていれば、設定は成功です 🎉',
    url: '/',
    tag: 'test',
  });

  let sent = 0;
  let failed = 0;
  let removed = 0;
  let lastStatus = null;

  for (const sub of subs) {
    try {
      const result = await sendPush(sub, payload, env, { urgency: 'high', ttl: 600 });
      lastStatus = result.status;
      if (result.ok) {
        sent++;
      } else {
        failed++;
        // もう使えない宛先（アプリ削除・許可取り消し）は、DBから消す
        if (result.gone) {
          await fetch(
            `${env.SUPABASE_URL}/rest/v1/push_subscriptions?endpoint=eq.${encodeURIComponent(sub.endpoint)}&user_id=eq.${encodeURIComponent(userId)}`,
            { method: 'DELETE', headers: supabaseHeaders(env) }
          );
          removed++;
        }
      }
    } catch {
      failed++;
    }
  }

  return json({ sent, failed, removed, lastStatus }, sent > 0 ? 200 : 502);
}

// ===== 住所（URL）と処理の対応表 =====
const ROUTES = {
  '/api/push-public-key': pushPublicKey,
  '/api/push-subscribe': pushSubscribe,
  '/api/push-unsubscribe': pushUnsubscribe,
  '/api/push-test': pushTest,
  '/api/get-tasks': getTasks,
  '/api/save-task': saveTask,
  '/api/update-task': updateTask,
  '/api/delete-task': deleteTask,
  '/api/get-schedule': getSchedule,
  '/api/save-schedule': saveSchedule,
  '/api/ai-advice': aiAdvice,
};

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    const handler = ROUTES[pathname.replace(/\/+$/, '')];

    if (!handler) return json({ error: 'Not Found' }, 404);

    try {
      return await handler(request, env);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message }, err.status);
      return json({ error: err.message }, 500);
    }
  },

  // Cron Trigger（wrangler.jsonc の triggers.crons）から5分ごとに呼ばれる
  async scheduled(event, env, ctx) {
    ctx.waitUntil(
      runNotifications(env, event.scheduledTime)
        .then((stats) => {
          // 何か送った・失敗したときだけ記録する（Logsで確認できる）
          if (stats.morning || stats.day60 || stats.day10 || stats.failed) {
            console.log('通知を処理しました:', JSON.stringify(stats));
          }
        })
        .catch((err) => {
          console.error('通知の処理に失敗しました:', err.message);
        })
    );
  },
};