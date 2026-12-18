// ============================================================
// 課題ToDo アプリ - script.js (Phase 3: Supabase連携)
// ============================================================

// ===== データ管理 =====
// ===== Supabaseクライアントの初期化 =====
const SUPABASE_URL = 'https://cfhsjszynwtcaqifylsc.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_BcCHyZatGpZF8ok00ATkHg_6sgxmEsc';
const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
let tasks    = [];  // Supabaseから読み込んだタスクをここに保持
let schedule = JSON.parse(localStorage.getItem('kadai-schedule')) || {};
let currentFilter = 'すべて';
let currentMode = null;  // 'day' または 'month'

// ===== IDで課題を探す（数値でも文字列でも一致させる） =====
function findTask(id) {
  return tasks.find(t => String(t.id) === String(id));
}

// ===== カテゴリ（subject）別タブ =====
const UNCATEGORIZED = '__uncategorized__';
let currentCategory = null;  // null = 全カテゴリ

function getCategory(task) {
  return (task.subject || '').trim() || UNCATEGORIZED;
}

function selectCategory(key) {
  currentCategory = key;
  renderTasks();
}

let currentCategoryDay = null;  // 1dayで選択中のカテゴリ（null = 全カテゴリ）

function selectCategoryDay(key) {
  currentCategoryDay = key;
  renderTodayView();
}

// カテゴリ別のタブを描画する（1week・1day共通）
//   boxId     : タブを入れる要素のid
//   allTasks  : そのモードの全課題（どんなカテゴリがあるか調べる用）
//   shownTasks: タブの件数の数え方に使う課題
//   current   : 選択中のカテゴリ（nullなら全カテゴリ）
//   onSelect  : タブを押したときの処理
// 戻り値: 選択中のカテゴリ（なくなっていたらnull）
function renderCategoryTabs(boxId, allTasks, shownTasks, current, onSelect) {
  const box = document.getElementById(boxId);

  // 使われているカテゴリを、出てきた順に集める（未分類は最後）
  const keys = [];
  allTasks.forEach(t => {
    const k = getCategory(t);
    if (k !== UNCATEGORIZED && !keys.includes(k)) keys.push(k);
  });
  const hasNamed = keys.length > 0;
  if (allTasks.some(t => getCategory(t) === UNCATEGORIZED)) keys.push(UNCATEGORIZED);

  // カテゴリが1つもない間は、タブを出さない
  if (!hasNamed) {
    box.style.display = 'none';
    box.innerHTML = '';
    return null;
  }

  // 選択中のカテゴリがなくなったら、全カテゴリに戻す
  if (current !== null && !keys.includes(current)) current = null;

  box.innerHTML = '';
  box.style.display = 'flex';

  const addTab = (key, label, count) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cat-tab' + (current === key ? ' active' : '');
    btn.textContent = label;
    const num = document.createElement('span');
    num.className = 'cat-count';
    num.textContent = `(${count})`;
    btn.appendChild(num);
    btn.addEventListener('click', () => onSelect(key));
    box.appendChild(btn);
  };

  addTab(null, '全カテゴリ', shownTasks.length);
  keys.forEach(k => {
    const count = shownTasks.filter(t => getCategory(t) === k).length;
    addTab(k, k === UNCATEGORIZED ? '未分類' : k, count);
  });

  return current;
}

// 追加フォーム：これまで使ったカテゴリを、ボタンで選べるようにする
function renderSubjectChips() {
  const box   = document.getElementById('subject-chips');
  const input = document.getElementById('input-subject');
  const current = input.value.trim();

  // 使われた回数が多い順に並べる（同数なら出てきた順）、最大10個
  const counts = new Map();
  tasks.forEach(t => {
    const s = (t.subject || '').trim();
    if (s) counts.set(s, (counts.get(s) || 0) + 1);
  });
  const names = [...counts.keys()].sort((a, b) => counts.get(b) - counts.get(a)).slice(0, 10);

  box.innerHTML = '';
  names.forEach(name => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'subject-chip' + (name === current ? ' active' : '');
    btn.textContent = name;
    btn.addEventListener('click', () => {
      // もう一度押すと、選択を外す
      input.value = (input.value.trim() === name) ? '' : name;
      renderSubjectChips();
    });
    box.appendChild(btn);
  });
}

// ===== アプリ起動時の処理 =====
// ===== サインアップ =====
async function handleSignup() {
  const email = document.getElementById('auth-email').value.trim();
  const password = document.getElementById('auth-password').value;
  const errorEl = document.getElementById('auth-error');

  const { data, error } = await supabaseClient.auth.signUp({ email, password });

  if (error) {
    errorEl.textContent = error.message;
    errorEl.style.display = 'block';
    return;
  }

  errorEl.style.display = 'none';
  alert('登録できました。そのままログインしてください。');
}

// ===== ログイン =====
async function handleLogin() {
  const email = document.getElementById('auth-email').value.trim();
  const password = document.getElementById('auth-password').value;
  const errorEl = document.getElementById('auth-error');

  const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });

  if (error) {
    errorEl.textContent = error.message;
    errorEl.style.display = 'block';
    return;
  }

  errorEl.style.display = 'none';
  showApp();
}

// ===== ログアウト =====
async function handleLogout() {
  try { await removePushSubscription(); } catch (e) {}
  await supabaseClient.auth.signOut();
  document.getElementById('main-app').style.display = 'none';
  document.getElementById('auth-screen').style.display = 'flex';
}

// ===== ログイン済みならタスク画面を表示、そうでなければログイン画面を表示 =====
async function showApp() {
  document.getElementById('auth-screen').style.display = 'none';
  document.getElementById('mode-select-screen').style.display = 'flex';
}

// ===== モードを選択してメイン画面を表示する =====
async function selectMode(mode) {
  currentMode = mode;
  document.getElementById('mode-select-screen').style.display = 'none';
  document.getElementById('main-app').style.display = 'block';

  document.getElementById('day-mode-content').style.display   = (mode === 'day')   ? 'block' : 'none';
  document.getElementById('month-mode-content').style.display = (mode === 'month') ? 'block' : 'none';

  if (mode === 'month') {
    const now = new Date();
    monthCursor  = new Date(now.getFullYear(), now.getMonth(), 1);
    selectedDate = toDateStr(now);
    applyMonthView();
  }

  await loadSchedule();
  await fetchTasks();
}

// ===== モード選択画面に戻る =====
function backToModeSelect() {
  currentMode = null;
  document.getElementById('main-app').style.display = 'none';
  document.getElementById('mode-select-screen').style.display = 'flex';
}

window.onload = async function () {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
  refreshNotifyButton();
  const today = new Date();
  const options = { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' };
  document.getElementById('today-date').textContent = today.toLocaleDateString('ja-JP', options);
  document.getElementById('input-deadline').value = today.toLocaleDateString('sv-SE');

  // ログイン状態を確認
  const { data: { session } } = await supabaseClient.auth.getSession();

  if (session) {
    // ログイン済みならタスク画面を表示
    showApp();
  } else {
    // 未ログインならログイン画面を表示したまま
    document.getElementById('auth-screen').style.display = 'flex';
  }
};

// ===== Supabaseからタスクを取得する =====
async function fetchTasks() {
  const list = document.getElementById('task-list');
  list.innerHTML = '<p class="empty-msg">読み込み中...</p>';

  try {
    // 今ログインしている人の証明書(トークン)を取得
    const { data: { session } } = await supabaseClient.auth.getSession();

    const response = await fetch('/api/get-tasks', {
      headers: {
        'Authorization': `Bearer ${session.access_token}`
      }
    });
    const data = await response.json();
    tasks = Array.isArray(data) ? data : [];
  } catch (err) {
    tasks = [];
    alert('課題の読み込みに失敗しました。');
  }

  renderTasks();
}

// ===== 「終了未定」チェックボックスの切り替え =====
function toggleEndTimeInput() {
  const checkbox = document.getElementById('input-end-time-unknown');
  const endHour   = document.getElementById('input-end-hour');
  const endMinute = document.getElementById('input-end-minute');

  if (checkbox.checked) {
    endHour.value = '';
    endMinute.value = '00';
    endHour.disabled = true;
    endMinute.disabled = true;
  } else {
    endHour.disabled = false;
    endMinute.disabled = false;
  }
}

// ===== 課題追加モーダルを開く =====
function openAddModal() {
  formMode = currentMode;
  applyModeToForm();
  // 1monthモードでは、選択中の日付を初期値にする
  if (currentMode === 'month' && selectedDate) {
    document.getElementById('input-deadline').value = selectedDate;
  }
  updateDeadlineHint();
  renderSubjectChips();
  document.getElementById('add-modal-overlay').style.display = 'flex';
}

// ===== 編集中の課題ID（nullなら新規追加） =====
let editingTaskId = null;

// ===== プルダウンに値をセットする（選択肢にない値は一時的に追加する） =====
function setSelectValue(id, value) {
  const sel = document.getElementById(id);
  if (value && ![...sel.options].some(o => o.value === value)) {
    const opt = new Option(value, value);
    opt.dataset.extra = '1';
    sel.add(opt);
  }
  sel.value = value;
}

// ===== 締切日をワンタップで選ぶ（今日からN日後） =====
function setDeadlineOffset(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  document.getElementById('input-deadline').value = d.toLocaleDateString('sv-SE');
  updateDeadlineHint();
}

// ===== 選んだ締切日の「曜日・残り日数」を表示する =====
function updateDeadlineHint() {
  const value = document.getElementById('input-deadline').value;
  const hint  = document.getElementById('deadline-hint');
  const chips = document.querySelectorAll('.deadline-chips .chip');

  chips.forEach(c => c.classList.remove('active'));
  hint.classList.remove('is-urgent');

  if (!value) {
    hint.textContent = '締切なし';
    return;
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(value + 'T00:00:00');
  const diff = Math.round((target - today) / (1000 * 60 * 60 * 24));

  const weekdays = ['日', '月', '火', '水', '木', '金', '土'];
  const dateText = `${target.getMonth() + 1}/${target.getDate()}（${weekdays[target.getDay()]}）`;

  let remain;
  if      (diff < 0)   remain = `期限切れ（${-diff}日前）`;
  else if (diff === 0) remain = '今日まで';
  else if (diff === 1) remain = '明日まで';
  else                 remain = `あと${diff}日`;

  hint.textContent = `${dateText}・${remain}`;
  if (diff <= 1) hint.classList.add('is-urgent');

  // 4つのボタンのうち、選んだ日に当てはまるものを青くする
  chips.forEach(c => {
    if (Number(c.dataset.offset) === diff) c.classList.add('active');
  });
}

// ===== モードに合わせて、フォームの項目を切り替える =====
function applyModeToForm() {
  const m = formMode || currentMode;
  const hasDate = (m === 'week' || m === 'month');
  document.getElementById('deadline-block').style.display = hasDate ? '' : 'none';
  // 時刻欄は、1dayと1monthで表示する（1weekは日付のみ）
  document.getElementById('time-fields').style.display   = (m === 'day' || m === 'month') ? '' : 'none';
  document.querySelector('#deadline-block .field-label').textContent =
    (m === 'month') ? '📅 日付' : '📅 締切日';
}

// ===== 入力フォームを初期状態に戻す =====
function resetAddForm() {
  document.querySelectorAll('#add-modal-overlay option[data-extra]').forEach(o => o.remove());

  document.getElementById('add-modal-title').textContent = '課題を追加';
  document.getElementById('btn-add').textContent = '＋ 追加する';

  document.getElementById('input-title').value = '';
  document.getElementById('input-subject').value = '';
  document.getElementById('input-deadline').value = new Date().toLocaleDateString('sv-SE');
  document.getElementById('input-priority').value = '中';
  document.getElementById('input-start-hour').value = '';
  document.getElementById('input-start-minute').value = '00';
  document.getElementById('input-end-hour').value = '';
  document.getElementById('input-end-minute').value = '00';
  document.getElementById('input-end-time-unknown').checked = false;
  document.getElementById('input-end-hour').disabled = false;
  document.getElementById('input-end-minute').disabled = false;

  updateDeadlineHint();
  applyModeToForm();
}

// ===== 課題追加モーダルを閉じる =====
function closeAddModal() {
  document.getElementById('add-modal-overlay').style.display = 'none';

  // 編集中に閉じたら、フォームを初期状態に戻す
  if (editingTaskId !== null) {
    editingTaskId = null;
    resetAddForm();
  }
}

// ===== 課題編集モーダルを開く =====
function openEditModal(id) {
  if (String(id).startsWith('temp-')) {
    alert('保存中です。少し待ってからもう一度お試しください。');
    return;
  }
  const task = findTask(id);
  if (!task) return;

  formMode = task.mode;
  resetAddForm();
  editingTaskId = task.id;

  document.getElementById('add-modal-title').textContent = '課題を編集';
  document.getElementById('btn-add').textContent = '保存する';

  document.getElementById('input-title').value    = task.title || '';
  document.getElementById('input-subject').value  = task.subject || '';
  document.getElementById('input-deadline').value = task.deadline || '';
  updateDeadlineHint();
  document.getElementById('input-priority').value = task.priority || '中';

  if (task.start_time) {
    setSelectValue('input-start-hour',   task.start_time.slice(0, 2));
    setSelectValue('input-start-minute', task.start_time.slice(3, 5));
  }
  if (task.end_time) {
    setSelectValue('input-end-hour',   task.end_time.slice(0, 2));
    setSelectValue('input-end-minute', task.end_time.slice(3, 5));
  }
  // 開始時刻があって終了時刻がない課題（1day・1month）は「終了未定」にチェックを入れる
  if ((task.mode === 'day' || task.mode === 'month') && task.start_time && !task.end_time) {
    document.getElementById('input-end-time-unknown').checked = true;
    toggleEndTimeInput();
  }
  renderSubjectChips();

  document.getElementById('add-modal-overlay').style.display = 'flex';
}

// ===== モーダルの外側（黒い背景部分）をクリックしたら閉じる =====
function closeAddModalIfOverlay(event) {
  if (event.target.id === 'add-modal-overlay') {
    closeAddModal();
  }
}

// ===== 今週の予定：開閉トグル =====
function toggleSchedule() {
  const body = document.getElementById('schedule-body');
  const icon = document.getElementById('schedule-toggle-icon');
  if (body.style.display === 'none') {
    body.style.display = 'block';
    icon.textContent = '▼';
  } else {
    body.style.display = 'none';
    icon.textContent = '▶';
  }
}

// ===== 今週の予定を保存する（Supabaseに保存） =====
async function saveSchedule() {
  schedule = {
    mon:       document.getElementById('schedule-mon').value,
    tue:       document.getElementById('schedule-tue').value,
    wed:       document.getElementById('schedule-wed').value,
    thu:       document.getElementById('schedule-thu').value,
    fri:       document.getElementById('schedule-fri').value,
    sat:       document.getElementById('schedule-sat').value,
    sun:       document.getElementById('schedule-sun').value,
    condition: document.getElementById('schedule-condition').value,
  };

  try {
    const { data: { session } } = await supabaseClient.auth.getSession();

    await fetch('/api/save-schedule', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${session.access_token}`
      },
      body: JSON.stringify(schedule)
    });

    alert('予定を保存しました！');
  } catch (err) {
    alert('予定の保存に失敗しました。');
  }
}

// ===== 保存済みの予定をSupabaseから取得して入力欄に反映する =====
async function loadSchedule() {
  try {
    const { data: { session } } = await supabaseClient.auth.getSession();

    const response = await fetch('/api/get-schedule', {
      headers: {
        'Authorization': `Bearer ${session.access_token}`
      }
    });
    schedule = await response.json();
  } catch (err) {
    schedule = {};
  }

  const fields = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun', 'condition'];
  fields.forEach(key => {
    const el = document.getElementById(`schedule-${key}`);
    if (el && schedule[key]) el.value = schedule[key];
  });
}

// ===== AIアドバイスを取得する =====
async function getAIAdvice() {
  const undoneTasks = getWeekTasks().filter(t => !t.done);   // 表示中の週の未完了課題

  if (undoneTasks.length === 0) {
    alert('この週の未完了の課題がありません！');
    return;
  }

  const btn = document.querySelector('.btn-ai');
  btn.textContent = '⏳ AIが考え中...';
  btn.disabled = true;

  const resultEl = document.getElementById('ai-result');
  resultEl.style.display = 'block';
  resultEl.innerHTML = '<p class="ai-loading">AIが分析しています。少しお待ちください...</p>';

  const taskList = undoneTasks.map(t =>
    `・${t.title}（カテゴリ：${t.subject || 'なし'}、締切：${getTaskDate(t) || '未設定'}、優先度：${t.priority}）`
  ).join('\n');

  const scheduleText = `
月曜：${schedule.mon || '未入力'}
火曜：${schedule.tue || '未入力'}
水曜：${schedule.wed || '未入力'}
木曜：${schedule.thu || '未入力'}
金曜：${schedule.fri || '未入力'}
土曜：${schedule.sat || '未入力'}
日曜：${schedule.sun || '未入力'}
体調・状況：${schedule.condition || '未入力'}
  `.trim();

  const prompt = `
あなたは大学生の課題管理をサポートするAIアシスタントです。
以下の情報をもとに、この1週間（${getWeekRange(selectedDate).start}〜${getWeekRange(selectedDate).end}）の効率的な課題スケジュールを提案してください。

【未完了の課題】
${taskList}

【今週の予定】
${scheduleText}

以下の点を考慮してアドバイスしてください：
- 締切が近いものを優先する
- 疲れやすい日は軽めのタスクを割り当てる
- 空き時間が多い日に重いタスクを入れる
- 具体的に「何曜日にどの課題をやるか」を提案する
- 日本語で、箇条書きでわかりやすく回答する
  `.trim();

    try {
      const { data: { session } } = await supabaseClient.auth.getSession();
      const response = await fetch('/api/ai-advice', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({ prompt })
      });

    const data = await response.json();

    if (!response.ok || !data.text) {
      throw new Error(data.error || 'AIから応答を取得できませんでした');
    }

    resultEl.innerHTML = `
      <div class="ai-answer">
        <h3>🤖 AIからのアドバイス</h3>
        <div class="ai-text">${data.text.replace(/\n/g, '<br>')}</div>
      </div>
    `;
  } catch (err) {
    resultEl.innerHTML = '<p class="ai-error">エラーが発生しました。もう一度試してみてください。</p>';
  }

  btn.textContent = '✨ AIにアドバイスをもらう';
  btn.disabled = false;
}

// ===== タスクを追加する（Supabaseに保存） =====
async function addTask() {
  const titleInput = document.getElementById('input-title');
  const title = titleInput.value.trim();

  if (title === '') {
    alert('課題名を入力してください。');
    titleInput.focus();
    return;
  }

    const taskMode = formMode || currentMode;

  const subject  = document.getElementById('input-subject').value.trim();
  const deadline = (taskMode === 'week' || taskMode === 'month')
    ? document.getElementById('input-deadline').value : '';
  const priority = document.getElementById('input-priority').value;

  if (taskMode === 'month' && !deadline) {
    alert('日付を選んでください。');
    return;
  }

  const startHour   = document.getElementById('input-start-hour').value;
  const startMinute = document.getElementById('input-start-minute').value;
  const hasTime = (taskMode === 'day' || taskMode === 'month');   // 時刻を持つのは1dayと1month
  const startTime = (hasTime && startHour) ? `${startHour}:${startMinute}` : null;

  const endTimeUnknown = document.getElementById('input-end-time-unknown').checked;
  const endHour   = document.getElementById('input-end-hour').value;
  const endMinute = document.getElementById('input-end-minute').value;
  const endTime = (hasTime && startHour && !endTimeUnknown && endHour) ? `${endHour}:${endMinute}` : null;

  // 追加・編集で共通の項目
  const fields = {
    title:      title,
    subject:    subject || null,
    deadline:   deadline || null,
    priority:   priority,
    start_time: startTime,
    end_time:   endTime
  };

  // ===== 編集の保存 =====
  if (editingTaskId !== null) {
    const id = editingTaskId;
    const task = findTask(id);

    if (!task) {
      closeAddModal();
      return;
    }

    // サーバーへの保存がまだ終わっていない課題は、編集できない
    if (String(id).startsWith('temp-')) {
      alert('保存中です。少し待ってからもう一度お試しください。');
      return;
    }

    const backup = { ...task };

    // ① 先に画面側だけ更新する
    Object.assign(task, fields);
    closeAddModal();   // 編集モードを終了して、フォームも初期状態に戻る
    renderTasks();

    // ② 裏側でサーバーに保存する
    try {
      const { data: { session } } = await supabaseClient.auth.getSession();

      const response = await fetch('/api/update-task', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({ id: task.id, ...fields })
      });

      if (!response.ok) {
        Object.assign(task, backup);
        renderTasks();
        alert('課題の更新に失敗しました。');
      }
    } catch (err) {
      Object.assign(task, backup);
      renderTasks();
      alert('課題の更新に失敗しました。');
    }
    return;
  }

  // ===== 新規追加 =====
  const newTask = {
    ...fields,
    done: false,
    mode: taskMode
  };

  // ① 先に画面側だけ更新する（サーバーの返事を待たない）
  const tempId = 'temp-' + Date.now();
  tasks.push({ ...newTask, id: tempId });
  renderTasks();

  // ② フォームを初期状態に戻して、モーダルを閉じる
  resetAddForm();
  closeAddModal();

  // ③ 裏側でサーバーに保存する
  try {
    const { data: { session } } = await supabaseClient.auth.getSession();

    const response = await fetch('/api/save-task', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${session.access_token}`
      },
      body: JSON.stringify(newTask)
    });

    if (!response.ok) {
      tasks = tasks.filter(t => t.id !== tempId);
      renderTasks();
      alert('課題の追加に失敗しました。');
      return;
    }

    const data = await response.json();
    const savedTask = Array.isArray(data) ? data[0] : data;

    // 仮のタスクを、サーバーから返ってきた本物のタスクに置き換える
    const idx = tasks.findIndex(t => t.id === tempId);
    if (idx !== -1) tasks[idx] = savedTask;
    renderTasks();
  } catch (err) {
    tasks = tasks.filter(t => t.id !== tempId);
    renderTasks();
    alert('課題の追加に失敗しました。');
  }
}

// ===== タスクを完了/未完了に切り替える =====
async function toggleDone(id) {
  if (String(id).startsWith('temp-')) {
    alert('保存中です。少し待ってからもう一度お試しください。');
    return;
  }
  const task = findTask(id);
  if (!task) return;

  const newDoneState = !task.done;

  // ① 先に画面側だけ更新する
  task.done = newDoneState;
  renderTasks();

  // ② 裏側でサーバーに保存する
  try {
    const { data: { session } } = await supabaseClient.auth.getSession();

    const response = await fetch('/api/update-task', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${session.access_token}`
      },
      body: JSON.stringify({ id: task.id, done: newDoneState })
    });

    if (!response.ok) {
      task.done = !newDoneState;
      renderTasks();
      alert('更新に失敗しました。');
    }
  } catch (err) {
    task.done = !newDoneState;
    renderTasks();
    alert('更新に失敗しました。');
  }
}

// ===== タスクを削除する =====
async function deleteTask(id) {
  if (String(id).startsWith('temp-')) {
    alert('保存中です。少し待ってからもう一度お試しください。');
    return;
  }
  const target = findTask(id);
  if (!target) return;
  if (!confirm('この課題を削除しますか？')) return;

  // ① 先に画面側だけ削除する
  const backupTasks = [...tasks];
  tasks = tasks.filter(t => String(t.id) !== String(id));
  renderTasks();

  // ② 裏側でサーバーに削除を依頼する
  try {
    const { data: { session } } = await supabaseClient.auth.getSession();

    const response = await fetch('/api/delete-task', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${session.access_token}`
      },
      body: JSON.stringify({ id: target.id })
    });

    if (!response.ok) {
      tasks = backupTasks;
      renderTasks();
      alert('削除に失敗しました。');
    }
  } catch (err) {
    tasks = backupTasks;
    renderTasks();
    alert('削除に失敗しました。');
  }
}

// ===== 完了済みタスクをまとめて削除する =====
async function clearDoneTasks(mode) {
  const selected = (mode === 'day') ? currentCategoryDay : currentCategory;
  // 1dayは、画面に出ている課題（今日の1monthの課題を含む）と同じ範囲を対象にする
  const pool = (mode === 'day') ? getDayViewTasks()
             : (mode === 'week') ? getWeekTasks()    // 週表示：表示中の週の課題
             : tasks.filter(t => t.mode === mode);
  const doneTasks = pool.filter(t =>
    t.done && (selected === null || getCategory(t) === selected)
  );

  if (doneTasks.length === 0) return;
  const note = (mode === 'day' && doneTasks.some(t => t.mode === 'month'))
    ? '\n（今日の1monthの課題も含みます）' : '';
  if (!confirm(`完了済みの${doneTasks.length}件を削除しますか？${note}`)) return;

  try {
    const { data: { session } } = await supabaseClient.auth.getSession();

    await Promise.all(doneTasks.map(task =>
      fetch('/api/delete-task', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({ id: task.id })
      })
    ));

    await fetchTasks();
  } catch (err) {
    alert('削除に失敗しました。');
  }
}

// ===== フィルタリング =====
function filterBySubject(filter, clickedBtn) {
  currentFilter = filter;
  document.querySelectorAll('.tab').forEach(btn => btn.classList.remove('active'));
  clickedBtn.classList.add('active');
  renderTasks();
}

// ===== 締切が間近かどうか判定（3日以内） =====
function isUrgent(deadlineStr) {
  if (!deadlineStr) return false;
  const today    = new Date();
  today.setHours(0, 0, 0, 0);
  const deadline = new Date(deadlineStr);
  const diffDays = Math.ceil((deadline - today) / (1000 * 60 * 60 * 24));
  return diffDays >= 0 && diffDays <= 3;
}

// ===== 締切日を読みやすい形式に変換 =====
function formatDeadline(deadlineStr) {
  if (!deadlineStr) return '';
  const deadline = new Date(deadlineStr);
  const month    = deadline.getMonth() + 1;
  const day      = deadline.getDate();

  const today    = new Date();
  today.setHours(0, 0, 0, 0);
  const diffDays = Math.ceil((deadline - today) / (1000 * 60 * 60 * 24));

  let suffix = '';
  if      (diffDays < 0)   suffix = '（期限切れ）';
  else if (diffDays === 0) suffix = '（今日！）';
  else if (diffDays === 1) suffix = '（明日）';
  else if (diffDays <= 3)  suffix = `（あと${diffDays}日）`;

  return `${month}/${day}${suffix}`;
}

// ===== 統計を更新する =====
function updateStats() {
  const modeTasks = (currentMode === 'month')
    ? (monthView === 'week' ? getWeekTasks() : getMonthTasks())
    : tasks.filter(t => t.mode === currentMode);
  const undone = modeTasks.filter(t => !t.done).length;
  const done   = modeTasks.filter(t => t.done).length;

  document.getElementById('stat-total').textContent = undone;
  document.getElementById('stat-done').textContent  = done;

  const card  = document.getElementById('stat-urgent-card');
  const num   = document.getElementById('stat-urgent');
  const label = document.getElementById('stat-urgent-label');

  if (currentMode === 'day' || currentMode === 'month') {
    // 1dayモード：完了率
    const total = modeTasks.length;
    num.textContent   = total === 0 ? '—' : `${Math.round((done / total) * 100)}%`;
    label.textContent = '完了率';
    card.classList.remove('warn');
  } else {
    // 1weekモード：締切間近（従来どおり）
    num.textContent   = modeTasks.filter(t => !t.done && isUrgent(t.deadline)).length;
    label.textContent = '締切間近';
    card.classList.add('warn');
  }
}

// ===== タスク一覧を描画する =====
function renderTasks() {
  updateStats();
  if (currentMode === 'month') {
    if (monthView === 'week') renderWeekList();
    else renderMonthView();
  }
  renderTodayView();
}

// ===== 週表示：選択日を含む週（日〜土）の範囲と課題 =====
function getWeekRange(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const base  = new Date(y, m - 1, d);
  const start = new Date(y, m - 1, d - base.getDay());
  const end   = new Date(y, m - 1, d - base.getDay() + 6);
  return { start: toDateStr(start), end: toDateStr(end) };
}

function getWeekTasks() {
  if (!selectedDate) return [];
  const r = getWeekRange(selectedDate);
  return tasks.filter(t => {
    const d = getTaskDate(t);
    return d && d >= r.start && d <= r.end;
  });
}

// ===== 月／週の表示を切り替える =====
function setMonthView(view) {
  monthView = (view === 'week') ? 'week' : 'month';
  applyMonthView();
  renderTasks();
}

function applyMonthView() {
  const isWeek = (monthView === 'week');
  document.getElementById('month-cal').style.display      = isWeek ? 'none' : 'block';
  document.getElementById('month-day-wrap').style.display = isWeek ? 'none' : 'block';
  document.getElementById('month-view-week').style.display  = isWeek ? 'block' : 'none';
  document.getElementById('view-btn-month').classList.toggle('active', !isWeek);
  document.getElementById('view-btn-week').classList.toggle('active', isWeek);
  document.getElementById('btn-go-today').textContent = isWeek ? '今週' : '今月';
}

// ===== 週表示の課題一覧を描画する =====
function renderWeekList() {
  if (!selectedDate) return;

  const range = getWeekRange(selectedDate);
  const weekdays = ['日', '月', '火', '水', '木', '金', '土'];
  const fmt = ds => {
    const dt = new Date(ds + 'T00:00:00');
    return `${dt.getMonth() + 1}/${dt.getDate()}（${weekdays[dt.getDay()]}）`;
  };
  document.getElementById('month-title').textContent = `${fmt(range.start)}〜${fmt(range.end)}`;

  const list     = document.getElementById('task-list');
  const emptyMsg = document.getElementById('empty-msg');

  const weekTasks = getWeekTasks();
  const hasWeekDone = weekTasks.some(t => t.done);
  document.getElementById('btn-clear-done-week').style.display = hasWeekDone ? 'inline-block' : 'none';

  let filtered;
  if      (currentFilter === 'すべて')   filtered = weekTasks;
  else if (currentFilter === '未完了')   filtered = weekTasks.filter(t => !t.done);
  else if (currentFilter === '完了済み') filtered = weekTasks.filter(t => t.done);
  else                                   filtered = weekTasks;

  currentCategory = renderCategoryTabs('category-tabs', weekTasks, filtered, currentCategory, selectCategory);
  const visible = (currentCategory === null)
    ? filtered
    : filtered.filter(t => getCategory(t) === currentCategory);

  const MODE_LABEL = { day: '日', week: '週' };
  const PRIORITY_ORDER = { '高': 0, '中': 1, '低': 2 };
  const timeOf = t => ((t.mode === 'day' || t.mode === 'month') && t.start_time) ? formatTime(t.start_time) : '';

  // 未完了を先に、日付順、同じ日は時刻あり（時刻順）→ 時刻なし（優先度順）
  const sorted = [...visible].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    const ad = getTaskDate(a), bd = getTaskDate(b);
    if (ad !== bd) return ad < bd ? -1 : 1;
    const at = timeOf(a), bt = timeOf(b);
    if (at && bt) {
      if (at !== bt) return at < bt ? -1 : 1;
    } else if (at || bt) {
      return at ? -1 : 1;
    }
    return (PRIORITY_ORDER[a.priority] ?? 1) - (PRIORITY_ORDER[b.priority] ?? 1);
  });

  list.innerHTML = '';

  if (sorted.length === 0) {
    emptyMsg.style.display = 'block';
    return;
  }
  emptyMsg.style.display = 'none';

  sorted.forEach(task => {
    const date = getTaskDate(task);
    const card = document.createElement('div');
    card.className = `task-card${task.done ? ' is-done' : ''}`;

    const deadlineClass = isUrgent(date) && !task.done ? 'deadline is-urgent' : 'deadline';
    let timeText = '';
    if (timeOf(task)) {
      timeText = timeOf(task) + (task.end_time ? ` 〜 ${formatTime(task.end_time)}` : '');
    }
    const badge = MODE_LABEL[task.mode]
      ? `<span class="mode-badge mode-${task.mode}">${MODE_LABEL[task.mode]}</span>` : '';

    card.innerHTML = `
      <button
        class="check-btn${task.done ? ' checked' : ''}"
        onclick="toggleDone('${task.id}')"
        title="${task.done ? '未完了に戻す' : '完了にする'}"
      >${task.done ? '✓' : ''}</button>

      <div class="task-info">
        <div class="task-title">${escapeHtml(task.title)}</div>
        <div class="task-meta">
          ${badge}
          ${date ? `<span class="${deadlineClass}">📅 ${formatDeadline(date)}</span>` : ''}
          ${timeText ? `<span class="deadline">🕐 ${timeText}</span>` : ''}
          ${task.subject ? `<span class="badge">${escapeHtml(task.subject)}</span>` : ''}
          <span class="priority priority-${task.priority}">${task.priority}</span>
        </div>
      </div>

      <button class="edit-btn" onclick="openEditModal('${task.id}')" title="編集">✏️</button>
      <button class="delete-btn" onclick="deleteTask('${task.id}')" title="削除">🗑</button>
    `;

    list.appendChild(card);
  });
}


// ===== 重なっているタスクをグループ化し、列を割り当てる =====
function layoutTimedTasks(items) {
  items.sort((a, b) => a.start - b.start);

  // 重なっているタスク同士を1つの「クラスター」にまとめる
  const clusters = [];
  let cluster = [];
  let clusterEnd = -1;

  items.forEach(item => {
    if (cluster.length === 0 || item.start < clusterEnd) {
      cluster.push(item);
      clusterEnd = Math.max(clusterEnd, item.end);
    } else {
      clusters.push(cluster);
      cluster = [item];
      clusterEnd = item.end;
    }
  });
  if (cluster.length) clusters.push(cluster);

  // クラスターごとに、何列に分けるか・どの列に置くかを決める
  const positioned = [];
  clusters.forEach(cluster => {
    const columns = []; // 各列の「最後のタスクの終了時刻」を記録
    cluster.forEach(item => {
      let placed = false;
      for (let c = 0; c < columns.length; c++) {
        if (columns[c] <= item.start) {
          columns[c] = item.end;
          item.col = c;
          placed = true;
          break;
        }
      }
      if (!placed) {
        item.col = columns.length;
        columns.push(item.end);
      }
    });
    const totalCols = columns.length;
    cluster.forEach(item => positioned.push({ ...item, totalCols }));
  });

  return positioned;
}

// ===== 今日のタスク：開閉トグル =====
function toggleTodayView() {
  const body = document.getElementById('today-body');
  const icon = document.getElementById('today-toggle-icon');
  if (body.style.display === 'none') {
    body.style.display = 'block';
    icon.textContent = '▼';
  } else {
    body.style.display = 'none';
    icon.textContent = '▶';
  }
}

// ===== 時刻を読みやすい形式に変換（例: 09:00） =====
function formatTime(timeStr) {
  if (!timeStr) return '';
  return timeStr.slice(0, 5); // "09:00:00" -> "09:00"
}

// ===== 1dayの画面に出す課題：1dayの課題 ＋ 今日が日付の1monthの課題 =====
function getDayViewTasks() {
  const todayStr = toDateStr(new Date());
  return tasks.filter(t => t.mode === 'day' || (t.mode === 'month' && t.deadline === todayStr));
}

// 1dayの画面で、1monthの課題だけに付ける「月」のバッジ
function monthBadge(task) {
  return task.mode === 'month' ? '<span class="mode-badge mode-month">月</span>' : '';
}

const HOUR_HEIGHT = 60; // 1時間あたりの高さ(px)

// ===== 時間軸の背景（0時〜24時の目盛り）を作る =====
function buildHourGrid() {
  const timeline = document.getElementById('today-timeline');
  timeline.innerHTML = '';

  for (let h = 0; h < 24; h++) {
    const row = document.createElement('div');
    row.className = 'hour-row';
    row.style.top = `${h * HOUR_HEIGHT}px`;
    row.innerHTML = `
      <span class="hour-label">${String(h).padStart(2, '0')}:00</span>
      <span class="hour-line"></span>
    `;
    timeline.appendChild(row);
  }
}

// ===== 現在時刻の赤い線を表示する =====
function renderCurrentTimeLine() {
  const timeline = document.getElementById('today-timeline');
  const now = new Date();
  const minutes = now.getHours() * 60 + now.getMinutes();
  const top = (minutes / 60) * HOUR_HEIGHT;

  const line = document.createElement('div');
  line.className = 'current-time-line';
  line.style.top = `${top}px`;
  timeline.appendChild(line);

  return top;
}

// ===== 今日のタスクビューを描画する =====
function renderTodayView() {
  // カテゴリ別タブ（1day）。選択中のカテゴリの課題だけを表示する
  const dayAll = getDayViewTasks();
  currentCategoryDay = renderCategoryTabs('day-category-tabs', dayAll, dayAll, currentCategoryDay, selectCategoryDay);
  const inCategory = t => currentCategoryDay === null || getCategory(t) === currentCategoryDay;

  const todayTasks = dayAll.filter(t => !t.done && inCategory(t));

  buildHourGrid();

  const timeline     = document.getElementById('today-timeline');
  const anytimeList  = document.getElementById('today-anytime-list');
  const emptyMsg     = document.getElementById('today-empty-msg');

  anytimeList.innerHTML = '';
  emptyMsg.style.display = todayTasks.length === 0 ? 'block' : 'none';

  const timed   = todayTasks.filter(t => t.start_time);
  const PRIORITY_ORDER = { '高': 0, '中': 1, '低': 2 };
  const anytime = todayTasks
    .filter(t => !t.start_time)
    .sort((a, b) => (PRIORITY_ORDER[a.priority] ?? 1) - (PRIORITY_ORDER[b.priority] ?? 1));

  // タスク配置用の専用レイヤーを作る（時間ラベルの右側の領域）
  const layer = document.createElement('div');
  layer.id = 'today-tasks-layer';
  layer.style.position = 'absolute';
  layer.style.top = '0';
  layer.style.left = '58px';
  layer.style.right = '8px';
  layer.style.bottom = '0';
  timeline.appendChild(layer);

  // 重なり計算のための下準備（開始・終了を分単位に変換）
  const itemsForLayout = timed.map(task => {
    const [h, m] = task.start_time.split(':').map(Number);
    const startMin = h * 60 + m;
    let endMin = startMin + 30; // 終了未定タスクは仮に30分とみなす（重なり判定のみに使用）
    if (task.end_time) {
      const [eh, em] = task.end_time.split(':').map(Number);
      const realEnd = eh * 60 + em;
      if (realEnd > startMin) endMin = realEnd;
    }
    return { task, start: startMin, end: endMin };
  });

  const laidOut = layoutTimedTasks(itemsForLayout);

  laidOut.forEach(({ task, start, totalCols, col }) => {
    const top = (start / 60) * HOUR_HEIGHT;

    let height = 44;
    let timeLabel = formatTime(task.start_time);
    let undeterminedTag = '';

    if (task.end_time) {
      const [eh, em] = task.end_time.split(':').map(Number);
      const durationMinutes = (eh * 60 + em) - start;
      if (durationMinutes > 0) {
        height = Math.max((durationMinutes / 60) * HOUR_HEIGHT, 30);
      }
      timeLabel = `${formatTime(task.start_time)} 〜 ${formatTime(task.end_time)}`;
    } else {
      undeterminedTag = '<span class="undetermined-tag">終了未定</span>';
    }

    const widthPercent = 100 / totalCols;
    const leftPercent  = col * widthPercent;

    const item = document.createElement('div');
    item.className = 'timeline-task';
    item.style.top    = `${top}px`;
    item.style.height = `${height}px`;
    item.style.left   = `${leftPercent}%`;
    item.style.width  = `calc(${widthPercent}% - 4px)`;
    item.innerHTML = `
      <button class="check-btn" onclick="toggleDone('${task.id}')" title="完了にする"></button>
      <div class="timeline-content">
        <span class="timeline-time">${timeLabel}</span>
        ${monthBadge(task)}<span class="task-title">${escapeHtml(task.title)}</span>
        ${task.subject ? `<span class="badge">${escapeHtml(task.subject)}</span>` : ''}
        ${undeterminedTag}
      </div>
      <button class="mini-edit-btn" onclick="openEditModal('${task.id}')" title="編集">✏️</button>
    `;
    layer.appendChild(item);
  });

  const nowTop = renderCurrentTimeLine();

  anytime.forEach(task => {
    const item = document.createElement('div');
    item.className = 'anytime-item';
        item.innerHTML = `
      <div class="task-info">
        ${monthBadge(task)}<span class="task-title">${escapeHtml(task.title)}</span>
        ${task.subject ? `<span class="badge">${escapeHtml(task.subject)}</span>` : ''}
      </div>
      <div class="anytime-actions">
        <button class="mini-edit-btn" onclick="openEditModal('${task.id}')" title="編集">✏️</button>
        <button class="check-btn" onclick="toggleDone('${task.id}')" title="完了にする"></button>
      </div>
    `;
    anytimeList.appendChild(item);
  });

  // 完了済みタスクを表示
  const doneTasks = dayAll.filter(t => t.done && inCategory(t));
  const doneList  = document.getElementById('today-done-list');
  const doneEmpty = document.getElementById('today-done-empty');

  doneList.innerHTML = '';
  doneEmpty.style.display = doneTasks.length === 0 ? 'block' : 'none';
  document.getElementById('btn-clear-done').style.display = doneTasks.length === 0 ? 'none' : 'inline-block';

  doneTasks.forEach(task => {
    const item = document.createElement('div');
    item.className = 'today-done-item';
    item.innerHTML = `
      <button class="check-btn checked" onclick="toggleDone('${task.id}')" title="未完了に戻す">✓</button>
      <div class="task-info">
        ${monthBadge(task)}<span class="task-title">${escapeHtml(task.title)}</span>
        ${task.subject ? `<span class="badge">${escapeHtml(task.subject)}</span>` : ''}
      </div>
      <button class="delete-btn" onclick="deleteTask('${task.id}')" title="削除">🗑</button>
    `;
    doneList.appendChild(item);
  });

  // 現在時刻の少し上まで自動スクロール
  timeline.scrollTop = Math.max(0, nowTop - 100);
}

// ============================================================
// 1month モード
// ============================================================
let monthCursor  = null;   // 表示中の月の1日（Date）
let selectedDate = null;   // 選択中の日付（'YYYY-MM-DD'）
let formMode     = null;   // 追加・編集中の課題のモード
let monthView    = 'month'; // 1monthの表示形式：'month'（カレンダー）または 'week'（週）

// ローカル時間で 'YYYY-MM-DD' にする（toISOStringはUTCになり1日ずれるので使わない）
function toDateStr(d) {
  const y   = d.getFullYear();
  const m   = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// カレンダー上で、その課題を置く日付（なければnull）
//   1day  : 作成日  /  1month（旧1weekを含む） : deadline
function getTaskDate(task) {
  if (task.mode === 'day') {
    return task.created_at ? toDateStr(new Date(task.created_at)) : null;
  }
  return task.deadline || null;
}

// 表示中の月に属する課題
function getMonthTasks() {
  if (!monthCursor) return [];
  const prefix = toDateStr(monthCursor).slice(0, 7);  // 'YYYY-MM'
  return tasks.filter(t => {
    const d = getTaskDate(t);
    return d && d.startsWith(prefix);
  });
}

function changeMonth(delta) {
  // 週表示のときは、1週間ずつ移動する
  if (monthView === 'week') {
    const [y, m, d] = selectedDate.split('-').map(Number);
    const moved = new Date(y, m - 1, d + 7 * delta);
    const movedStr = toDateStr(moved);
    const todayStr = toDateStr(new Date());
    const r = getWeekRange(movedStr);
    // 今日を含む週に戻ったときは、今日を選択する
    selectedDate = (todayStr >= r.start && todayStr <= r.end) ? todayStr : movedStr;
    const sel = new Date(selectedDate + 'T00:00:00');
    monthCursor = new Date(sel.getFullYear(), sel.getMonth(), 1);
    renderTasks();
    return;
  }
  monthCursor = new Date(monthCursor.getFullYear(), monthCursor.getMonth() + delta, 1);
  const now = new Date();
  const isThisMonth = monthCursor.getFullYear() === now.getFullYear()
                   && monthCursor.getMonth() === now.getMonth();
  selectedDate = toDateStr(isThisMonth ? now : monthCursor);
  renderTasks();
}

function goToToday() {
  const now = new Date();
  monthCursor  = new Date(now.getFullYear(), now.getMonth(), 1);
  selectedDate = toDateStr(now);
  renderTasks();
}

function selectDate(dateStr) {
  selectedDate = dateStr;
  renderMonthView();
}

// 月のグリッドと、選択日の一覧を描画する
function renderMonthView() {
  if (!monthCursor) return;

  const y = monthCursor.getFullYear();
  const m = monthCursor.getMonth();
  document.getElementById('month-title').textContent = `${y}年${m + 1}月`;

  // 日付ごとに課題をまとめる
  const byDate = {};
  tasks.forEach(t => {
    const d = getTaskDate(t);
    if (!d) return;
    (byDate[d] = byDate[d] || []).push(t);
  });

  const grid = document.getElementById('month-grid');
  grid.innerHTML = '';

  const todayStr    = toDateStr(new Date());
  const firstDow    = new Date(y, m, 1).getDay();     // 0=日曜
  const daysInMonth = new Date(y, m + 1, 0).getDate();

  for (let i = 0; i < firstDow; i++) {
    const blank = document.createElement('div');
    blank.className = 'month-cell is-blank';
    grid.appendChild(blank);
  }

  const PRIORITY_ORDER = { '高': 0, '中': 1, '低': 2 };
  const MAX_CHIPS = 2;   // 1マスに表示するタスク名の最大数

  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = toDateStr(new Date(y, m, d));
    const items   = byDate[dateStr] || [];

    // 未完了を優先度順に、完了済みは後ろに並べる
    const sortedItems = [...items].sort((a, b) => {
      if (a.done !== b.done) return a.done ? 1 : -1;
      return (PRIORITY_ORDER[a.priority] ?? 1) - (PRIORITY_ORDER[b.priority] ?? 1);
    });

    const chipsHtml = sortedItems.slice(0, MAX_CHIPS).map(t =>
      `<span class="month-chip mode-${t.mode}${t.done ? ' is-done' : ''}">${escapeHtml(t.title)}</span>`
    ).join('');
    const moreHtml = sortedItems.length > MAX_CHIPS
      ? `<span class="month-more">+${sortedItems.length - MAX_CHIPS}</span>`
      : '';

    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = 'month-cell'
      + (dateStr === todayStr ? ' is-today' : '')
      + (dateStr === selectedDate ? ' is-selected' : '');
    cell.innerHTML = `<span class="month-day">${d}</span>${chipsHtml}${moreHtml}`;
    cell.addEventListener('click', () => selectDate(dateStr));
    grid.appendChild(cell);
  }

  renderMonthDayList(byDate[selectedDate] || []);

  // 表示中の月に完了済みがあるときだけ、まとめて削除ボタンを表示する
  const hasDone = getMonthTasks().some(t => t.done);
  document.getElementById('btn-clear-done-month').style.display = hasDone ? 'inline-block' : 'none';
}

// 選択日のタスク一覧を描画する
function renderMonthDayList(items) {
  const title = document.getElementById('month-day-title');
  const list  = document.getElementById('month-day-list');
  const empty = document.getElementById('month-day-empty');

  list.innerHTML = '';
  if (!selectedDate) {
    title.textContent = '';
    empty.style.display = 'none';
    return;
  }

  const dt = new Date(selectedDate + 'T00:00:00');
  const weekdays = ['日', '月', '火', '水', '木', '金', '土'];
  title.textContent = `${dt.getMonth() + 1}月${dt.getDate()}日（${weekdays[dt.getDay()]}）`;
  empty.style.display = items.length === 0 ? 'block' : 'none';

  const MODE_LABEL = { day: '日', week: '週', month: '月' };
  const PRIORITY_ORDER = { '高': 0, '中': 1, '低': 2 };

  // その課題の開始時刻（1dayと1monthだけが時刻を持つ。なければ空文字）
  const timeOf = t => ((t.mode === 'day' || t.mode === 'month') && t.start_time) ? formatTime(t.start_time) : '';

  // 未完了を先に、時刻ありを時刻順に、時刻なしは優先度順に並べる
  const sorted = [...items].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    const at = timeOf(a), bt = timeOf(b);
    if (at && bt) {
      if (at !== bt) return at < bt ? -1 : 1;
    } else if (at || bt) {
      return at ? -1 : 1;
    }
    return (PRIORITY_ORDER[a.priority] ?? 1) - (PRIORITY_ORDER[b.priority] ?? 1);
  });

  sorted.forEach(task => {
    let timeText = '';
    if (timeOf(task)) {
      timeText = timeOf(task) + (task.end_time ? ` 〜 ${formatTime(task.end_time)}` : '');
    }

    const card = document.createElement('div');
    card.className = `task-card${task.done ? ' is-done' : ''}`;
    card.innerHTML = `
      <button
        class="check-btn${task.done ? ' checked' : ''}"
        onclick="toggleDone('${task.id}')"
        title="${task.done ? '未完了に戻す' : '完了にする'}"
      >${task.done ? '✓' : ''}</button>

      <div class="task-info">
        <div class="task-title">${escapeHtml(task.title)}</div>
        <div class="task-meta">
          <span class="mode-badge mode-${task.mode}">${MODE_LABEL[task.mode] || ''}</span>
          ${timeText ? `<span class="deadline">🕐 ${timeText}</span>` : ''}
          ${task.subject ? `<span class="badge">${escapeHtml(task.subject)}</span>` : ''}
          <span class="priority priority-${task.priority}">${task.priority}</span>
        </div>
      </div>

      <button class="edit-btn" onclick="openEditModal('${task.id}')" title="編集">✏️</button>
      <button class="delete-btn" onclick="deleteTask('${task.id}')" title="削除">🗑</button>
    `;
    list.appendChild(card);
  });
}

// 表示中の月の完了済みタスクをまとめて削除する
async function clearDoneMonth() {
  const doneTasks = getMonthTasks().filter(t => t.done && !String(t.id).startsWith('temp-'));
  if (doneTasks.length === 0) return;

  const month = monthCursor.getMonth() + 1;
  const hasOtherModes = doneTasks.some(t => t.mode !== 'month');
  const note = hasOtherModes ? '\n（1dayの完了済み課題も含みます）' : '';
  if (!confirm(`${month}月の完了済み${doneTasks.length}件を削除しますか？${note}`)) return;

  try {
    const { data: { session } } = await supabaseClient.auth.getSession();

    const results = await Promise.all(doneTasks.map(task =>
      fetch('/api/delete-task', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({ id: task.id })
      })
    ));

    if (results.some(r => !r.ok)) {
      alert('一部の削除に失敗しました。');
    }

    await fetchTasks();   // 最新の状態を取り直して、カレンダーも再描画する
  } catch (err) {
    alert('削除に失敗しました。');
  }
}

// ============================================================
// 通知（Web Push）
// ============================================================

// この端末・この画面で、通知が使えるか
function pushSupported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

// 公開キー（base64url）を、subscribe() が求める形式に変換する
function urlBase64ToUint8Array(base64) {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

const NOTIFY_UNSUPPORTED_MSG =
  'この画面では通知を使えません。\n\n' +
  'iPhoneの場合：Safariでこのページを開き、「共有」→「ホーム画面に追加」で追加して、' +
  'ホーム画面のアイコンから開いてください（iOS 16.4以上が必要です）。\n' +
  'LINE内のブラウザでは使えません。';

// 通知ボタンの表示を、今の状態に合わせる
async function refreshNotifyButton() {
  const btn     = document.getElementById('btn-notify');
  const testBtn = document.getElementById('btn-notify-test');
  if (!btn || !testBtn) return;

  testBtn.style.display = 'none';

  if (!pushSupported()) {
    btn.textContent = '🔔 通知について';
    return;
  }
  if (Notification.permission === 'denied') {
    btn.textContent = '🔕 通知はブロック中';
    return;
  }

  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      btn.textContent = '🔔 通知：オン';
      testBtn.style.display = '';
    } else {
      btn.textContent = '🔔 通知をオン';
    }
  } catch (err) {
    btn.textContent = '🔔 通知をオン';
  }
}

// 通知をオンにする（許可を求め、この端末をサーバーに登録する）
async function enableNotifications() {
  // 許可の確認は、タップの直後に呼ぶ必要がある（iPhoneの仕様）ため、最初に実行する
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    alert('通知が許可されませんでした。\n設定アプリの「通知」から、このアプリの通知を許可してください。');
    return;
  }

  const { data: { session } } = await supabaseClient.auth.getSession();

  const keyRes = await fetch('/api/push-public-key');
  if (!keyRes.ok) throw new Error('通知の設定がまだ完了していません');
  const { publicKey } = await keyRes.json();

  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey)
    });
  }

  const res = await fetch('/api/push-subscribe', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${session.access_token}`
    },
    body: JSON.stringify(sub.toJSON())
  });

  if (!res.ok) {
    await sub.unsubscribe();
    throw new Error('登録に失敗しました');
  }
}

// この端末の通知登録を削除する（サーバーと端末の両方）。失敗しても例外は出さない
async function removePushSubscription() {
  if (!pushSupported()) return;

  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return;

  try {
    const { data: { session } } = await supabaseClient.auth.getSession();
    if (session) {
      await fetch('/api/push-unsubscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({ endpoint: sub.endpoint })
      });
    }
  } catch (err) {
    // サーバーへの通知に失敗しても、端末側の解除は続ける
  }
  await sub.unsubscribe();
}

// 通知ボタン：オン・オフの切り替え
async function toggleNotifications() {
  if (!pushSupported()) {
    alert(NOTIFY_UNSUPPORTED_MSG);
    return;
  }

  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();

    if (sub) {
      if (!confirm('この端末の通知をオフにしますか？')) return;
      await removePushSubscription();
    } else {
      await enableNotifications();
    }
  } catch (err) {
    alert('通知の設定に失敗しました。\n' + (err.message || ''));
  }
  await refreshNotifyButton();
}

// テスト通知を送る
async function sendTestNotification() {
  const btn = document.getElementById('btn-notify-test');
  btn.disabled = true;

  try {
    const { data: { session } } = await supabaseClient.auth.getSession();
    const res = await fetch('/api/push-test', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${session.access_token}` }
    });
    const data = await res.json().catch(() => ({}));

    if (res.ok) {
      alert('テスト通知を送りました。数秒以内に届きます。');
    } else {
      alert('送信できませんでした。\n' + (data.error || `（状態：${res.status}）`));
    }
  } catch (err) {
    alert('送信に失敗しました。');
  }

  btn.disabled = false;
  await refreshNotifyButton();
}

// ===== XSS対策 =====
function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ===== Enterキーで課題追加 =====
document.addEventListener('DOMContentLoaded', function () {
  document.getElementById('input-title').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') addTask();
  });
  document.getElementById('input-subject').addEventListener('input', renderSubjectChips);
});