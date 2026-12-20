// 家計簿アプリのインラインJSをDOMスタブ上で実行して主要動線を検証する
// 実行: node test\smoke.test.js （全項目PASSしてからpushすること）
const fs = require('fs');
const assert = require('assert');

const html = fs.readFileSync(require('path').join(__dirname, '..', 'index.html'), 'utf8');
const appJs = /<script>([\s\S]*)<\/script>/.exec(html)[1];

// ---- スタブ ----
const lsData = {};
global.localStorage = {
  getItem: k => (k in lsData ? lsData[k] : null),
  setItem: (k, v) => { lsData[k] = String(v); },
  removeItem: k => { delete lsData[k]; },
};
const elements = {};
function makeEl(id) {
  return {
    id, innerHTML: '', value: '', style: {}, files: [], scrollTop: 0,
    addEventListener() {}, setAttribute() {},
    appendChild() {}, click() {}, remove() {},
    scrollIntoView(opts) { this.__siv = opts; global.__lastSiv = opts; },
  };
}
global.document = {
  getElementById: id => elements[id] || (elements[id] = makeEl(id)),
  createElement: tag => makeEl(tag),
  body: { appendChild() {} },
  addEventListener() {},
  hidden: false,
};
global.window = { scrollTo() {}, addEventListener() {} };
global.navigator = {};
global.location = { protocol: 'file:', hostname: '' };
global.confirm = () => true;
global.alert = msg => { global.__lastAlert = msg; };
global.URL = { createObjectURL: () => 'blob:x', revokeObjectURL() {} };
global.Blob = class { constructor(parts) { this.content = parts.join(''); } };
global.FileReader = class { readAsText() {} };

const bootstrap = `(function(){ 'use strict';\n` + appJs + `
;globalThis.__api = {
  get store() { return store; }, set store(v) { store = v; },
  state, go, render, setDate, setKind, selectCat, pad, padBack, saveEntry, openEntry, deleteEntry, cancelEdit,
  openPad, closePad, closePadSoft, decryptWithPin, applyPinToken,
  calSelect, chCalYm, chBudYm, chRep, setRepMode, setRepKind, setSetKind, setBonus, sumSplit, twoRowSumHtml,
  renameCat, reorderCats, addCat, addRec, toggleRec, delRec, normalize, cloudRestore,
  addStock, setStock, delStock, openRecEdit, cancelRecEdit, setRecDraft, clearRecDraftEnd, saveRecEdit,
  openBudgetEdit, closeBudgetEdit, chBudEditYm, setBudDraftTotal, setBudDraftCat, saveBudgetEdit, budgetForYm,
  applyRecurring, buildCsv, catsOf, inputCatsOf, sumBy, entriesOfYm, shiftYm, clampDateInYm, todayIso, cloudBackup, save, toggleLegacyView, ymInView, setSecOpening, fmtNumInput, numVal, secPending,
};})()`;
eval(bootstrap);
const A = globalThis.__api;
// 固定費の編集フォーム操作（開く→下書き変更→保存）
function editRec(id, patch) { A.openRecEdit(id); for (const [k, v] of Object.entries(patch)) A.setRecDraft(k, v); A.saveRecEdit(); }
function setRecPeriod(id, start, end) { editRec(id, { startDate: start, endDate: end }); }
const today = A.todayIso();
const ym = today.slice(0, 7);

// 1) 初期状態
assert.strictEqual(A.store.entries.length, 0, 'エントリ0件');
assert.strictEqual(A.catsOf('exp').length, 14, '支出カテゴリ14件（13＋証券口座へ入金）');
assert.strictEqual(A.catsOf('inc').length, 9, '収入カテゴリ9件（8＋証券口座から出金）');
assert(A.catsOf('exp').some(c => c.id === 'e_sec' && c.sec === 'in') && A.catsOf('inc').some(c => c.id === 'i_sec' && c.sec === 'out'), '証券口座の入金・出金カテゴリ（固定id）');
assert(A.catsOf('exp').some(c => c.name === 'ふるさと納税'), 'ふるさと納税あり');
assert(A.catsOf('inc').some(c => c.name === 'メルカリ'), 'メルカリあり');
console.log('OK 初期カテゴリ（支出14・収入9。証券口座の入金/出金を含む）');

// 2) 支出入力: 食費 ¥1,200
const food = A.catsOf('exp').find(c => c.name === '食費');
A.setKind('exp'); A.selectCat(food.id);
A.pad('1'); A.pad('2'); A.pad('0'); A.pad('0');
A.state.memo = 'スーパー';
A.saveEntry();
assert.strictEqual(A.store.entries.length, 1);
assert.deepStrictEqual(
  { catId: A.store.entries[0].catId, amount: A.store.entries[0].amount, memo: A.store.entries[0].memo, date: A.store.entries[0].date },
  { catId: food.id, amount: 1200, memo: 'スーパー', date: today });
assert.strictEqual(A.state.amount, '', '保存後クリア');
console.log('OK 支出入力（食費 ¥1,200 メモ付き）');

// 3) 収入入力: 給料 ¥280,000
const salary = A.catsOf('inc').find(c => c.name === '給料');
A.setKind('inc'); A.selectCat(salary.id);
'280000'.split('').forEach(d => A.pad(d));
A.saveEntry();
const msum = A.sumBy(A.entriesOfYm(ym));
assert.deepStrictEqual(msum, { exp: 1200, inc: 280000, net: 278800 }, '月間収支');
console.log('OK 収入入力と月間収支 (+278,800)');

// 4) 各タブ描画
for (const t of ['input', 'cal', 'budget', 'report', 'settings']) {
  A.go(t);
  assert(elements.main.innerHTML.length > 100, t + ' 画面描画');
}
console.log('OK 全タブ描画');

// 5) カレンダー: 今日のセルに支出・収入合計
A.go('cal');
assert(elements.main.innerHTML.includes('-1,200'), 'カレンダーに支出');
assert(elements.main.innerHTML.includes('+280,000'), 'カレンダーに収入');
console.log('OK カレンダーの日別合計表示');

// 6) カレンダー下部の月別明細（旧一覧タブ相当）
assert(elements.main.innerHTML.includes(`id="day-${today}"`), '日付アンカー');
assert(elements.main.innerHTML.includes('食費'), '明細にカテゴリ名');
assert(elements.main.innerHTML.includes('スーパー'), '明細にメモ');
assert(elements.main.innerHTML.includes('¥280,000'), '明細に金額');
A.calSelect(today); // スクロール呼び出しがエラーにならないこと
console.log('OK カレンダー下部の明細・日付タップ');

// 7) レポート: サマリカード+ドーナツ+割合
assert.strictEqual(A.state.repMode, 'year', 'レポートの初期値は年間');
A.go('report');
assert(elements.main.innerHTML.includes('<svg'), 'ドーナツSVG');
assert(elements.main.innerHTML.includes('100.0%'), '食費100%');
assert(elements.main.innerHTML.includes('収支'), '収支サマリカード');
assert(elements.main.innerHTML.includes('-¥1,200') || elements.main.innerHTML.includes('¥1,200'), '支出サマリ');
A.setRepKind('inc');
assert(elements.main.innerHTML.includes('給料'), '収入レポート');
A.setRepKind('exp');
console.log('OK レポート（サマリカード・支出/収入切替・割合）');

// 8) 予算: 編集ビューで食費 40,000 を設定
A.go('budget');
assert(elements.main.innerHTML.includes('予算を設定'), '予算を設定ボタン');
A.openBudgetEdit();
assert(elements.main.innerHTML.includes('予算設定'), '予算編集ビュー表示');
assert(elements.main.innerHTML.includes('食費'), '編集ビューにカテゴリ行');
A.setBudDraftCat(food.id, '40000');
A.saveBudgetEdit();
assert.strictEqual(A.budgetForYm(ym).cats[food.id], 40000, '保存反映');
assert.strictEqual(A.state.budEdit, null, '保存後は通常表示へ');
let budHtml = elements.main.innerHTML;
assert(budHtml.includes('予算合計'), '予算合計行');
assert(budHtml.includes('残り ¥38,800'), '食費の残り 40000-1200');
assert(budHtml.includes('予算 ¥40,000'), '予算表示');
assert(budHtml.includes('未設定'), '未設定カテゴリ表示');
// 超過ケース
A.openBudgetEdit(); A.setBudDraftCat(food.id, '1000'); A.saveBudgetEdit();
assert(elements.main.innerHTML.includes('残り -¥200'), '超過時はマイナス表示');
// 予算合計を手動設定するとカテゴリ合計より優先される
A.openBudgetEdit(); A.setBudDraftCat(food.id, '40000'); A.setBudDraftTotal('100000'); A.saveBudgetEdit();
assert(elements.main.innerHTML.includes('残り ¥98,800'), '手動の予算合計 100000-1200');
A.openBudgetEdit(); A.setBudDraftTotal(''); A.saveBudgetEdit();
assert(elements.main.innerHTML.includes('残り ¥38,800'), '合計を未設定に戻すとカテゴリ合計');
console.log('OK 予算（編集ビュー・合計・残り・未設定・超過・手動合計）');

// 8b) 月別予算: 保存した月から先へ引き継ぎ、過去の月の適用分は変わらない
const nextBudYm = A.shiftYm(ym, 1);
assert.strictEqual(A.budgetForYm(nextBudYm).cats[food.id], 40000, '翌月へ引き継ぎ');
assert.strictEqual(A.budgetForYm(A.shiftYm(ym, -6)).cats[food.id], 40000, '最初の設定より前の月にも適用');
A.chBudYm(1);
A.openBudgetEdit(); A.setBudDraftCat(food.id, '50000'); A.saveBudgetEdit();
assert.strictEqual(A.budgetForYm(nextBudYm).cats[food.id], 50000, '翌月から変更');
assert.strictEqual(A.budgetForYm(ym).cats[food.id], 40000, '当月は不変');
assert.strictEqual(A.budgetForYm(A.shiftYm(ym, 6)).cats[food.id], 50000, 'さらに先は最新の設定');
A.chBudYm(-1);
console.log('OK 月別予算の引き継ぎ');

// 9) 固定記帳: 住居費 ¥80,000 今月1日開始 → 今月分が即記帳される
const rent = A.catsOf('exp').find(c => c.name === '住居費');
elements.recCat = makeEl('recCat'); elements.recCat.value = rent.id;
elements.recAmount = makeEl('recAmount'); elements.recAmount.value = '80000';
elements.recStart = makeEl('recStart'); elements.recStart.value = ym + '-01';
elements.recEnd = makeEl('recEnd'); elements.recEnd.value = '';
elements.recMemo = makeEl('recMemo'); elements.recMemo.value = '家賃';
A.addRec();
const rentEntries = A.store.entries.filter(e => e.recId);
assert.strictEqual(rentEntries.length, 1, '今月分が自動記帳');
assert.strictEqual(rentEntries[0].date, ym + '-01');
assert.strictEqual(rentEntries[0].amount, 80000);
// 再適用しても重複しない
const before = A.store.entries.length;
A.applyRecurring();
assert.strictEqual(A.store.entries.length, before, '重複記帳なし');
console.log('OK 固定記帳（当月分の即時記帳・重複防止）');

// 10) 固定記帳: 今月まだ来ていない日の分も、月に入った時点で記帳日の日付で記帳する（来月分はしない）
const todayDay = Number(today.slice(8, 10));
if (todayDay < 28) {
  elements.recCat.value = rent.id;
  elements.recAmount.value = '5000';
  elements.recStart.value = `${ym}-${String(todayDay + 1).padStart(2, '0')}`;
  elements.recEnd.value = '';
  elements.recMemo.value = '未来日テスト';
  A.addRec();
  const fut = A.store.entries.filter(e => e.memo === '未来日テスト');
  assert.strictEqual(fut.length, 1, '今月の未到来日の分も記帳する');
  assert.strictEqual(fut[0].date, `${ym}-${String(todayDay + 1).padStart(2, '0')}`, '日付は記帳日（今日より後）');
  A.applyRecurring();
  assert.strictEqual(A.store.entries.filter(e => e.memo === '未来日テスト').length, 1, '重複記帳しない');
  assert(!A.store.entries.some(e => e.memo === '未来日テスト' && e.date.slice(0, 7) > ym), '来月分は記帳しない');
  A.delRec(A.store.recurring[A.store.recurring.length - 1].id);
  A.store.entries = A.store.entries.filter(e => e.memo !== '未来日テスト');
  console.log('OK 固定記帳（今月分は月に入った時点で記帳日の日付で記帳）');
} else {
  console.log('SKIP 未来日テスト（月末近く）');
}

// 11) 31日指定 → 月末にクランプ
assert.strictEqual(A.clampDateInYm('2026-02', 31), '2026-02-28', '2月は28日');
assert.strictEqual(A.clampDateInYm('2026-04', 31), '2026-04-30', '4月は30日');
console.log('OK 月末クランプ');

// 12) 編集・削除
const target = A.store.entries.find(e => e.memo === 'スーパー');
A.openEntry(target.id);
assert.strictEqual(A.state.amount, '1200', '編集プリフィル');
A.padBack(); A.padBack(); A.pad('5'); A.pad('0'); // 1200 → 12 → 1250
A.saveEntry();
assert.strictEqual(A.store.entries.find(e => e.id === target.id).amount, 1250, '金額更新');
assert.strictEqual(A.store.entries.filter(e => e.memo === 'スーパー').length, 1, '重複せず更新');
A.openEntry(target.id);
A.deleteEntry();
assert(!A.store.entries.some(e => e.id === target.id), '削除');
console.log('OK 記録の編集・削除');

// 13) CSV
const csv = A.buildCsv();
assert(csv.charCodeAt(0) === 0xFEFF, 'BOM付き');
assert(csv.includes('日付,種別,カテゴリ,金額,メモ'), 'ヘッダ');
assert(csv.includes(`${ym}-01,支出,住居費,80000,"家賃"`), '固定費行');
assert(csv.includes('収入,給料,280000'), '収入行');
console.log('OK CSVエクスポート内容');

// 14) カテゴリ管理: 追加・リネーム・非表示・並べ替え
elements.newCatName = makeEl('newCatName'); elements.newCatName.value = 'ペット';
elements.newCatIcon = makeEl('newCatIcon'); elements.newCatIcon.value = '🎮';
elements.newCatColor = makeEl('newCatColor'); elements.newCatColor.value = '#123456';
A.setSetKind('exp');
A.addCat();
assert(A.catsOf('exp', true).some(c => c.name === 'ペット'), 'カテゴリ追加');
const pet = A.catsOf('exp', true).find(c => c.name === 'ペット');
assert.strictEqual(pet.icon, '🎮', '選んだアイコン');
assert.strictEqual(pet.color, '#123456', '選んだ色');
A.renameCat(pet.id, 'ペット費');
assert.strictEqual(A.store.categories.find(c => c.id === pet.id).name, 'ペット費');
// 並び替え（ドラッグ&ドロップ確定時に呼ばれるreorderCats）
const incBefore = A.catsOf('inc', true).map(c => c.id);
const expCatsBefore = A.catsOf('exp', true).map(c => c.id);
const newOrder = [expCatsBefore[1], expCatsBefore[0], ...expCatsBefore.slice(2)];
A.reorderCats('exp', newOrder);
assert.deepStrictEqual(A.catsOf('exp', true).map(c => c.id), newOrder, '並べ替え反映');
assert.deepStrictEqual(A.catsOf('inc', true).map(c => c.id), incBefore, '収入側は不変');
// 不整合なids（欠け）は無視される
A.reorderCats('exp', newOrder.slice(1));
assert.deepStrictEqual(A.catsOf('exp', true).map(c => c.id), newOrder, '不正な並びは無視');
console.log('OK カテゴリ管理（追加・リネーム・アイコン/色・並べ替え）');

// 14b) 入力タブの表示/非表示（カテゴリ管理の2セクション。noInputフラグ）
const expIds2 = A.catsOf('exp', true).map(c => c.id);
A.reorderCats('exp', expIds2, [rent.id]); // 住居費を「入力タブで非表示」へ
assert(A.catsOf('exp').some(c => c.id === rent.id), 'カテゴリとしては残る');
assert(!A.inputCatsOf('exp').some(c => c.id === rent.id), '入力タブ対象から除外');
A.go('input');
assert(!elements.main.innerHTML.includes(`selectCat('${rent.id}')`), '入力タブのタイルに出ない');
A.go('settings');
const setHtml = elements.main.innerHTML;
assert(setHtml.includes('入力タブで表示'), 'セクション見出し（表示）');
assert(setHtml.includes('入力タブで非表示'), 'セクション見出し（非表示）');
assert(setHtml.includes(`value="${rent.id}"`), '固定費のカテゴリ選択肢には残る');
// 非表示カテゴリの既存記録も編集時はタイルが出る（固定費で記帳された記録の修正用）
const rentEntry2 = A.store.entries.find(e => e.recId);
A.openEntry(rentEntry2.id);
assert(elements.main.innerHTML.includes(`selectCat('${rent.id}')`), '編集中は非表示カテゴリもタイル表示');
A.cancelEdit();
// 予算編集ビューには出る
A.go('budget');
A.openBudgetEdit();
assert(elements.main.innerHTML.includes('住居費'), '予算編集ビューには出る');
A.closeBudgetEdit();
// 表示に戻せる
A.reorderCats('exp', expIds2, []);
assert(A.inputCatsOf('exp').some(c => c.id === rent.id), '表示に戻せる');
console.log('OK 入力タブの表示/非表示（noInput・編集時例外・固定費選択肢）');

// 15) 月ナビゲーション（カレンダー・予算）
A.go('cal');
A.chCalYm(-1);
assert(elements.main.innerHTML.includes(A.shiftYm(ym, -1).split('-')[0] + '年'), 'カレンダー前月表示');
A.chCalYm(1);
A.go('budget');
A.chBudYm(-1);
assert(elements.main.innerHTML.includes(A.shiftYm(ym, -1).split('-')[0] + '年'), '予算前月表示');
A.chBudYm(1);
console.log('OK 月ナビゲーション（カレンダー・予算）');

// 15a-1) 年間レポート
A.go('report');
A.setRepMode('year');
let yearHtml = elements.main.innerHTML;
assert(yearHtml.includes(ym.slice(0, 4) + '年'), '年見出し');
assert(yearHtml.includes('月別内訳'), '月別内訳テーブル');
assert(yearHtml.includes('合計'), '合計行');
assert(yearHtml.includes('<svg'), '年間ドーナツ');
A.chRep(-1);
// 通常モードは2026年以降のみ表示（2025年以前データ参照モード）。2026年中は前年へ行かない
const prevY = Math.max(Number(ym.slice(0, 4)) - 1, 2026);
assert(elements.main.innerHTML.includes(prevY + '年'), '前年へ移動（2026年より前へは行かない）');
if (prevY !== Number(ym.slice(0, 4))) A.chRep(1);
A.setRepMode('month');
assert(!elements.main.innerHTML.includes('月別内訳'), '月間モードに月別内訳は出ない');
assert(elements.main.innerHTML.includes('収支'), '月間モードのサマリカード');
console.log('OK 年間レポート（月別内訳・年送り・月間との切替）');

// 15a-2) 固定記帳の開始日〜終了日: 期間内だけ記帳される（過去開始は遡って記帳）
const beforeEnd = A.store.entries.length;
A.store.recurring.push({
  id: 'rEndTest', catId: A.catsOf('exp')[0].id, amount: 100, memo: '終了テスト',
  startDate: A.clampDateInYm(A.shiftYm(ym, -3), 1), endDate: A.clampDateInYm(A.shiftYm(ym, -2), 1), lastApplied: null,
});
A.applyRecurring();
const endTestEntries = A.store.entries.filter(e => e.memo === '終了テスト');
assert.strictEqual(endTestEntries.length, 2, '開始月〜終了月の2ヶ月分のみ記帳');
assert(endTestEntries.every(e => e.date.slice(0, 7) <= A.shiftYm(ym, -2)), '終了日以前のみ');
A.applyRecurring();
assert.strictEqual(A.store.entries.filter(e => e.memo === '終了テスト').length, 2, '再実行でも増えない');
A.store.recurring = A.store.recurring.filter(r => r.id !== 'rEndTest');
A.store.entries = A.store.entries.filter(e => e.memo !== '終了テスト');
lsData['kakeibo.v1'] = JSON.stringify(A.store); // テスト後始末を永続化にも反映
console.log('OK 固定記帳の開始日〜終了日');

// 15a-3) 入力タブ: フォーム型UI・テンキーの開閉・アイコン
A.go('input');
let inHtml = elements.main.innerHTML;
assert(inHtml.includes('支出を入力する'), '入力ボタン');
assert(inHtml.includes('cicon'), 'カテゴリタイルにアイコン');
assert(inHtml.includes('🍽️'), '食費アイコン');
assert(!elements.padhost.innerHTML.includes('padwrap'), '初期状態でテンキー非表示');
A.state.padOpen = true; A.render();
assert(elements.padhost.innerHTML.includes('padwrap'), '金額タップでテンキー表示（padhost側）');
assert(elements.padhost.innerHTML.includes('OK'), 'OKボタン');
A.state.padOpen = false; A.render();
assert(!elements.padhost.innerHTML.includes('padwrap'), '閉じると消える');
A.go('cal');
assert.strictEqual(elements.padhost.innerHTML, '', '他タブではテンキー領域が空');
A.go('input');
assert.strictEqual(A.catsOf('exp').find(c => c.name === '食費').icon, '🍽️', 'デフォルトアイコン補完');
console.log('OK 入力タブ（フォーム型・テンキー開閉・アイコン）');

// 15a-4) 入力タブ下部に当日の記録一覧を出さない（2026-07-07に表示を廃止）
A.go('input');
A.store.entries.push({ id: 'eNoList', date: A.state.date, catId: food.id, amount: 999, memo: '一覧非表示テスト' });
A.render();
assert(A.store.entries.some(e => e.date === A.state.date), '当日の記録は存在する');
assert(!elements.main.innerHTML.includes('entry-row'), '入力タブに明細行を出さない');
assert(!elements.main.innerHTML.includes('の記録'), '「◯◯の記録」見出しを出さない');
A.store.entries = A.store.entries.filter(e => e.id !== 'eNoList');
console.log('OK 入力タブに当日記録一覧を出さない');

// 15a-5) テンキーは金額欄フォーカス時のみ表示（他要素のタップ・フォーカスで閉じる）
A.go('input');
A.openPad();
assert(elements.padhost.innerHTML.includes('padwrap'), 'テンキー表示');
A.selectCat(food.id);
assert.strictEqual(elements.padhost.innerHTML, '', 'カテゴリ選択で閉じる');
A.openPad();
A.closePadSoft(); // メモ・日付欄のonfocusから呼ばれる（再描画なしでフォーカスを保つ）
assert.strictEqual(elements.padhost.innerHTML, '', 'フォーカス移動で閉じる');
assert.strictEqual(A.state.padOpen, false, 'padOpenも解除');
assert((elements.main.innerHTML.match(/onfocus="closePadSoft\(\)"/g) || []).length >= 2, 'メモ・日付欄にonfocusあり');
A.openPad();
A.setKind('inc');
assert.strictEqual(elements.padhost.innerHTML, '', '支出/収入切替で閉じる');
A.setKind('exp');
console.log('OK テンキーのフォーカス制御（金額欄以外で閉じる）');

// 15a-6) カレンダー: グリッド固定レイアウト＋ダブルタップで入力タブへ
A.go('cal');
assert.strictEqual(elements.main.className, 'calmode', 'カレンダーはmain固定モード');
assert(elements.main.innerHTML.includes('class="cal-fixed"'), 'グリッド固定部あり');
assert(elements.main.innerHTML.includes('class="cal-scroll"'), '明細スクロール部あり');
{
  const calHtml = elements.main.innerHTML;
  const fixedPart = calHtml.slice(0, calHtml.indexOf('cal-scroll'));
  assert(fixedPart.includes('<table class="cal">'), '固定部はカレンダーグリッドを含む');
  assert(!fixedPart.includes('splitsum'), '月まとめ（通常/ボーナス2行）は固定部に含めない');
  assert(calHtml.indexOf('splitsum') > calHtml.indexOf('cal-scroll'), '月まとめはスクロール側');
  // 「選択日サマリ」「この日に入力」導線は撤去済み（ダブルタップ入力に統一）
  assert(!calHtml.includes('選択日'), '選択日サマリ行を撤去');
  assert(!calHtml.includes('この日に入力'), 'この日に入力ボタンを撤去');
}
const selIso = ym + '-03';
A.calSelect(selIso);
assert.strictEqual(A.state.tab, 'cal', 'シングルタップでは移動しない');
assert.strictEqual(A.state.calSel, selIso, 'シングルタップで選択日が変わる');
const dblIso = ym + '-04';
A.calSelect(dblIso); A.calSelect(dblIso); // 400ms以内の2連タップ
assert.strictEqual(A.state.tab, 'input', 'ダブルタップで入力タブへ');
assert.strictEqual(A.state.date, dblIso, 'その日付がプリセットされる');
assert.strictEqual(elements.main.className, '', '入力タブではcalmode解除');
console.log('OK カレンダー固定グリッド・ダブルタップ');

// 15a-6c) 日選択はスクロール位置を維持し、対象日へ最小移動（block:'nearest'）で二段ジャンプしない
A.go('cal');
const calSc = document.getElementById('calScroll');
calSc.scrollTop = 500;                 // 例: 3日までスクロール済みの状態を模擬
global.__lastSiv = null;
A.calSelect(ym + '-02');               // 2日を選択（別日なのでダブルタップにならない）
assert.strictEqual(A.state.calSel, ym + '-02', '選択日が更新される');
assert.strictEqual(document.getElementById('calScroll').scrollTop, 500, 'スクロール位置が0にリセットされない');
assert(global.__lastSiv && global.__lastSiv.block === 'nearest', 'block:nearestで最小移動');
console.log('OK 日選択のスクロール維持（位置保持＋nearest）');

// 15b) 入力タブを離れたら初期化される
A.go('input');
A.setKind('inc');
A.selectCat(salary.id);
A.pad('5'); A.pad('0');
A.state.memo = '途中入力';
A.setDate('2026-01-15');
A.go('cal');
assert.strictEqual(A.state.amount, '', '金額クリア');
assert.strictEqual(A.state.selCat, null, 'カテゴリ選択クリア');
assert.strictEqual(A.state.memo, '', 'メモクリア');
assert.strictEqual(A.state.kind, 'exp', '支出に戻る');
assert.strictEqual(A.state.editId, null, '編集モード解除');
assert.strictEqual(A.state.date, A.todayIso(), '日付が今日に戻る');
console.log('OK 入力タブ離脱時の初期化');

// 16) 永続化: 再ロードで一致
const saved = JSON.parse(lsData['kakeibo.v1']);
assert.strictEqual(saved.entries.length, A.store.entries.length);
assert.strictEqual(saved.recurring.length, A.store.recurring.length);
eval(bootstrap.replace('__api', '__api2'));
assert.strictEqual(globalThis.__api2.store.entries.length, saved.entries.length, '再ロード一致');
console.log('OK 永続化・再ロード');

// 16b) 旧形式データの移行（固定費day/endYm→startDate/endDate、旧予算マップ→月別、アイコン補完）
const savedAll = lsData['kakeibo.v1'];
lsData['kakeibo.v1'] = JSON.stringify({
  version: 1,
  categories: [{ id: 'e0', name: '食費', kind: 'exp', color: '#2a78d6' }],
  entries: [{ id: 'x1', date: '2026-06-15', catId: 'e0', amount: 500, memo: '旧記録' }],
  budgets: { e0: 12345 },
  recurring: [{ id: 'r1', catId: 'e0', amount: 500, day: 28, memo: 'x', lastApplied: '2026-06', endYm: '2027-01' }],
});
eval(bootstrap.replace('__api', '__api3'));
const A3 = globalThis.__api3;
const mig = A3.store;
assert.strictEqual(mig.categories[0].icon, '🍽️', 'アイコン補完');
assert.strictEqual(mig.recurring[0].startDate, '2026-06-28', 'day/lastApplied→startDate');
assert.strictEqual(mig.recurring[0].endDate, '2027-01-28', 'endYm→endDate');
assert(!('endYm' in mig.recurring[0]), '旧フィールド削除');
assert.strictEqual(mig.recurring[0].day, 28, '旧dayは毎月の記帳日として引き継ぐ');
assert(Object.keys(mig.budgets).every(k => /^\d{4}-\d{2}$/.test(k)), '予算キーが月形式へ移行');
assert.strictEqual(A3.budgetForYm(A3.todayIso().slice(0, 7)).cats.e0, 12345, '旧予算額を引き継ぎ');
assert.strictEqual(A3.budgetForYm('2020-01').cats.e0, 12345, '過去の月にも適用');
assert.strictEqual(mig.entries[0].isBonus, false, '旧取引はisBonus未設定→false補完');
lsData['kakeibo.v1'] = savedAll;
console.log('OK 旧形式データの移行');

// 16c) ボーナス扱い: 入力・保存・通常/ボーナス別集計・括弧付きセル・レポート2ブロック・編集変更
// この時点の店舗の当月データ: 給料280,000(通常収入)・住居費80,000(通常支出/固定費)
A.go('input');
// トグルスイッチのDOM構造（input隠し＋.toggle描画）とラベル文言
{
  const h = elements.main.innerHTML;
  assert(h.includes('class="toggle-input"'), '隠しチェックボックス(toggle-input)');
  assert(h.includes('class="toggle"'), 'トグルの描画要素(.toggle)');
  assert(h.includes('ボーナス扱いにする'), 'ラベル文言は維持');
  assert(h.includes('onchange="setBonus(this.checked)"'), 'setBonus連動');
}
A.setKind('inc'); A.selectCat(salary.id);
'100000'.split('').forEach(d => A.pad(d));
A.setBonus(true);
assert.strictEqual(A.state.isBonus, true, 'setBonusで状態が立つ');
A.saveEntry();
assert.strictEqual(A.state.isBonus, false, '保存後にボーナスフラグはリセット');
const bonusInc = A.store.entries.find(e => e.amount === 100000 && e.isBonus);
assert(bonusInc && bonusInc.isBonus === true, 'ボーナス収入が保存される');
// ボーナス支出も追加
A.go('input');
A.setKind('exp'); A.selectCat(food.id);
'30000'.split('').forEach(d => A.pad(d));
A.setBonus(true);
A.saveEntry();
const bonusExp = A.store.entries.find(e => e.amount === 30000 && e.isBonus);
assert(bonusExp && bonusExp.isBonus === true, 'ボーナス支出が保存される');
// 通常入力はデフォルトでisBonus=false
A.go('input');
A.setKind('exp'); A.selectCat(food.id);
'400'.split('').forEach(d => A.pad(d));
A.saveEntry();
const normalExp = A.store.entries.find(e => e.amount === 400);
assert.strictEqual(normalExp.isBonus, false, 'チェックなしの入力はisBonus=false');
// 集計の分離: 通常/ボーナス（合算は作らない）
const sp = A.sumSplit(A.entriesOfYm(ym));
assert.strictEqual(sp.normal.inc, 280000, '通常収入=給料280,000');
assert.strictEqual(sp.bonus.inc, 100000, 'ボーナス収入=100,000');
assert.strictEqual(sp.normal.exp, 80400, '通常支出=住居費80,000+400');
assert.strictEqual(sp.bonus.exp, 30000, 'ボーナス支出=30,000');
assert.strictEqual(sp.normal.net, 199600, '通常収支');
assert.strictEqual(sp.bonus.net, 70000, 'ボーナス収支');
assert(!('total' in sp), '合算(total)は返さない');
assert.strictEqual(A.twoRowSumHtml(A.entriesOfYm(ym)).match(/合算/g), null, '2行集計に合算行は無い');
console.log('OK ボーナス集計の分離（通常/ボーナスの2系統）');
// カレンダー: 月まとめ2行（通常/ボーナス、合算なし）＋日セルの括弧付き＋明細バッジ
A.go('cal');
{
  const h = elements.main.innerHTML;
  assert(h.includes('class="splitsum"'), 'カレンダー月まとめの2行テーブル');
  assert(h.includes('通常') && h.includes('ボーナス'), '通常行・ボーナス行');
  assert(!h.includes('合算'), '合算行は無い');
  assert(h.includes('¥280,000') && h.includes('¥100,000'), '通常収入・ボーナス収入が別行に出る');
  assert(h.includes('(+100,000)'), 'ボーナス収入は日セルに括弧付き(+)');
  assert(h.includes('(-30,000)'), 'ボーナス支出は日セルに括弧付き(-)');
  assert(h.includes('bonus-badge'), '明細にボーナスバッジ');
}
// レポート（月間）: 通常ブロックとボーナスブロックが上下に並ぶ（合算ユニットは無い）
A.go('report');
A.setRepMode('month');
{
  const h = elements.main.innerHTML;
  assert(h.includes('repblock-h">通常'), 'レポート月間に通常ブロック見出し');
  assert(h.includes('repblock-h">ボーナス'), 'レポート月間にボーナスブロック見出し');
  assert((h.match(/<svg/g) || []).length >= 2, '通常・ボーナスで円グラフが2つ');
  assert(!h.includes('合算'), '合算ユニットは出さない');
}
// レポート（年間）: 各ブロックに月別内訳
A.setRepMode('year');
{
  const h = elements.main.innerHTML;
  assert(h.includes('repblock-h">通常') && h.includes('repblock-h">ボーナス'), '年間も2ブロック');
  assert((h.match(/月別内訳/g) || []).length >= 2, '各ブロックに月別内訳');
  assert((h.match(/<svg/g) || []).length >= 2, '年間も円グラフ2つ');
}
A.setRepMode('month');
// 編集で既存取引のボーナス扱いを解除できる
A.openEntry(bonusInc.id);
assert.strictEqual(A.state.isBonus, true, '編集時にボーナス状態を復元');
A.setBonus(false);
A.saveEntry();
assert.strictEqual(A.store.entries.find(e => e.id === bonusInc.id).isBonus, false, '編集でボーナス解除');
// 後始末: 追加した取引を除去して以降のテストへ影響させない
A.store.entries = A.store.entries.filter(e => ![bonusInc.id, bonusExp.id, normalExp.id].includes(e.id));
lsData['kakeibo.v1'] = JSON.stringify(A.store);
// ボーナス取引が無くなればレポート下ブロックは非表示（空表示を避ける）
A.go('report'); A.setRepMode('month');
assert(!elements.main.innerHTML.includes('repblock-h">ボーナス'), 'ボーナス取引0件なら下ブロック非表示');
assert(elements.main.innerHTML.includes('repblock-h">通常'), '通常ブロックは常に表示');
console.log('OK ボーナス扱い（2行集計・括弧付きセル・レポート2ブロック・編集変更）');

// 16d) カレンダー由来の編集は更新/取消/削除後にカレンダーの該当日へ戻る（入力起点は従来通り留まる）
const rentEntry = A.store.entries.find(e => e.recId); // 住居費（ym-01）
// カレンダーから明細を開く → 入力タブへ移り、戻り先フラグが立つ
A.go('cal');
A.openEntry(rentEntry.id);
assert.strictEqual(A.state.tab, 'input', '明細タップで入力タブへ');
assert(A.state.editReturn && A.state.editReturn.tab === 'cal', 'カレンダー由来フラグが立つ');
assert.strictEqual(A.state.editReturn.date, rentEntry.date, '戻り先日付を記録');
// 金額を変えて更新 → カレンダーの同じ日へ戻る
A.padBack(); // 80000 -> 8000
A.saveEntry();
assert.strictEqual(A.state.tab, 'cal', '更新後はカレンダーへ戻る');
assert.strictEqual(A.state.calSel, rentEntry.date, '戻り先の選択日が編集した明細の日');
assert.strictEqual(A.state.calYm, rentEntry.date.slice(0, 7), '表示月を編集した明細の月に合わせる');
assert.strictEqual(A.state.editReturn, null, '戻ったらフラグはクリア');
assert(elements.main.innerHTML.includes('id="day-' + rentEntry.date + '"'), '戻り先アンカーが描画される');
// 別の月へ日付変更して更新 → 変更後の月・日へ戻る
A.go('cal');
A.openEntry(rentEntry.id);
const otherDate = A.shiftYm(rentEntry.date.slice(0, 7), 1) + '-15';
A.setDate(otherDate);
A.saveEntry();
assert.strictEqual(A.state.calYm, otherDate.slice(0, 7), '別月に変えたら戻り先も別月');
assert.strictEqual(A.state.calSel, otherDate, '戻り先セルは変更後の日付');
// 入力タブ起点の編集は入力タブに留まる（従来挙動）
A.go('input');
const salaryEntry = A.store.entries.find(e => e.amount === 280000);
A.openEntry(salaryEntry.id); // state.tab は 'input' なので editReturn は立たない
assert.strictEqual(A.state.editReturn, null, '入力起点はカレンダー戻りフラグ無し');
A.padBack(); // 280000 -> 28000
A.saveEntry();
assert.strictEqual(A.state.tab, 'input', '入力起点の編集後は入力タブに留まる');
// カレンダー由来のキャンセルもカレンダーへ戻る
A.go('cal');
A.openEntry(salaryEntry.id);
assert(A.state.editReturn && A.state.editReturn.tab === 'cal', 'キャンセル前提: cal由来');
A.cancelEdit();
assert.strictEqual(A.state.tab, 'cal', 'キャンセルでもカレンダーへ戻る');
assert.strictEqual(A.state.editReturn, null, 'キャンセルでフラグクリア');
console.log('OK カレンダー由来の編集は更新/取消後にカレンダーへ戻る（入力起点は留まる）');

// 17) クラウドバックアップ（fetchモック）
(async () => {
  // 簡易クラウド: GET(JSON)は sha と base64本文、PUTは本文を保管
  const calls = [];
  let cloud = null; // { text, sha }
  global.fetch = async (url, opts = {}) => {
    const method = opts.method || 'GET';
    calls.push({ url, method, body: opts.body });
    if (method === 'PUT') {
      const b = JSON.parse(opts.body);
      cloud = { text: Buffer.from(b.content, 'base64').toString('utf8'), sha: 'sha' + calls.length };
      return { ok: true, status: 200, json: async () => ({}) };
    }
    if (!cloud) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ sha: cloud.sha, content: Buffer.from(cloud.text, 'utf8').toString('base64') }) };
  };
  const puts = () => calls.filter(c => c.method === 'PUT').length;
  let r = await A.cloudBackup();
  assert.strictEqual(r.skipped, 'no-token', 'トークン未設定はスキップ');
  lsData['kakeibo.cloudToken'] = 'testtoken';
  // クラウドにまだ無い → アップロード
  r = await A.cloudBackup();
  assert(r.ok, '初回はアップロード');
  assert.strictEqual(puts(), 1, 'PUT 1回');
  assert(calls.find(c => c.method === 'PUT').url.includes('app-backups/contents/kakeibo.json'), 'アップロード先');
  assert(JSON.parse(lsData['kakeibo.cloudMeta']).last, '同期日を記録');
  // 同じ更新時刻なら何もしない
  r = await A.cloudBackup();
  assert.strictEqual(r.skipped, 'up-to-date', '更新時刻が同じならスキップ');
  assert.strictEqual(puts(), 1, 'スキップ時はPUTしない');
  // 手元で人が編集（updatedAtが進む）→ アップロード。既存shaを指定し、本文にupdatedAtが入る
  A.store.entries.push({ id: 'chg1', date: today, catId: A.store.categories[0].id, amount: 1, memo: '変更', isBonus: true });
  A.store.updatedAt = Date.now();
  const shaBefore = cloud.sha;
  r = await A.cloudBackup();
  assert(r.ok, '手元が新しければ再アップロード');
  assert.strictEqual(JSON.parse(calls.filter(c => c.method === 'PUT').pop().body).sha, shaBefore, '既存ファイルのshaを指定');
  assert.strictEqual(JSON.parse(cloud.text).updatedAt, A.store.updatedAt, 'クラウドにupdatedAtが保存される');
  assert(JSON.parse(cloud.text).entries.some(e => e.id === 'chg1' && e.isBonus === true), '当日中の編集もクラウドに残る');
  // 他端末（スマホ）でより新しく入力された → この端末（PC）は確認なしで自動取り込みし、上書きしない
  const phone = JSON.parse(cloud.text);
  phone.entries.push({ id: 'fromPhone', date: today, catId: A.store.categories[0].id, amount: 777, memo: 'スマホ入力', isBonus: false });
  phone.updatedAt = A.store.updatedAt + 60000;
  cloud = { text: JSON.stringify(phone), sha: 'phoneSha' };
  const putsBefore = puts();
  r = await A.cloudBackup();
  assert(r.pulled, 'クラウドが新しければ取り込む');
  assert(A.store.entries.some(e => e.id === 'fromPhone'), 'スマホの入力がPCに反映される');
  assert.strictEqual(A.store.updatedAt, phone.updatedAt, '更新時刻もクラウドに揃う');
  assert.strictEqual(puts(), putsBefore, '古い端末からはアップロードしない（上書き事故防止）');
  assert(JSON.parse(lsData['kakeibo.v1']).entries.some(e => e.id === 'fromPhone'), '取り込んだデータを端末に保存');
  // 固定費の自動記帳は更新時刻を進めない（古いデータの端末が自動記帳だけで最新扱いにならない）
  const stampBefore = A.store.updatedAt;
  A.store.recurring.push({ id: 'recStamp', catId: A.store.categories[0].id, amount: 5, memo: '', startDate: today, endDate: null, lastApplied: null });
  delete lsData['kakeibo.cloudToken']; // save()の4秒後同期タイマーを後続テスト中に走らせない
  assert.strictEqual(A.applyRecurring(), 1, '前提: 自動記帳が1件発生');
  assert.strictEqual(A.store.updatedAt, stampBefore, '自動記帳ではupdatedAtが変わらない');
  const tHuman = Date.now();
  A.save();
  assert(A.store.updatedAt >= tHuman, '人の操作による保存ではupdatedAtが進む');
  A.store.updatedAt = stampBefore;
  lsData['kakeibo.cloudToken'] = 'testtoken';
  r = await A.cloudBackup();
  assert.strictEqual(r.skipped, 'up-to-date', '自動記帳だけではアップロードしない');
  A.store.recurring = A.store.recurring.filter(x => x.id !== 'recStamp');
  A.store.entries = A.store.entries.filter(e => e.recId !== 'recStamp');
  // 旧データ同士（どちらも更新時刻なし）で内容が違っても、どちらかを推測で上書きしない
  const legacyCloud = JSON.parse(cloud.text); delete legacyCloud.updatedAt; legacyCloud.entries = [];
  cloud = { text: JSON.stringify(legacyCloud), sha: 'legacy' };
  const savedStamp = A.store.updatedAt; delete A.store.updatedAt;
  const nEntries = A.store.entries.length, putsLegacy = puts();
  r = await A.cloudBackup();
  assert.strictEqual(r.skipped, 'up-to-date', '時刻なし同士は何もしない');
  assert.strictEqual(A.store.entries.length, nEntries, '取り込みもしない');
  assert.strictEqual(puts(), putsLegacy, 'アップロードもしない');
  // 明示の「今すぐバックアップ」は比較せずアップロード
  r = await A.cloudBackup(true);
  assert(r.ok, 'force指定は常にアップロード');
  assert.strictEqual(puts(), putsLegacy + 1, 'force時はPUT');
  A.store.updatedAt = savedStamp;
  A.store.entries = A.store.entries.filter(e => e.id !== 'chg1' && e.id !== 'fromPhone');
  console.log('OK クラウド同期（新しい方を採用・PCは自動取り込み・古い端末は上書きしない・自動記帳は時刻不変）');

  // 18) かんたん設定コード（6桁→トークン復号）。実コード・実トークンは使わずテスト専用の暗号文で往復検証
  const enc = new TextEncoder();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const km = await crypto.subtle.importKey('raw', enc.encode('123456'), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 310000, hash: 'SHA-256' }, km, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode('github_pat_TESTTOKEN')));
  const blob = Buffer.concat([salt, iv, ct]).toString('base64');
  assert.strictEqual(await A.decryptWithPin('123456', blob), 'github_pat_TESTTOKEN', '正しいコードで復号できる');
  let failed = false;
  try { await A.decryptWithPin('000000', blob); } catch (e) { failed = true; }
  assert(failed, '誤ったコードは復号失敗（AES-GCM認証エラー）');
  A.go('settings');
  assert(elements.main.innerHTML.includes('id="cloudPin"'), '設定タブにコード入力欄');
  assert(elements.main.innerHTML.includes('applyPinToken()'), '適用ボタン');
  elements.cloudPin = elements.cloudPin || { value: '' };
  document.getElementById('cloudPin').value = '000000';
  global.__lastAlert = '';
  await A.applyPinToken();
  assert.strictEqual(global.__lastAlert, 'パスワードが間違っています', '誤ったコードでエラーメッセージ');
  console.log('OK かんたん設定コード（復号往復・誤コード検出）');

  // 19) isBonus消失バグ回帰防止: normalize / JSON往復 / クラウド backup→restore でisBonusが保持される
  {
    // normalize: true保持・未設定はfalse補完・二重normalizeでも不変
    const n1 = A.normalize({
      version: 1, categories: [{ id: 'e0', name: '食費', kind: 'exp', color: '#111111' }],
      entries: [
        { id: 'a', date: '2026-08-01', catId: 'e0', amount: 100, isBonus: true },
        { id: 'b', date: '2026-08-02', catId: 'e0', amount: 200 },
      ], budgets: {}, recurring: [],
    });
    assert.strictEqual(n1.entries[0].isBonus, true, 'normalize: isBonus:trueを保持');
    assert.strictEqual(n1.entries[1].isBonus, false, 'normalize: 未設定はfalse補完');
    const n2 = A.normalize(JSON.parse(JSON.stringify(n1)));
    assert.strictEqual(n2.entries[0].isBonus, true, '二重normalizeでもtrue不変');

    // JSONエクスポート→インポート相当（stringify→parse→normalize）
    const jsonBack = A.normalize(JSON.parse(JSON.stringify(n1)));
    assert.strictEqual(jsonBack.entries.filter(e => e.isBonus === true).length, 1, 'JSON往復でisBonus:true保持');

    // クラウド backup→restore 往復（PUT本文を保管し、GET rawで返す簡易クラウド）
    const savedStore = A.store;
    A.store = n1;
    let cloudBlob = null;
    global.fetch = async (url, opts = {}) => {
      const method = opts.method || 'GET';
      if (method === 'PUT') { cloudBlob = JSON.parse(opts.body).content; return { ok: true, status: 200, json: async () => ({}), text: async () => '{}' }; }
      const accept = (opts.headers && (opts.headers.Accept || opts.headers.accept)) || '';
      if (cloudBlob == null) return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
      if (accept.includes('raw')) return { ok: true, status: 200, json: async () => ({}), text: async () => Buffer.from(cloudBlob, 'base64').toString('utf8') };
      return { ok: true, status: 200, json: async () => ({ sha: 's' }), text: async () => '{}' };
    };
    lsData['kakeibo.cloudToken'] = 'tkn';
    lsData['kakeibo.cloudMeta'] = '{}';
    const rb = await A.cloudBackup(true);
    assert(rb.ok, 'クラウドbackup成功');
    const putStore = JSON.parse(Buffer.from(cloudBlob, 'base64').toString('utf8'));
    assert.strictEqual(putStore.entries.filter(e => e.isBonus === true).length, 1, 'PUT本文にisBonus:trueが含まれる');
    // 端末側を空にしてからクラウド復元 → isBonusが戻る
    A.store = A.normalize({ version: 1, categories: n1.categories, entries: [], budgets: {}, recurring: [] });
    await A.cloudRestore();
    assert.strictEqual(A.store.entries.filter(e => e.isBonus === true).length, 1, 'クラウド復元でisBonus:true保持');
    A.store = savedStore;
    console.log('OK isBonus往復保持（normalize/JSON/クラウド backup+restore）');
  }

  // 20) 固定費のボーナス扱い（項目ごとの固定設定）
  {
    const nr = A.normalize({ version: 1, categories: [{ id: 'e0', name: '食費', kind: 'exp', color: '#111111' }],
      entries: [], budgets: {}, recurring: [{ id: 'r0', catId: 'e0', amount: 1, startDate: '2026-01-01', endDate: null }] });
    assert.strictEqual(nr.recurring[0].isBonus, false, '旧固定費はisBonus=false補完');
    assert.deepStrictEqual(nr.stocks, [], '旧データはstocks=[]補完');
    const savedStore = A.store;
    A.store = A.normalize({ version: 1, categories: savedStore.categories, entries: [], budgets: {}, recurring: [] });
    const sal = A.catsOf('inc').find(c => c.name === '給料');
    elements.recCat.value = sal.id; elements.recAmount.value = '500000';
    elements.recStart.value = ym + '-01'; elements.recEnd.value = ''; elements.recMemo.value = '賞与固定';
    elements.recBonus = makeEl('recBonus'); elements.recBonus.checked = true;
    A.addRec();
    const r = A.store.recurring[0];
    assert.strictEqual(r.isBonus, true, 'ボーナス扱いで固定収入を登録');
    const ent = A.store.entries.filter(e => e.recId === r.id);
    assert(ent.length >= 1 && ent.every(e => e.isBonus === true), '自動記帳された記録もボーナス扱い');
    assert.strictEqual(A.sumSplit(A.entriesOfYm(ym)).bonus.inc, 500000, 'ボーナス集計に入る');
    A.go('settings');
    assert(elements.main.innerHTML.includes(`openRecEdit('${r.id}')`), '設定タブの固定費行に編集ボタンあり');
    editRec(r.id, { isBonus: false });
    assert.strictEqual(r.isBonus, false, '固定費のボーナス扱いを解除');
    assert(A.store.entries.filter(e => e.recId === r.id).every(e => e.isBonus === false), '記帳済みの記録にも反映');
    elements.recBonus.checked = false;
    elements.recMemo.value = '通常固定'; A.addRec();
    assert.strictEqual(A.store.recurring[1].isBonus, false, 'チェックなしは通常扱い');
    console.log('OK 固定費・固定収入のボーナス扱い');

    // 21) レポートの証券口座: 評価額の内訳行（旧「株式・NISA」）
    const entriesBefore = A.store.entries.length;
    elements.stockName = makeEl('stockName'); elements.stockAmount = makeEl('stockAmount');
    elements.stockName.value = 'NISA つみたて'; elements.stockAmount.value = '1200000'; A.addStock();
    elements.stockName.value = '特定口座'; elements.stockAmount.value = '300000'; A.addStock();
    assert.strictEqual(A.store.stocks.length, 2, '株式行を追加');
    assert.strictEqual(A.store.entries.length, entriesBefore, '取引には影響しない');
    A.go('report');
    let rh = elements.main.innerHTML;
    const valTotal = () => (elements.main.innerHTML.match(/評価額 合計<\/span><b class="num">([^<]*)/) || [])[1];
    assert(rh.includes('>証券口座</h2>'), 'レポートに証券口座欄');
    assert.strictEqual(valTotal(), '¥1,500,000', '評価額の合計');
    A.setRepMode('year');
    assert.strictEqual(valTotal(), '¥1,500,000', '年間でも同じ合計');
    A.setRepMode('month');
    A.setStock(A.store.stocks[1].id, 'amount', '500000');
    assert.strictEqual(valTotal(), '¥1,700,000', '金額編集で合計更新');
    assert.strictEqual(A.store.sec.valueDate, today, '評価額の更新日を記録');
    A.delStock(A.store.stocks[0].id);
    assert.strictEqual(valTotal(), '¥500,000', '削除で合計更新');
    A.go('input'); A.go('cal');
    assert(!elements.main.innerHTML.includes('>証券口座</h2>'), 'カレンダーには出ない');
    const back = A.normalize(JSON.parse(JSON.stringify(A.store)));
    assert.strictEqual(back.stocks[0].amount, 500000, 'JSON往復でstocks保持');
    console.log('OK レポートの証券口座（評価額の行の追加・編集・削除）');

    // 22) 登録済み固定費の期間変更・同名の複数登録（家賃15万→来月から12万）
    A.store = A.normalize({ version: 1, categories: savedStore.categories, entries: [], budgets: {}, recurring: [] });
    const rentC = A.catsOf('exp').find(c => c.name === '住居費');
    const start3 = A.shiftYm(ym, -3) + '-01';
    elements.recBonus.checked = false;
    elements.recCat.value = rentC.id; elements.recAmount.value = '150000';
    elements.recStart.value = start3; elements.recEnd.value = ''; elements.recMemo.value = '家賃';
    A.addRec();
    const oldR = A.store.recurring[0];
    const cnt = () => A.store.entries.filter(e => e.recId === oldR.id).length;
    assert.strictEqual(cnt(), 4, '3か月前〜今月の4件記帳');
    A.go('settings');
    A.openRecEdit(oldR.id);
    assert(elements.main.innerHTML.includes('saveRecEdit()'), '編集フォームに保存ボタン');
    assert(elements.main.innerHTML.includes("setRecDraft('startDate'"), '編集フォームに開始日');
    // 下書きの変更だけでは再描画しない（iOSの日付ピッカーが閉じる原因）・保存前は反映しない
    elements.main.innerHTML = 'SENTINEL';
    A.setRecDraft('endDate', ym + '-20');
    assert.strictEqual(elements.main.innerHTML, 'SENTINEL', '下書き変更で再描画しない');
    assert.strictEqual(oldR.endDate, null, '保存前は未反映');
    A.cancelRecEdit();
    assert.strictEqual(oldR.endDate, null, 'キャンセルで破棄');
    assert.strictEqual(A.state.recEdit, null, 'キャンセルで編集終了');
    // 今月末で終了 → 記録は不変
    const thisEnd = A.clampDateInYm(ym, 31);
    setRecPeriod(oldR.id, oldR.startDate, thisEnd);
    assert.strictEqual(oldR.endDate, thisEnd, '終了日を設定');
    assert.strictEqual(cnt(), 4, '期間内の記録は残る');
    // 同じ名前で来月からの12万を登録（未来なのでまだ記帳されない）
    elements.recAmount.value = '120000'; elements.recStart.value = A.shiftYm(ym, 1) + '-01'; elements.recMemo.value = '家賃';
    A.addRec();
    assert.strictEqual(A.store.recurring.filter(x => x.memo === '家賃').length, 2, '同名で2件登録できる');
    assert.strictEqual(A.store.entries.filter(e => e.amount === 120000).length, 0, '来月分はまだ記帳しない');
    // 終了日を2か月前に縮める（確認OK）→ 期間外の2件を削除
    global.confirm = () => true;
    setRecPeriod(oldR.id, oldR.startDate, A.clampDateInYm(A.shiftYm(ym, -2), 31));
    assert.strictEqual(cnt(), 2, '期間外の記帳済み記録を削除');
    // 確認キャンセル → 変更しない（編集フォームは開いたまま）
    global.confirm = () => false;
    setRecPeriod(oldR.id, A.shiftYm(ym, -2) + '-01', oldR.endDate);
    assert.strictEqual(oldR.startDate, start3, 'キャンセル時は期間不変');
    assert.strictEqual(A.state.recEdit, oldR.id, 'キャンセル時は編集フォームを維持');
    A.cancelRecEdit();
    global.confirm = () => true;
    // 終了日を無期限に戻す（「終了日なし」ボタン）→ 削除した月が再記帳される
    A.openRecEdit(oldR.id); A.clearRecDraftEnd(); A.saveRecEdit();
    assert.strictEqual(oldR.endDate, null, '終了日なしで無期限');
    assert.strictEqual(cnt(), 4, '延長した分を再記帳');
    // 開始日を前倒し → 遡って記帳（重複なし）
    setRecPeriod(oldR.id, A.shiftYm(ym, -5) + '-01', '');
    assert.strictEqual(cnt(), 6, '前倒しした2か月分を記帳');
    const yms = A.store.entries.filter(e => e.recId === oldR.id).map(e => e.date.slice(0, 7));
    assert.strictEqual(new Set(yms).size, yms.length, '月の重複なし');
    // 終了日<開始日は拒否
    setRecPeriod(oldR.id, ym + '-10', ym + '-05');
    assert.strictEqual(oldR.endDate, null, '不正な期間は拒否');
    A.cancelRecEdit();
    // 金額・タイトル変更は今後の記帳から（記帳済みは不変）
    editRec(oldR.id, { amount: '160000', memo: '家賃（改定）' });
    assert.strictEqual(oldR.amount, 160000, '金額を変更');
    assert.strictEqual(oldR.memo, '家賃（改定）', 'タイトルを変更');
    assert(A.store.entries.filter(e => e.recId === oldR.id).every(e => e.amount === 150000), '記帳済みの金額は不変');
    console.log('OK 登録済み固定費の編集（期間・金額・タイトル）・同名の複数登録');

    // 23) 毎月の記帳日の指定（新規登録・編集）
    A.store = A.normalize({ version: 1, categories: savedStore.categories, entries: [], budgets: {}, recurring: [] });
    A.go('settings');
    assert(elements.main.innerHTML.includes('id="recDayIn"'), '新規登録に毎月の日付欄');
    elements.recDayIn = makeEl('recDayIn'); elements.recDayIn.value = '27';
    elements.recAmount.value = '9800'; elements.recStart.value = A.shiftYm(ym, -2) + '-01'; elements.recEnd.value = ''; elements.recMemo.value = 'サブスク';
    A.addRec();
    const dr = A.store.recurring[0];
    assert.strictEqual(dr.day, 27, '毎月27日で登録');
    const drDates = A.store.entries.filter(e => e.recId === dr.id).map(e => e.date);
    assert(drDates.length >= 2 && drDates.every(d => d.endsWith('-27')), '開始日ではなく指定日に記帳');
    assert(A.store.recurring.length && elements.main.innerHTML.includes('毎月27日'), '一覧に指定日を表示');
    // 編集で日付変更 → 記帳済みは不変、今後は新しい日
    const drBefore = drDates.length;
    editRec(dr.id, { day: '5' });
    assert.strictEqual(dr.day, 5, '編集で毎月5日へ変更');
    assert(A.store.entries.filter(e => e.recId === dr.id && e.date.endsWith('-27')).length === drBefore, '記帳済みの日付は不変');
    const ymsD = A.store.entries.filter(e => e.recId === dr.id).map(e => e.date.slice(0, 7));
    assert.strictEqual(new Set(ymsD).size, ymsD.length, '日付変更で同月二重記帳しない');
    // 31日指定は月末クランプ
    elements.recDayIn.value = '31'; elements.recStart.value = '2026-02-01'; elements.recMemo.value = '月末';
    A.addRec();
    const mr = A.store.recurring[1];
    assert(A.store.entries.some(e => e.recId === mr.id && e.date === '2026-02-28'), '31日指定は2月なら28日');
    // 旧データ（dayなし）は開始日の日で補完
    const legacy = A.normalize({ version: 1, categories: [], entries: [], budgets: {}, recurring: [{ id: 'x', catId: 'c', amount: 1, startDate: '2026-03-14', endDate: null }] });
    assert.strictEqual(legacy.recurring[0].day, 14, '旧データのdayは開始日の日');
    elements.recDayIn.value = '';
    console.log('OK 固定費の毎月の記帳日指定（新規・編集・月末クランプ・旧データ補完）');

    // 24) 停止→再開で、停止中の過去月を遡って記帳しない
    A.store = A.normalize({ version: 1, categories: savedStore.categories, entries: [], budgets: {}, recurring: [] });
    elements.recAmount.value = '1000'; elements.recStart.value = A.shiftYm(ym, -1) + '-01'; elements.recMemo.value = '停止テスト';
    A.addRec();
    const pr = A.store.recurring[0];
    assert.strictEqual(A.store.entries.length, 2, '先月・今月の2件');
    A.toggleRec(pr.id);
    pr.lastApplied = A.shiftYm(ym, -3); // 3か月前から停止していた状況を再現
    A.store.entries = [];
    A.toggleRec(pr.id);
    const pDates = A.store.entries.map(e => e.date.slice(0, 7));
    assert(!pDates.includes(A.shiftYm(ym, -1)), '停止中だった先月は記帳しない');
    assert(pDates.includes(ym), '今月分は記帳');
    console.log('OK 停止→再開で停止中の月を遡らない');

    // 25) 入力タブの日付: 変更で再描画しない（ピッカーが閉じない）・リセットで今日に戻る
    A.store = savedStore;
    A.go('input');
    elements.main.innerHTML = 'SENTINEL';
    const dEl = { value: '2026-03-03' };
    A.setDate('2026-03-03', dEl);
    assert.strictEqual(A.state.date, '2026-03-03', '日付を反映');
    assert.strictEqual(elements.main.innerHTML, 'SENTINEL', '日付変更で再描画しない');
    dEl.value = '';
    A.setDate('', dEl);
    assert.strictEqual(A.state.date, today, 'リセットで今日に戻る');
    assert.strictEqual(dEl.value, today, '表示も今日に戻る');
    A.go('cal');
    console.log('OK 入力タブの日付（再描画しない・リセット）');

    // 26) レポート: 年間が左・初期値／合計ブロック（通常＋ボーナス＋株式・NISA）が通常の上
    {
      const savedS = A.store;
      const cats = savedS.categories;
      const foodC = cats.find(c => c.name === '食費'), salC = cats.find(c => c.name === '給料');
      A.store = A.normalize({ version: 1, categories: cats, budgets: {}, recurring: [],
        entries: [
          { id: 't1', date: ym + '-02', catId: salC.id, amount: 300000 },
          { id: 't2', date: ym + '-03', catId: foodC.id, amount: 50000 },
          { id: 't3', date: ym + '-04', catId: salC.id, amount: 200000, isBonus: true },
          { id: 't4', date: ym + '-05', catId: foodC.id, amount: 30000, isBonus: true },
        ],
        stocks: [{ id: 's1', name: 'NISA', amount: 1000000 }] });
      A.go('report');
      const h = elements.main.innerHTML;
      assert(h.indexOf('年間レポート') < h.indexOf('月間レポート'), '年間レポートが左');
      assert(h.indexOf('>合計</h2>') >= 0 && h.indexOf('>合計</h2>') < h.indexOf('>通常</h2>'), '合計ブロックが通常の上');
      // 250,000 + 170,000 + 1,000,000
      assert(h.includes('+¥1,420,000'), '合計＝通常収支＋ボーナス収支＋株式');
      assert(h.includes('+¥250,000') && h.includes('+¥170,000'), '内訳（通常・ボーナス収支）');
      A.setRepMode('month');
      assert(elements.main.innerHTML.includes('+¥1,420,000'), '月間でも合計表示');
      A.store = savedS;
    }
    console.log('OK レポートの年間初期値・合計ブロック');

    // 27) 2025年以前データ参照モード（通常=2026年以降のみ／参照モード=2025年以前のみ。全タブ）
    {
      const savedS = A.store;
      const cats = savedS.categories;
      const foodC = cats.find(c => c.name === '食費');
      A.store = A.normalize({ version: 1, categories: cats, budgets: {}, recurring: [],
        entries: [
          { id: 'o1', date: '2025-06-10', catId: foodC.id, amount: 11111 },
          { id: 'o2', date: '2025-12-31', catId: foodC.id, amount: 22222 },
          { id: 'n1', date: '2026-01-01', catId: foodC.id, amount: 50000 },
          { id: 'n2', date: ym + '-01', catId: foodC.id, amount: 60000 },
        ],
        stocks: [{ id: 's1', name: 'NISA', amount: 500000 }] });
      // 通常モード: 2025年は見えない・2026年1月より前へは移動しない
      assert.strictEqual(A.entriesOfYm('2025-12').length, 0, '通常モードでは2025年の記録を出さない');
      assert.strictEqual(A.entriesOfYm('2026-01').length, 1, '通常モードで2026年1月は出る');
      A.go('cal'); A.state.calYm = '2026-01'; A.chCalYm(-1);
      assert.strictEqual(A.state.calYm, '2026-01', 'カレンダーは2026年1月より前へ行かない');
      A.go('budget'); A.state.budYm = '2026-01'; A.chBudYm(-1);
      assert.strictEqual(A.state.budYm, '2026-01', '予算も2026年1月より前へ行かない');
      A.go('report'); A.setRepMode('year'); A.state.repYear = 2026; A.chRep(-1);
      assert.strictEqual(A.state.repYear, 2026, 'レポート年間は2025年へ行かない');
      assert(!elements.main.innerHTML.includes('33,333') && elements.main.innerHTML.includes('110,000'), '通常モードのレポートは2026年分のみ（5万+6万）');
      assert(!elements.main.innerHTML.includes('legacy-banner'), '通常モードは帯なし');
      A.go('settings');
      assert(elements.main.innerHTML.includes('>2025年以前データ参照モード</button>'), '通常時のボタン名');
      // 参照モードへ
      A.toggleLegacyView();
      assert.strictEqual(lsData['kakeibo.legacyView'], '1', 'モードは端末に保存');
      assert(elements.main.innerHTML.includes('>2025年以前データ参照モード解除</button>'), '参照モード時のボタン名');
      assert.strictEqual(A.state.calYm, '2025-12', '参照モードは2025年12月から表示');
      assert.strictEqual(A.state.repYear, 2025, 'レポートも2025年');
      assert.strictEqual(A.entriesOfYm(ym).length, 0, '参照モードでは2026年以降を出さない');
      assert.strictEqual(A.entriesOfYm('2025-12').length, 1, '参照モードで2025年12月は出る');
      for (const t of ['input', 'cal', 'report', 'budget', 'settings']) {
        A.go(t);
        assert(elements.main.innerHTML.includes('legacy-banner'), t + ' タブに参照モードの帯');
      }
      A.go('report');
      const h = elements.main.innerHTML;
      assert(h.includes('33,333') && !h.includes('110,000') && !h.includes('60,000'), '参照モードのレポートは2025年分のみ（11,111+22,222）');
      assert(!h.includes('>証券口座</h2>') && !h.includes('500,000'), '参照モードでは証券口座（2026年からの累計・現在の評価額）を出さない');
      A.chRep(1);
      assert.strictEqual(A.state.repYear, 2025, '参照モードでは2026年へ行かない');
      A.go('cal'); A.chCalYm(1);
      assert.strictEqual(A.state.calYm, '2025-12', '参照モードのカレンダーは2026年へ行かない');
      A.go('input');
      assert(elements.main.innerHTML.includes('新規入力できません'), '参照モード中は新規入力不可');
      A.openEntry('o2');
      assert(elements.main.innerHTML.includes('記録を編集中'), '参照モードでも既存記録の修正は可');
      A.cancelEdit();
      // 解除
      A.go('settings'); A.toggleLegacyView();
      assert(!('kakeibo.legacyView' in lsData), '解除で設定を削除');
      assert(elements.main.innerHTML.includes('>2025年以前データ参照モード</button>') && !elements.main.innerHTML.includes('legacy-banner'), '解除で通常表示');
      assert.strictEqual(A.state.calYm, ym, '解除で今月に戻る');
      assert.strictEqual(A.store.entries.length, 4, 'モード切替で記録は消えない');
      A.store = savedS;
    }
    console.log('OK 2025年以前データ参照モード（全タブ切替・期間制限・新規入力不可・解除）');

    // 28) 証券口座: 既存記録の移行（一度だけ・固定id・ボーナス扱い維持）＋期首＋入金−出金＝記録上の残高、評価額との差＝損益
    {
      const savedS = A.store;
      const base = A.normalize({ version: 1, categories: savedS.categories.filter(c => !c.sec), budgets: {}, recurring: [], entries: [] });
      const cats = base.categories.filter(c => !c.sec);   // 旧データ（証券口座カテゴリなし）を再現
      const other = cats.find(c => c.name === 'その他' && c.kind === 'exp'), inv = cats.find(c => c.name === '投資' && c.kind === 'inc'), foodC = cats.find(c => c.name === '食費');
      const old = { version: 1, categories: cats, budgets: {},
        recurring: [{ id: 'r1', catId: other.id, amount: 100000, memo: '新NISA積立', day: 9, startDate: '2026-06-09', endDate: null, isBonus: true, lastApplied: null }],
        entries: [
          { id: 'x0', date: '2025-08-26', catId: inv.id, amount: 430000, memo: 'sbi利確' },
          { id: 'x1', date: '2026-01-09', catId: other.id, amount: 100000, memo: '新NISA積立', isBonus: true },
          { id: 'x2', date: '2026-02-09', catId: other.id, amount: 100000, memo: '新NISA積立', isBonus: true },
          { id: 'x3', date: '2026-06-10', catId: inv.id, amount: 235000, memo: 'NISA解約', isBonus: true },
          { id: 'x4', date: '2026-07-29', catId: other.id, amount: 100000, memo: '株買うのにsbiに入れた', isBonus: true },
          { id: 'x5', date: '2026-07-30', catId: other.id, amount: 5000, memo: '雑費' },
          { id: 'x6', date: '2026-08-01', catId: foodC.id, amount: 3000, memo: 'NISA積立の話をしながらランチ' },
        ],
        stocks: [{ id: 's1', name: 'NISA', amount: 300000 }, { id: 's2', name: 'コカ・コーラ', amount: 450000 }] };
      A.store = A.normalize(JSON.parse(JSON.stringify(old)));
      const by = id => A.store.entries.find(e => e.id === id);
      assert(['x1', 'x2', 'x4'].every(id => by(id).catId === 'e_sec'), 'NISA積立・株用の入金 → 証券口座へ入金');
      assert(['x0', 'x3'].every(id => by(id).catId === 'i_sec'), 'NISA解約・SBI利確 → 証券口座から出金（2025年分も）');
      assert(by('x5').catId === other.id, '関係ない「その他」はそのまま');
      assert(by('x6').catId === foodC.id, '食費など対象外のカテゴリはメモが似ていても移さない');
      assert(by('x1').isBonus && by('x3').isBonus, 'ボーナス扱いはそのまま（現金の残りが分かるように）');
      assert.strictEqual(A.store.recurring[0].catId, 'e_sec', '固定費の新NISA積立も移行');
      assert(A.store.secMigrated, '移行済みフラグ');
      // 移行は一度だけ（以後「その他」にNISA積立と書いても勝手に移さない）
      A.store.entries.push({ id: 'x7', date: '2026-08-02', catId: other.id, amount: 1, memo: '新NISA積立', isBonus: false });
      A.store = A.normalize(JSON.parse(JSON.stringify(A.store)));
      assert.strictEqual(A.store.entries.find(e => e.id === 'x7').catId, other.id, '移行は一度だけ');
      A.store.entries = A.store.entries.filter(e => e.id !== 'x7');
      // 別端末で移行しても同じ結果（固定id）
      const again = A.normalize(JSON.parse(JSON.stringify(old)));
      assert.deepStrictEqual(again.entries.map(e => e.catId), A.store.entries.map(e => e.catId), 'どの端末で移行しても同じid');
      // 集計: 期首0 + 入金30万(2026年のみ) − 出金23.5万 = 6.5万。評価額75万 → 損益 +68.5万
      A.go('report');
      let h = elements.main.innerHTML;
      assert(h.includes('+¥300,000') && h.includes('-¥235,000') && h.includes('¥65,000'), '入金・出金は2026年分のみ集計し記録上の残高を算出');
      assert(h.includes('+¥685,000'), '損益＝評価額−記録上の残高');
      A.setSecOpening('100000');
      h = elements.main.innerHTML;
      assert(h.includes('¥165,000') && h.includes('+¥585,000'), '期首残高を入れると残高・損益に反映');
      assert(h.includes('証券口座（評価額）'), '合計ブロックに証券口座（評価額）');
      // ボーナス収支には入金・出金がそのまま入る（現金の残りを表す）
      A.setRepMode('year'); A.state.repYear = 2026; A.render();
      h = elements.main.innerHTML;
      assert(h.includes('証券口座へ入金'), 'ボーナスの支出内訳に証券口座へ入金');
      A.store = savedS;
    }
    console.log('OK 証券口座（既存記録の移行・期首＋入金−出金・評価額・損益・ボーナス扱い維持）');

    // 29) 金額の入力欄: スピン矢印なし（type=number不使用）・入力中に3桁カンマ・カンマ付きでも正しく保存
    {
      assert(!/type="number"/.test(html.replace(/\/\*[\s\S]*?\*\//g, '')), 'type="number"の入力欄を使わない（矢印を出さない）');
      const el = { value: '1234567', selectionStart: 7, setSelectionRange(a) { this.caret = a; } };
      A.fmtNumInput(el);
      assert.strictEqual(el.value, '1,234,567', '入力中に3桁カンマ区切り');
      assert.strictEqual(el.caret, 9, 'カーソルは末尾のまま');
      const mid = { value: '1,2034,567', selectionStart: 4, setSelectionRange(a) { this.caret = a; } };  // 途中に0を挿入
      A.fmtNumInput(mid);
      assert.strictEqual(mid.value, '12,034,567', '途中の数字を足しても整形');
      assert.strictEqual(mid.caret, 4, 'カーソルは挿入した数字の直後（12,0|034,567）');
      const junk = { value: 'a00,5', selectionStart: 5, setSelectionRange() {} };
      A.fmtNumInput(junk);
      assert.strictEqual(junk.value, '5', '数字以外と先頭0を除去');
      assert.strictEqual(A.numVal('251,650'), 251650, 'カンマ付きを数値化');
      const savedS = A.store;
      A.store = A.normalize(JSON.parse(JSON.stringify(savedS)));
      A.go('report');
      A.setSecOpening('251,650');
      assert.strictEqual(A.store.sec.opening, 251650, 'カンマ付きで元本を保存');
      assert(elements.main.innerHTML.includes('value="251,650"'), '保存後もカンマ付きで表示');
      elements.stockName.value = 'テスト株'; elements.stockAmount.value = '1,000,000'; A.addStock();
      assert.strictEqual(A.store.stocks[A.store.stocks.length - 1].amount, 1000000, 'カンマ付きで評価額を追加');
      A.setStock(A.store.stocks[A.store.stocks.length - 1].id, 'amount', '2,500');
      assert.strictEqual(A.store.stocks[A.store.stocks.length - 1].amount, 2500, 'カンマ付きで評価額を編集');
      A.store = savedS;
    }
    console.log('OK 金額入力欄（矢印なし・3桁カンマ・カンマ付きの保存）');

    // 30) クレカ積立の未買付（9日決済→翌月14日まで評価額に自動加算）
    {
      const savedS = A.store;
      const add = (d, memo) => ({ id: 'p' + d + memo.length, date: d, catId: 'e_sec', amount: 100000, memo, isBonus: true });
      const prev = A.shiftYm(ym, -1), prev2 = A.shiftYm(ym, -2);
      A.store = A.normalize({ version: 1, categories: savedS.categories, budgets: {}, recurring: [], entries: [
        add(prev2 + '-09', '新NISA積立'), add(prev + '-09', '新NISA積立'), add(ym + '-01', '株買うのにsbiに入れた'),
      ], stocks: [] });
      const day = Number(today.slice(8, 10));
      // 先月9日分: 今月14日より前なら未買付。先々月分は買付済み。積立以外の入金（株用）は対象外
      assert.strictEqual(A.secPending(), day < 14 ? 100000 : 0, '先月9日の積立は今月14日まで未買付');
      A.store.entries.push(add(today, '新NISA積立'));
      assert.strictEqual(A.secPending(), (day < 14 ? 100000 : 0) + 100000, '今月の積立は未買付に加算');
      A.go('report');
      assert(elements.main.innerHTML.includes('クレカ積立 未買付（自動）'), '未買付の行を表示');
      A.store.entries = [add('2025-12-09', '新NISA積立')];
      assert.strictEqual(A.secPending(), 0, '集計開始（2026年）より前の記録は対象外');
      A.store = savedS;
    }
    console.log('OK クレカ積立の未買付（自動計算）');
  }

  console.log('\n=== 全項目 PASS ===');
})().catch(e => { console.error(e); process.exit(1); });
