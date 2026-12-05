/**
 * GolfDude · 구글 시트 최종 저장 (Google Apps Script)
 * =====================================================
 * 쓰는 법 (내 스프레드시트에 붙여 넣고 5분)
 * 1) 내 구글 드라이브에서 새 스프레드시트를 만든다.
 * 2) 그 시트에서 확장 프로그램 → Apps Script → 이 파일 내용을 모두 붙여넣고 저장.
 *    · 시트 ID 는 넣지 않아도 된다. (아래 SPREADSHEET_ID 는 비어 있고,
 *      setup() 이 이 스크립트가 묶인 시트를 기억한다.)
 * 3) 아래 TOKEN 을 나만 아는 비밀값으로 바꾼다. (예: mygolf2026)
 * 4) 위쪽 함수 목록에서 setup 을 골라 ▶ 실행 → 권한 허용. (한 번만)
 * 5) 배포 → 새 배포 → 유형 [웹 앱]
 *    · 설명: GolfDude
 *    · 실행 계정: 나
 *    · 액세스 권한: 모든 사용자
 *    → 배포 → 나오는 웹 앱 URL(.../exec)을 복사.
 * 6) GolfDude 앱 → 설정 → [고급 · 구글 시트 자동 연동]에 URL과 TOKEN 을 넣고 저장.
 *
 * 동작
 * - 앱이 라운드를 확정하고 [구글 시트 최종 저장]을 누르면 JSON 하나를 POST 한다.
 * - 이 스크립트가 잠금(LockService)을 잡고
 *     기록 탭에 20행 스코어카드 블록 1개
 *     라운드요약 탭에 4행(선수별 1행)
 *     누적 탭을 라운드요약 기준 수식으로 다시 계산
 *   을 기록한다. 4인 합계가 0원인지도 함께 검사해 남긴다.
 * - 같은 라운드를 다시 보내면 새 블록으로 한 번 더 쌓인다(덮어쓰지 않는다).
 */

var TOKEN = 'CHANGE-ME-golfdude';                 // ← 반드시 나만의 값으로 바꾸세요
var SPREADSHEET_ID = '';                          // ← 비워 두세요. setup() 이 이 스크립트가 묶인 시트를 기억합니다.

var PROP_SPREADSHEET_ID = 'GOLFDUDE_SPREADSHEET_ID';

var TAB_RECORDS = '기록';
var TAB_SUMMARY = '라운드요약';
var TAB_CUMULATIVE = '누적';

var BLOCK_ROWS = 20;
var COLS = 22;
var FIRST_BLOCK_ROW = 3;
var FIRST_SUMMARY_ROW = 4;

var C = {
  title: '#0F766E',
  titleInk: '#FFFFFF',
  head: '#F1F5F9',
  headInk: '#334155',
  birdie: '#E0F2FE',
  birdieInk: '#0369A1',
  double: '#FEE2E2',
  doubleInk: '#DC2626',
  near: '#DCFCE7',
  nearInk: '#166534',
  amber: '#FEF3C7',
  amberInk: '#92400E',
  mint: '#ECFDF5',
  line: '#E2E8F0',
  muted: '#64748B',
  zero: '#F8FAFC'
};

var MONEY_FMT = '[Blue]+#,##0;[Red]-#,##0;0';

/* ---------------------------------------------------------------- entry */

/**
 * 한 번만 실행하세요 (시트에서 확장 프로그램 → Apps Script 로 연 편집기에서).
 * 이 스크립트가 묶인 스프레드시트를 기억해 두고, 기록·라운드요약·누적 탭을 준비합니다.
 * 웹 앱(doPost)에서는 getActiveSpreadsheet() 가 null 이라서, 이 한 번의 실행이 필요합니다.
 */
function setup() {
  var ss = boundSheet_();
  if (!ss) {
    throw new Error('스프레드시트에서 [확장 프로그램 → Apps Script]로 연 편집기에서 실행해 주세요.');
  }
  rememberSheet_(ss.getId());
  ensureTabs(ss);
  SpreadsheetApp.flush();
  Logger.log('GolfDude 준비 완료 · 시트: %s', ss.getName());
  Logger.log('TOKEN 이 아직 기본값이면 반드시 바꾸세요: %s', TOKEN === 'CHANGE-ME-golfdude' ? '아직 기본값' : '설정됨');
  return 'GolfDude 준비 완료 · ' + ss.getName();
}

function doGet() {
  var ss = null;
  try { ss = book(); } catch (e) { ss = null; }
  return out({
    ok: true,
    app: 'GolfDude',
    message: 'GolfDude 시트 저장소가 살아 있습니다. 앱에서 라운드를 확정하고 [구글 시트 바로 올리기]를 누르세요.',
    sheet: ss ? ss.getName() : '(아직 연결 전 — 편집기에서 setup 을 한 번 실행해 주세요)',
    ready: !!ss
  });
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    return out({ ok: false, error: '다른 저장이 진행 중이에요. 잠시 뒤 다시 보내 주세요.' });
  }
  try {
    if (!TOKEN || TOKEN === 'CHANGE-ME-golfdude') {
      return out({ ok: false, error: 'Apps Script 맨 위 TOKEN 을 나만의 값으로 바꾼 뒤 다시 배포해 주세요.' });
    }

    var raw = (e && e.postData && e.postData.contents) || '{}';
    var body = JSON.parse(raw);

    if (String(body.token || '') !== String(TOKEN)) {
      return out({ ok: false, error: '토큰이 맞지 않습니다. 앱 설정의 토큰과 TOKEN 값을 같게 해 주세요.' });
    }

    var round = body.round || {};
    var holes = body.holes || [];
    var summary = body.summary || {};
    var players = body.players || [];
    if (!players.length && summary.players) {
      players = summary.players.map(function (p) { return p.name; });
    }

    if (!round.played_on || !round.club || holes.length !== 18 || players.length !== 4) {
      return out({ ok: false, error: '라운드 형식이 올바르지 않습니다 (18홀 · 4명 필요)' });
    }

    var ss = book();
    rememberSheet_(ss.getId());
    ensureTabs(ss);

    var recSh = ss.getSheetByName(TAB_RECORDS);
    var startRow = nextBlockRow(recSh);
    writeBlock(recSh, startRow, round, holes, summary, players);

    var sumSh = ss.getSheetByName(TAB_SUMMARY);
    writeSummaryRows(sumSh, round, summary, players);

    refreshCumulative(ss.getSheetByName(TAB_CUMULATIVE), sumSh);
    SpreadsheetApp.flush();

    return out({ ok: true, block_row: startRow, app: 'GolfDude', spreadsheet: ss.getId() });
  } catch (err) {
    return out({ ok: false, error: String((err && err.message) || err) });
  } finally {
    lock.releaseLock();
  }
}

function out(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function book() {
  var id = String(SPREADSHEET_ID || '').trim() || savedSheetId_();
  if (id) return SpreadsheetApp.openById(id);

  var active = boundSheet_();
  if (active) {
    rememberSheet_(active.getId());
    return active;
  }
  throw new Error('시트를 찾지 못했습니다. Apps Script 편집기에서 setup 을 한 번 실행해 주세요.');
}

/* 편집기·메뉴에서 실행할 때만 활성 시트를 돌려준다(웹 앱에서는 null). */
function boundSheet_() {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    return ss || null;
  } catch (e) {
    return null;
  }
}

function savedSheetId_() {
  try {
    return String(PropertiesService.getScriptProperties().getProperty(PROP_SPREADSHEET_ID) || '').trim();
  } catch (e) {
    return '';
  }
}

function rememberSheet_(id) {
  if (!id) return;
  try {
    PropertiesService.getScriptProperties().setProperty(PROP_SPREADSHEET_ID, String(id));
  } catch (e) { /* 기억하지 못해도 이번 실행은 계속 */ }
}

/* ---------------------------------------------------------------- 탭 준비 */

function ensureTabs(ss) {
  var rec = ss.getSheetByName(TAB_RECORDS);
  if (!rec) rec = ss.insertSheet(TAB_RECORDS);
  if (rec.getLastRow() === 0) setupRecordsHeader(rec);

  var sum = ss.getSheetByName(TAB_SUMMARY);
  if (!sum) sum = ss.insertSheet(TAB_SUMMARY);
  if (sum.getLastRow() === 0) setupSummaryHeader(sum);

  var cum = ss.getSheetByName(TAB_CUMULATIVE);
  if (!cum) cum = ss.insertSheet(TAB_CUMULATIVE);
  if (cum.getLastRow() === 0) setupCumulativeHeader(cum);

  // 탭 순서: 기록 → 라운드요약 → 누적
  try {
    ss.setActiveSheet(rec);
    ss.moveActiveSheet(1);
    ss.setActiveSheet(sum);
    ss.moveActiveSheet(2);
    ss.setActiveSheet(cum);
    ss.moveActiveSheet(3);
  } catch (e) { /* 순서는 실패해도 무관 */ }
}

function setupRecordsHeader(sh) {
  var banner = sh.getRange(1, 1, 1, COLS);
  try { banner.merge(); } catch (e) {}
  banner.setValue('⛳ GolfDude 기록 · 라운드 1개 = 20행 스코어카드 블록 (아래로 계속 쌓입니다)')
    .setBackground(C.title).setFontColor(C.titleInk).setFontWeight('bold')
    .setHorizontalAlignment('center').setFontSize(11);
  sh.setRowHeight(1, 32);
  sh.getRange(2, 1).setValue('↓ 아래 3행부터 새 라운드가 20행씩 쌓입니다')
    .setFontColor(C.muted).setFontSize(9);
  sh.setColumnWidth(1, 84);
  for (var c = 2; c <= COLS; c++) sh.setColumnWidth(c, 34);
  sh.setFrozenRows(2);
}

function setupSummaryHeader(sh) {
  var banner = sh.getRange(1, 1, 1, 10);
  try { banner.merge(); } catch (e) {}
  banner.setValue('⛳ GolfDude 라운드 요약 · 라운드 × 선수 1행')
    .setBackground(C.title).setFontColor(C.titleInk).setFontWeight('bold')
    .setHorizontalAlignment('center');
  sh.setRowHeight(1, 30);
  var head = ['날짜', '골프장', '코스', '타당 단위', '선수', '총타수', '홀손익', '보너스·니어핀', '최종손익', '라운드ID'];
  sh.getRange(3, 1, 1, head.length).setValues([head])
    .setBackground(C.head).setFontColor(C.headInk).setFontWeight('bold')
    .setHorizontalAlignment('center');
  sh.setFrozenRows(3);
  sh.getRange(FIRST_SUMMARY_ROW, 4, 200, 1).setNumberFormat('#,##0"원"');
  sh.getRange(FIRST_SUMMARY_ROW, 7, 200, 3).setNumberFormat(MONEY_FMT);
}

function setupCumulativeHeader(sh) {
  var banner = sh.getRange(1, 1, 1, 6);
  try { banner.merge(); } catch (e) {}
  banner.setValue('⛳ GolfDude 선수별 누적 · 라운드요약에서 자동 집계')
    .setBackground(C.title).setFontColor(C.titleInk).setFontWeight('bold')
    .setHorizontalAlignment('center');
  sh.setRowHeight(1, 30);
  var head = ['선수', '라운드 수', '누적 손익', '평균 타수', '최고의 하루', '최악의 하루'];
  sh.getRange(3, 1, 1, head.length).setValues([head])
    .setBackground(C.head).setFontColor(C.headInk).setFontWeight('bold')
    .setHorizontalAlignment('center');
  sh.setFrozenRows(3);
  sh.getRange(FIRST_SUMMARY_ROW, 3, 200, 1).setNumberFormat(MONEY_FMT);
  sh.getRange(FIRST_SUMMARY_ROW, 5, 200, 2).setNumberFormat(MONEY_FMT);
}

function nextBlockRow(sh) {
  var last = sh.getLastRow();
  var row = FIRST_BLOCK_ROW;
  while (row <= last) {
    var v = sh.getRange(row, 1).getValue();
    if (v === '' || v === null) break;
    row += BLOCK_ROWS;
  }
  return row;
}

/* ---------------------------------------------------------------- 기록 블록 */

function writeBlock(sh, start, round, holes, summary, players) {
  var byHole = {};
  for (var i = 0; i < holes.length; i++) byHole[Number(holes[i].hole)] = holes[i];

  var par = [], near = [], doubled = [], score = [], net = [];
  for (var s = 0; s < 4; s++) { score.push([]); net.push([]); }
  var npOk = {};

  for (var h = 1; h <= 18; h++) {
    var it = byHole[h] || {};
    var p = Number(it.par || 4);
    par.push(p);
    var seat = (it.nearpin_seat === 0 || it.nearpin_seat) ? Number(it.nearpin_seat) : null;
    if (p !== 3) seat = null;
    near.push(seat === null ? '' : String(players[seat] || ''));
    npOk[h] = !!it.nearpin_ok;
    doubled.push(!!it.doubled);
    for (var k = 0; k < 4; k++) {
      var sc = (it.scores && it.scores[k] !== null && it.scores[k] !== undefined) ? Number(it.scores[k]) : '';
      var nv = (it.net && it.net[k] !== null && it.net[k] !== undefined) ? Number(it.net[k]) : '';
      score[k].push(sc);
      net[k].push(nv);
    }
  }

  var sumOf = function (arr, a, b) {
    var t = 0, cnt = 0;
    for (var x = a; x <= b; x++) if (arr[x - 1] !== '') { t += Number(arr[x - 1]); cnt++; }
    return cnt ? t : '';
  };
  var allSum = function (arr) {
    var t = 0, cnt = 0;
    for (var x = 0; x < 18; x++) if (arr[x] !== '') { t += Number(arr[x]); cnt++; }
    return cnt ? t : '';
  };

  var vals = [];
  var bgs = [];
  var fgs = [];
  var wts = [];
  var algs = [];
  var fmts = [];
  for (var r = 0; r < BLOCK_ROWS; r++) {
    var vr = [], br = [], fr = [], wr = [], ar = [], mr = [];
    for (var c = 0; c < COLS; c++) {
      vr.push('');
      br.push('#FFFFFF');
      fr.push('#0F172A');
      wr.push('normal');
      ar.push('center');
      mr.push('General');
    }
    vals.push(vr); bgs.push(br); fgs.push(fr); wts.push(wr); algs.push(ar); fmts.push(mr);
  }

  /* 1행 제목 */
  var dow = round.dow || '';
  vals[0][0] = round.played_on + (dow ? ' (' + dow + ')' : '') + ' · ' + round.club +
    ' · ' + round.front_course + ' / ' + round.back_course + ' · 타당 ' + fmtWon(round.base_unit) + '원';
  for (var c0 = 0; c0 < COLS; c0++) { bgs[0][c0] = C.title; fgs[0][c0] = C.titleInk; wts[0][c0] = 'bold'; }
  algs[0][0] = 'left';

  /* 2행 머리글 */
  var head = ['홀'];
  for (var n1 = 1; n1 <= 9; n1++) head.push(String(n1));
  head.push('전반');
  for (var n2 = 10; n2 <= 18; n2++) head.push(String(n2));
  head.push('후반', '계');
  for (var c1 = 0; c1 < COLS; c1++) {
    vals[1][c1] = head[c1];
    bgs[1][c1] = C.head; fgs[1][c1] = C.headInk; wts[1][c1] = 'bold';
  }

  /* 3행 Par */
  vals[2][0] = 'Par';
  vals[2][10] = sumOf(par, 1, 9);
  vals[2][20] = sumOf(par, 10, 18);
  vals[2][21] = allSum(par);
  for (var hh = 0; hh < 18; hh++) {
    var col = hh < 9 ? 1 + hh : 11 + (hh - 9);
    vals[2][col] = par[hh];
    if (doubled[hh]) { bgs[2][col] = C.amber; fgs[2][col] = C.amberInk; }
  }
  for (var c2 = 0; c2 < COLS; c2++) wts[2][c2] = 'bold';

  /* 4행 니어핀 */
  vals[3][0] = '니어핀';
  for (var hn = 0; hn < 18; hn++) {
    var cN = hn < 9 ? 1 + hn : 11 + (hn - 9);
    if (par[hn] !== 3) { vals[3][cN] = ''; continue; }
    if (near[hn]) {
      vals[3][cN] = near[hn];
      bgs[3][cN] = npOk[hn + 1] ? C.near : '#F1F5F9';
      fgs[3][cN] = npOk[hn + 1] ? C.nearInk : C.muted;
    } else {
      vals[3][cN] = '–';
      fgs[3][cN] = C.muted;
    }
  }

  /* 5행 배판 */
  vals[4][0] = '배판';
  for (var hd = 0; hd < 18; hd++) {
    var cD = hd < 9 ? 1 + hd : 11 + (hd - 9);
    if (doubled[hd]) {
      vals[4][cD] = '×2';
      bgs[4][cD] = C.amber; fgs[4][cD] = C.amberInk; wts[4][cD] = 'bold';
    }
  }
  vals[4][0] = '배판';
  wts[4][0] = 'bold';

  /* 6~13행 선수별 타수 / 홀 손익 */
  for (var seat2 = 0; seat2 < 4; seat2++) {
    var rS = 5 + seat2 * 2;          /* 0-based: 5,7,9,11 */
    var rN = rS + 1;

    vals[rS][0] = players[seat2] || ('선수' + (seat2 + 1));
    vals[rN][0] = (players[seat2] || ('선수' + (seat2 + 1))) + ' 손익';
    wts[rS][0] = 'bold'; wts[rN][0] = 'bold';
    algs[rS][0] = 'left'; algs[rN][0] = 'left';

    for (var h2 = 0; h2 < 18; h2++) {
      var cx = h2 < 9 ? 1 + h2 : 11 + (h2 - 9);
      var sv = score[seat2][h2];
      var nvv = net[seat2][h2];
      vals[rS][cx] = sv;
      vals[rN][cx] = nvv;
      fmts[rN][cx] = MONEY_FMT;
      if (sv !== '') {
        var d = Number(sv) - par[h2];
        var isNear = (near[h2] && String(near[h2]) === String(players[seat2]));
        if (Number(sv) === 1 || d <= -1) { bgs[rS][cx] = C.birdie; fgs[rS][cx] = C.birdieInk; wts[rS][cx] = 'bold'; }
        else if (d >= 2) { bgs[rS][cx] = C.double; fgs[rS][cx] = C.doubleInk; wts[rS][cx] = 'bold'; }
        else if (isNear) { bgs[rS][cx] = C.near; fgs[rS][cx] = C.nearInk; }
      }
    }
    vals[rS][10] = sumOf(score[seat2], 1, 9);
    vals[rS][20] = sumOf(score[seat2], 10, 18);
    vals[rS][21] = allSum(score[seat2]);
    vals[rN][10] = sumOf(net[seat2], 1, 9);
    vals[rN][20] = sumOf(net[seat2], 10, 18);
    vals[rN][21] = allSum(net[seat2]);
    wts[rS][10] = 'bold'; wts[rS][20] = 'bold'; wts[rS][21] = 'bold';
    fmts[rN][10] = MONEY_FMT; fmts[rN][20] = MONEY_FMT; fmts[rN][21] = MONEY_FMT;
  }

  /* 14행 빈 줄 */
  for (var c3 = 0; c3 < COLS; c3++) bgs[13][c3] = '#FFFFFF';

  /* 15행 정산요약 머리글 */
  vals[14][0] = '정산요약';
  vals[14][1] = '총타수';
  vals[14][6] = '홀손익';
  vals[14][11] = '보너스·니어핀';
  vals[14][16] = '최종손익';
  for (var c4 = 0; c4 < COLS; c4++) { bgs[14][c4] = C.mint; wts[14][c4] = 'bold'; fgs[14][c4] = '#0F766E'; }

  /* 16~19행 선수 요약 */
  var rowsP = summary.players || [];
  for (var sp = 0; sp < 4; sp++) {
    var rp = 15 + sp;
    var one = rowsP[sp] || {};
    vals[rp][0] = players[sp] || one.name || '';
    vals[rp][1] = numOrBlank(one.strokes);
    vals[rp][6] = numOrBlank(one.base);
    vals[rp][11] = numOrBlank((Number(one.bonus) || 0) + (Number(one.nearpin) || 0));
    vals[rp][16] = numOrBlank(one.final);
    algs[rp][0] = 'left';
    wts[rp][0] = 'bold';
    fmts[rp][6] = MONEY_FMT; fmts[rp][11] = MONEY_FMT; fmts[rp][16] = MONEY_FMT;
    wts[rp][16] = 'bold';
  }

  /* 20행 합계 검증 */
  var sumBase = 0, sumBonus = 0, sumFinal = 0;
  for (var q = 0; q < rowsP.length; q++) {
    sumBase += Number(rowsP[q].base) || 0;
    sumBonus += (Number(rowsP[q].bonus) || 0) + (Number(rowsP[q].nearpin) || 0);
    sumFinal += Number(rowsP[q].final) || 0;
  }
  vals[19][0] = '합계 검증';
  vals[19][1] = (summary.balanced === false || sumFinal !== 0) ? '⚠ 4인 합계가 0원이 아닙니다' : '4인 합계 0원 ✓';
  vals[19][6] = sumBase;
  vals[19][11] = sumBonus;
  vals[19][16] = sumFinal;
  for (var c5 = 0; c5 < COLS; c5++) { bgs[19][c5] = C.zero; wts[19][c5] = 'bold'; }
  algs[19][0] = 'left';
  fgs[19][1] = sumFinal === 0 ? C.nearInk : C.doubleInk;
  fmts[19][6] = MONEY_FMT; fmts[19][11] = MONEY_FMT; fmts[19][16] = MONEY_FMT;

  /* 쓰기 */
  var block = sh.getRange(start, 1, BLOCK_ROWS, COLS);
  block.setValues(vals);
  block.setBackgrounds(bgs);
  block.setFontColors(fgs);
  block.setFontWeights(wts);
  block.setHorizontalAlignments(algs);
  block.setNumberFormats(fmts);
  block.setFontSize(10);
  block.setVerticalAlignment('middle');
  block.setBorder(true, true, true, true, true, true, false, false, C.line, SpreadsheetApp.BorderStyle.SOLID);

  /* 제목 줄 병합 + 높이 */
  try {
    sh.getRange(start, 1, 1, COLS).merge();
    sh.getRange(start, 1).setHorizontalAlignment('left').setFontSize(11);
  } catch (e) {}
  sh.setRowHeight(start, 30);
  for (var rr = 1; rr < BLOCK_ROWS; rr++) sh.setRowHeight(start + rr, 22);

  /* 블록 마지막 줄 아래 굵은 구분선 */
  sh.getRange(start + BLOCK_ROWS - 1, 1, 1, COLS)
    .setBorder(null, null, null, null, null, null, true, null, '#0F766E', SpreadsheetApp.BorderStyle.SOLID_MEDIUM);
}

function numOrBlank(v) {
  return (v === null || v === undefined || v === '') ? '' : Number(v);
}

function fmtWon(n) {
  var v = Math.round(Number(n) || 0);
  return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/* ---------------------------------------------------------------- 라운드요약 */

function writeSummaryRows(sh, round, summary, players) {
  var start = Math.max(FIRST_SUMMARY_ROW, sh.getLastRow() + 1);
  var rowsP = summary.players || [];
  var out = [];
  for (var i = 0; i < 4; i++) {
    var p = rowsP[i] || {};
    out.push([
      round.played_on,
      round.club,
      round.front_course + ' / ' + round.back_course,
      Number(round.base_unit) || '',
      players[i] || p.name || '',
      numOrBlank(p.strokes),
      numOrBlank(p.base),
      numOrBlank((Number(p.bonus) || 0) + (Number(p.nearpin) || 0)),
      numOrBlank(p.final),
      round.id || ''
    ]);
  }
  var range = sh.getRange(start, 1, out.length, 10);
  range.setValues(out);
  range.setVerticalAlignment('middle');
  range.setBorder(true, true, true, true, true, true, false, false, C.line, SpreadsheetApp.BorderStyle.SOLID);
}

/* ---------------------------------------------------------------- 누적 */

function refreshCumulative(cum, sum) {
  var last = sum.getLastRow();
  var names = [];
  if (last >= FIRST_SUMMARY_ROW) {
    var body = sum.getRange(FIRST_SUMMARY_ROW, 5, last - FIRST_SUMMARY_ROW + 1, 1).getValues();
    for (var i = 0; i < body.length; i++) {
      var n = String(body[i][0] || '').trim();
      if (n && names.indexOf(n) < 0) names.push(n);
    }
  }

  var clearTo = Math.max(cum.getLastRow(), FIRST_SUMMARY_ROW + names.length + 10);
  if (clearTo >= FIRST_SUMMARY_ROW) {
    cum.getRange(FIRST_SUMMARY_ROW, 1, clearTo - FIRST_SUMMARY_ROW + 1, 6).clearContent();
  }

  for (var k = 0; k < names.length; k++) {
    var r = FIRST_SUMMARY_ROW + k;
    cum.getRange(r, 1).setValue(names[k]).setFontWeight('bold');
    cum.getRange(r, 2).setFormula("=COUNTIF('" + TAB_SUMMARY + "'!$E:$E,$A" + r + ")");
    cum.getRange(r, 3).setFormula("=SUMIF('" + TAB_SUMMARY + "'!$E:$E,$A" + r + ",'" + TAB_SUMMARY + "'!$I:$I)");
    cum.getRange(r, 4).setFormula("=IFERROR(AVERAGEIF('" + TAB_SUMMARY + "'!$E:$E,$A" + r + ",'" + TAB_SUMMARY + "'!$F:$F),\"\")");
    cum.getRange(r, 5).setFormula("=IFERROR(MAXIFS('" + TAB_SUMMARY + "'!$I:$I,'" + TAB_SUMMARY + "'!$E:$E,$A" + r + "),\"\")");
    cum.getRange(r, 6).setFormula("=IFERROR(MINIFS('" + TAB_SUMMARY + "'!$I:$I,'" + TAB_SUMMARY + "'!$E:$E,$A" + r + "),\"\")");
    cum.getRange(r, 3).setNumberFormat(MONEY_FMT);
    cum.getRange(r, 5, 1, 2).setNumberFormat(MONEY_FMT);
  }
}

/* ---------------------------------------------------------------- 점검용 */

/** 편집기에서 한 번 실행하면 탭·다음 블록 위치를 로그로 보여 줍니다. */
function check() {
  var ss = null;
  try { ss = book(); } catch (e) { ss = null; }
  Logger.log('spreadsheet: %s', ss ? ss.getName() + ' (' + ss.getId() + ')' : '아직 연결되지 않음 — setup 을 실행하세요');
  if (!ss) return;
  var rec = ss.getSheetByName(TAB_RECORDS);
  ['기록', '라운드요약', '누적'].forEach(function (t) {
    var s = ss.getSheetByName(t);
    Logger.log('%s 탭: %s (마지막 행 %s)', t, s ? '있음' : '없음', s ? s.getLastRow() : '-');
  });
  Logger.log('다음 기록 블록 시작 행: %s', rec ? nextBlockRow(rec) : '-');
  Logger.log('TOKEN 이 기본값이면 반드시 바꾸세요: %s', TOKEN === 'CHANGE-ME-golfdude' ? '아직 기본값' : '설정됨');
}
