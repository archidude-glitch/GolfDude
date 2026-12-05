/* GolfDude · 앱 화면 (순수 로컬 · IndexedDB)
 *
 * 정산 규칙은 engine.js, 저장은 db.js, 구글 시트 전송은 sync.js.
 * 여기서는 화면과 입력만 다룬다. 서버가 없으므로 모든 값은 이 기기에 남는다.
 */
(function () {
  "use strict";

  var E = window.GolfEngine, DB = window.GolfDB, SYNC = window.GolfSync, CSV = window.GolfCSV, SHARE = window.GolfShare;
  var APP_VERSION = "1.1.2";
  var DOW = ["일", "월", "화", "수", "목", "금", "토"];
  var CODE_URL = "https://github.com/archidude-glitch/GolfDude/blob/main/apps_script.gs";
  var RAW_URL = "https://raw.githubusercontent.com/archidude-glitch/GolfDude/main/apps_script.gs";

  var S = {
    view: "setup",
    clubs: [],
    baseClubs: [],
    customs: [],
    listOpen: true,
    parOverrides: {},
    coursesMeta: null,
    rounds: [],
    round: null,
    club: null,
    frontIdx: 0,
    backIdx: 1,
    draftOverride: {},
    unit: 2000,
    today: "",
    hp: { hole: null },
    boardMode: "rel",
    addPars: [4, 4, 4, 4, 4, 4, 4, 4, 4],
    lastSetup: null,
    cfg: { url: "", token: "" },
    advOpen: false,
    pendingCount: 0,
    persist: null,
    swReg: null,
    swWaiting: false
  };

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }
  function clear(node) { while (node && node.firstChild) node.removeChild(node.firstChild); }
  function nowISO() { return new Date().toISOString(); }

  function won(n) {
    var v = Math.abs(Math.round(n));
    return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }
  function signed(n) {
    if (!n) return "0";
    return (n > 0 ? "+" : "−") + won(n);
  }
  function todayKST() {
    var d = new Date();
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }
  function pad2(n) { return (n < 10 ? "0" : "") + n; }
  function dowOf(dayStr) {
    var p = String(dayStr || "").split("-");
    if (p.length !== 3) return "";
    var d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
    if (isNaN(d.getTime())) return "";
    return DOW[d.getDay()];
  }
  function newId() {
    return "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  var toastTimer = null;
  function toast(msg) {
    var t = $("toast");
    clear(t);
    t.appendChild(document.createTextNode(msg));
    t.classList.add("on");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove("on"); }, 2800);
  }

  /* ------------------------------------------------ 골프장 */
  function normKey(s) {
    s = String(s || "");
    if (s.normalize) s = s.normalize("NFKC");
    s = s.toUpperCase();
    s = s.replace(/골프클럽|컨트리클럽|골프장|리조트|CC|GC/g, "");
    return s.replace(/[^0-9A-Z가-힣]/g, "");
  }
  function sortClubs(list) {
    return list.slice().sort(function (a, b) {
      var ha = /^[가-힣]/.test(a.club) ? 0 : 1;
      var hb = /^[가-힣]/.test(b.club) ? 0 : 1;
      if (ha !== hb) return ha - hb;
      return a.club < b.club ? -1 : (a.club > b.club ? 1 : 0);
    });
  }
  function overrideKey(club, course) { return String(club) + "|" + String(course); }

  function normalizeClub(c) {
    var courses = (c.courses || []).map(function (x) {
      var name, pars, par, overridden = false;
      if (Object.prototype.toString.call(x) === "[object Array]") {
        name = x[0];
        pars = (x[1] || []).slice();
      } else {
        name = x.name;
        pars = (x.pars || []).slice();
      }
      var ov = S.parOverrides[overrideKey(c.club, name)];
      if (ov && ov.length === pars.length) { pars = ov.slice(); overridden = true; }
      par = pars.reduce(function (a, b) { return a + b; }, 0);
      return { name: name, pars: pars, par: par, overridden: overridden };
    });
    return {
      club: c.club,
      region: c.region || "",
      holes: c.holes || 18,
      courses: courses,
      custom: !!c.custom,
      verified: c.verified || "",
      aliases: (c.aliases || []).slice()
    };
  }
  function setClubs(list) {
    S.clubs = sortClubs((list || []).map(normalizeClub));
  }
  function findClub(name) {
    var k = normKey(name);
    for (var i = 0; i < S.clubs.length; i++) if (normKey(S.clubs[i].club) === k) return S.clubs[i];
    return null;
  }
  function searchClubs(q) {
    var raw = String(q || "").replace(/\s+/g, "");
    if (!raw) return S.clubs.slice();
    var k = normKey(q);
    var out = [];
    for (var i = 0; i < S.clubs.length; i++) {
      var c = S.clubs[i];
      var aliasHit = (c.aliases || []).some(function (a) {
        return (k && normKey(a).indexOf(k) >= 0) || String(a).replace(/\s+/g, "").indexOf(raw) >= 0;
      });
      if ((k && normKey(c.club).indexOf(k) >= 0) || c.club.replace(/\s+/g, "").indexOf(raw) >= 0 ||
          (c.region || "").indexOf(raw) >= 0 || aliasHit) {
        out.push(c);
      }
    }
    return out;
  }

  /* ------------------------------------------------ 화면 전환 */
  function showView(name) {
    S.view = name;
    $("viewSetup").hidden = name !== "setup";
    $("viewRound").hidden = name !== "round";
    $("viewRecords").hidden = name !== "records";
    $("viewSettings").hidden = name !== "settings";
    $("actionBar").hidden = name !== "round";
    var appEl = document.querySelector(".app");
    if (appEl) appEl.classList.toggle("round-lock", name === "round");
    $("btnRecords").classList.toggle("on", name === "records");
    $("btnNew").classList.toggle("on", name === "setup");
    $("btnSettings").classList.toggle("on", name === "settings");
    window.scrollTo(0, 0);
    if ($("roundScroll")) $("roundScroll").scrollTop = 0;
    if (name === "settings") renderSettings();
  }

  /* ------------------------------------------------ 설정 화면 */
  function renderClubList() {
    var box = $("clubList");
    clear(box);
    var q = $("clubQ").value.trim();
    if (S.club && !S.listOpen && !q) {
      /* 골라 둔 골프장은 한 줄로 접어 두고, [변경]으로 다시 펼친다. */
      var row = el("div", "clubrow picked selrow");
      var picked = el("span");
      picked.style.display = "block";
      picked.style.minWidth = "0";
      picked.appendChild(el("span", "cn", S.club.club));
      picked.appendChild(el("span", "cr", (S.club.region || "지역 미상") + " · " + S.club.courses.length + "개 코스" + (S.club.custom ? " · 직접 추가" : "")));
      row.appendChild(picked);
      var chg = el("button", "chgbtn", "변경");
      chg.type = "button";
      chg.addEventListener("click", function () {
        S.listOpen = true;
        renderClubList();
        $("clubQ").focus();
      });
      row.appendChild(chg);
      box.appendChild(row);
      $("clubCount").textContent = "전체 " + S.clubs.length + "곳 중 선택했어요 · [변경]으로 다시 찾을 수 있어요";
      return;
    }
    var list = searchClubs($("clubQ").value);
    if (!list.length) {
      var e = el("div", "empty", S.clubs.length
        ? "찾는 골프장이 없어요.\n아래 [＋ 목록에 없는 골프장 추가]로 넣어 주세요."
        : "골프장 목록을 아직 불러오지 못했어요.\n인터넷이 되는 곳에서 앱을 한 번 열어 주세요.");
      e.style.whiteSpace = "pre-line";
      box.appendChild(e);
    }
    list.forEach(function (c) {
      var b = el("button", "clubrow" + (S.club && S.club.club === c.club ? " picked" : ""));
      b.type = "button";
      var left = el("span");
      left.style.display = "block";
      left.style.minWidth = "0";
      left.appendChild(el("span", "cn", c.club));
      left.appendChild(el("span", "cr", (c.region || "지역 미상") + " · " + c.courses.length + "개 코스" + (c.custom ? " · 직접 추가" : "")));
      b.appendChild(left);
      b.appendChild(el("span", "flag", S.club && S.club.club === c.club ? "✓" : ""));
      b.addEventListener("click", function () { pickClub(c); });
      box.appendChild(b);
    });
    $("clubCount").textContent = q
      ? "검색 결과 " + list.length + "곳"
      : "가나다순 · 전체 " + S.clubs.length + "곳 (목록에 없으면 직접 추가)";
  }

  function pickClub(c) {
    S.club = c;
    S.listOpen = false;
    S.draftOverride = {};
    /* 코스는 자동으로 채우지 않는다 — 사용자가 직접 고르도록 빈칸으로 연다. */
    S.frontIdx = null;
    S.backIdx = null;
    renderClubList();
    renderCourses();
    $("courseField").hidden = false;
  }

  function renderCourses() {
    var c = S.club;
    var fs = $("frontSel"), bs = $("backSel");
    clear(fs); clear(bs);
    function placeholder(sel, label) {
      var o = document.createElement("option");
      o.value = "";
      o.textContent = label;
      sel.appendChild(o);
    }
    placeholder(fs, "전반 코스 선택");
    placeholder(bs, "후반 코스 선택");
    c.courses.forEach(function (course, i) {
      var o1 = document.createElement("option"); o1.value = String(i); o1.textContent = course.name + " (Par " + course.par + ")";
      fs.appendChild(o1);
      var o2 = document.createElement("option"); o2.value = String(i); o2.textContent = course.name + " (Par " + course.par + ")";
      bs.appendChild(o2);
    });
    fs.value = S.frontIdx === null ? "" : String(S.frontIdx);
    bs.value = S.backIdx === null ? "" : String(S.backIdx);
    fs.classList.toggle("blank", S.frontIdx === null);
    bs.classList.toggle("blank", S.backIdx === null);
    $("frontPick").classList.remove("needs");
    $("backPick").classList.remove("needs");
    var p = currentPars();
    $("courseMeta").textContent = p
      ? "18홀 · Par " + (p.front.reduce(function (a, b) { return a + b; }, 0) + p.back.reduce(function (a, b) { return a + b; }, 0))
      : "18홀 · Par —";
    renderParStrip();
  }

  function currentPars() {
    var c = S.club;
    if (!c) return null;
    var f = c.courses[S.frontIdx], b = c.courses[S.backIdx];
    if (!f || !b) return null;
    var fp = (S.draftOverride["0"] || f.pars).slice();
    var bp = (S.draftOverride["1"] || b.pars).slice();
    return { front: fp, back: bp, parAll: fp.concat(bp), frontName: f.name, backName: b.name };
  }

  function renderParStrip() {
    var p = currentPars();
    var strip = $("parStrip");
    clear(strip);
    if (!p) { strip.hidden = true; return; }
    strip.hidden = false;
    var head = el("div", "ps-head");
    head.appendChild(el("span", null, p.frontName + " · Par " + p.front.reduce(function (a, b) { return a + b; }, 0)));
    head.appendChild(el("span", null, p.backName + " · Par " + p.back.reduce(function (a, b) { return a + b; }, 0)));
    strip.appendChild(head);
    var grid = el("div", "pargrid");
    for (var i = 0; i < 18; i++) {
      (function (idx) {
        var cell = el("button", "parcell tap");
        cell.type = "button";
        cell.appendChild(el("div", "pn", String(idx + 1)));
        cell.appendChild(el("div", "pp", String(p.parAll[idx])));
        cell.addEventListener("click", function () { openParPicker(idx); });
        grid.appendChild(cell);
      })(i);
    }
    strip.appendChild(grid);
  }

  function openParPicker(idx) {
    var p = currentPars();
    var cur = p.parAll[idx];
    var box = $("pickBox");
    clear(box);
    box.appendChild(el("h3", null, idx + 1 + "번홀 파(Par)"));
    box.appendChild(el("div", "sub", "이 코스의 " + (idx < 9 ? p.frontName : p.backName) + " 기준입니다. 고친 값은 이 기기에 저장됩니다."));
    var list = el("div", "picklist");
    [3, 4, 5, 6, 7].forEach(function (v) {
      var b = el("button", cur === v ? "on" : "", "Par " + v);
      b.type = "button";
      b.addEventListener("click", function () {
        var which = idx < 9 ? "0" : "1";
        var base = (which === "0" ? p.front : p.back).slice();
        base[idx % 9] = v;
        S.draftOverride[which] = base;
        closePick();
        renderParStrip();
        saveParOverride(idx, v);
      });
      list.appendChild(b);
    });
    box.appendChild(list);
    var act = el("div", "sheet-actions");
    var cancel = el("button", "btn", "닫기");
    cancel.type = "button";
    cancel.addEventListener("click", closePick);
    act.appendChild(cancel);
    box.appendChild(act);
    $("pickVeil").classList.add("on");
  }

  function saveParOverride(idx, par) {
    var p = currentPars();
    var course = idx < 9 ? p.frontName : p.backName;
    var pars = idx < 9 ? p.front : p.back;
    var key = overrideKey(S.club.club, course);
    S.parOverrides[key] = pars.slice();
    DB.setMeta("par_overrides", S.parOverrides).then(function () { return reloadClubs(); })
      .then(function () { toast(course + " 파를 저장했어요"); })
      .catch(function (e) { toast("파를 저장하지 못했어요 · " + e.message); });
  }

  function baseClubs() {
    if (S.baseClubs && S.baseClubs.length) return S.baseClubs;
    if (S.coursesMeta && S.coursesMeta.clubs) return S.coursesMeta.clubs;
    return [];
  }

  function reloadClubs() {
    var current = S.club ? S.club.club : "";
    setClubs(baseClubs().concat(S.customs));
    if (current) {
      var again = findClub(current);
      if (again) S.club = again;
    }
    S.draftOverride = {};
    renderClubList();
    if (S.club) renderCourses();
  }

  function setUnit(v) {
    S.unit = Number(v) || 0;
    $("unitInput").value = S.unit || "";
    document.querySelectorAll("[data-unit]").forEach(function (b) {
      b.classList.toggle("on", Number(b.getAttribute("data-unit")) === S.unit);
    });
    $("unitHint").textContent = S.unit >= 100
      ? "배판(파3 더블보기·파4↑ 트리플보기 이상, 또는 버디 이하) 홀 단위 " + won(S.unit * 2) + "원 · 홀인원은 다른 3명이 각 +5타분(" + won(S.unit * 2 * 5) + "원) · 이글은 각 +3타분(" + won(S.unit * 2 * 3) + "원) · 파3 니어핀은 파 +1타분 / 버디 이하 +2타분 (배판 기준)"
      : "타당 단위금액을 입력해 주세요.";
  }

  /* 티오프 시간 선택 — 오전/오후 · 1~12시 · 00~59분, 3칸 스크롤러 */
  var TEE_DEFAULT = "07:00";

  function buildTeeSelects() {
    var ap = $("teeAmpm"), hr = $("teeHour"), mi = $("teeMin");
    if (!ap || !hr || !mi) return;
    clear(ap); clear(hr); clear(mi);
    var ampm = [["am", "오전"], ["pm", "오후"]];
    for (var i = 0; i < ampm.length; i++) {
      var oa = document.createElement("option");
      oa.value = ampm[i][0];
      oa.textContent = ampm[i][1];
      ap.appendChild(oa);
    }
    for (var h = 1; h <= 12; h++) {
      var oh = document.createElement("option");
      oh.value = String(h);
      oh.textContent = h + "시";
      hr.appendChild(oh);
    }
    for (var m = 0; m < 60; m++) {
      var om = document.createElement("option");
      om.value = String(m);
      om.textContent = pad2(m) + "분";
      mi.appendChild(om);
    }
  }

  /* 3칸 → 내부 저장형식 24시간 "HH:MM" */
  function readTeeOff() {
    var ap = $("teeAmpm"), hr = $("teeHour"), mi = $("teeMin");
    if (!ap || !hr || !mi) return "";
    var h12 = Number(hr.value) || 12;
    var h24 = (h12 % 12) + (ap.value === "pm" ? 12 : 0);
    return pad2(h24) + ":" + pad2(Number(mi.value) || 0);
  }

  /* 내부 저장형식 24시간 "HH:MM" → 3칸 */
  function setTeeOff(v) {
    var mt = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(v || "").trim());
    var h24 = mt ? Number(mt[1]) : 7;
    var m = mt ? Number(mt[2]) : 0;
    $("teeAmpm").value = h24 < 12 ? "am" : "pm";
    $("teeHour").value = String(h24 % 12 === 0 ? 12 : h24 % 12);
    $("teeMin").value = String(m);
  }

  function setupDefaults() {
    S.today = todayKST();
    $("playedOn").value = S.today;
    $("unitInput").value = S.unit;
    setUnit(S.unit);
    buildTeeSelects();
    setTeeOff(S.lastSetup && S.lastSetup.teeOff ? S.lastSetup.teeOff : TEE_DEFAULT);
    if (S.lastSetup && S.lastSetup.players) {
      for (var i = 0; i < 4; i++) $("p" + i).value = S.lastSetup.players[i] || "";
      var c = findClub(S.lastSetup.club);
      if (c) pickClub(c);          /* 골프장만 기억 · 코스는 빈칸으로 */
      if (S.lastSetup.base_unit) setUnit(S.lastSetup.base_unit);
    }
    renderClubList();
    if (!$("p0").value) $("p0").value = "정민";
  }

  /* ------------------------------------------------ 게임 시작 */
  function startGame() {
    var p = currentPars();
    if (!S.club) { toast("골프장을 골라 주세요"); return; }
    if (!p) {
      if (S.frontIdx === null) $("frontPick").classList.add("needs");
      if (S.backIdx === null) $("backPick").classList.add("needs");
      if (S.frontIdx === null) toast("전반 코스를 선택해 주세요");
      else toast("후반 코스를 선택해 주세요");
      return;
    }
    var names = [$("p0").value.trim(), $("p1").value.trim(), $("p2").value.trim(), $("p3").value.trim()];
    for (var i = 0; i < 4; i++) if (!names[i]) { toast("플레이어 " + (i + 1) + " 이름을 입력해 주세요"); return; }
    if (new Set(names).size !== 4) { toast("플레이어 이름이 겹칩니다"); return; }
    var unit = Number($("unitInput").value);
    if (!unit || unit < 100) { toast("타당 단위금액을 입력해 주세요"); return; }
    var date = $("playedOn").value || S.today;
    var teeOff = readTeeOff();

    var holes = [];
    for (var n = 1; n <= 18; n++) {
      holes.push({
        hole: n,
        par: n <= 9 ? p.front[n - 1] : p.back[n - 10],
        scores: [null, null, null, null],
        nearpin_seat: null
      });
    }
    var round = {
      id: newId(),
      played_on: date,
      dow: dowOf(date),
      club: S.club.club,
      region: S.club.region,
      front_course: p.frontName,
      back_course: p.backName,
      teeOff: teeOff,
      players: names.map(function (nm) { return { name: nm }; }),
      base_unit: unit,
      pars: { front: p.front.slice(), back: p.back.slice() },
      holes: holes,
      status: "live",
      created_at: nowISO(),
      updated_at: nowISO(),
      synced_at: null,
      sheet_block_row: null
    };
    var btn = $("btnStart");
    btn.disabled = true;
    DB.putRound(round).then(function () {
      return DB.setMeta("last_setup", {
        players: names, club: round.club, front_course: round.front_course,
        back_course: round.back_course, base_unit: unit, teeOff: teeOff
      });
    }).then(function () {
      S.lastSetup = { players: names, club: round.club, front_course: round.front_course, back_course: round.back_course, base_unit: unit, teeOff: teeOff };
      S.rounds.unshift(round);
      S.round = round;
      btn.disabled = false;
      showView("round");
      renderRound();
      toast("게임을 시작했어요 · " + round.club);
    }).catch(function (e) {
      btn.disabled = false;
      toast("시작하지 못했어요 · " + e.message);
    });
  }

  /* ------------------------------------------------ 저장 */
  function replaceInRounds(r) {
    for (var i = 0; i < S.rounds.length; i++) if (S.rounds[i].id === r.id) { S.rounds[i] = r; return; }
    S.rounds.unshift(r);
  }

  function saveRound(flagMsg) {
    if (!S.round) return Promise.resolve();
    S.round.updated_at = nowISO();
    setSaveFlag(flagMsg || "저장 중…", "busy");
    return DB.putRound(S.round).then(function () {
      replaceInRounds(S.round);
      setSaveFlag("저장됨 ✓");
    }).catch(function (e) {
      setSaveFlag("저장 실패", "bad");
      toast("저장하지 못했어요 · " + e.message);
      throw e;
    });
  }

  /* ------------------------------------------------ 파일 저장(엑셀·시트용 CSV) */
  function settleOf(round) {
    var names = (round.players || []).map(function (p) { return typeof p === "string" ? p : ((p && p.name) || ""); });
    return E.settleRound(round.base_unit, round.holes, names);
  }

  /* 라운드 하나 → GolfDude_YYYY-MM-DD_골프장명.csv */
  function saveRoundFile(round) {
    if (!round) { toast("먼저 라운드를 열어 주세요"); return; }
    try {
      var name = CSV.save(CSV.roundCSV(round, settleOf(round)), CSV.roundFilename(round));
      toast("파일을 저장했어요 · " + name);
    } catch (e) {
      toast("파일을 만들지 못했어요 · " + ((e && e.message) || e));
    }
  }

  /* 전체 기록 → GolfDude_전체기록_YYYY-MM-DD.csv */
  function saveHistoryFile() {
    try {
      var rows = S.rounds.map(briefOf);
      if (!rows.length) { toast("내려받을 기록이 아직 없어요"); return; }
      var name = CSV.save(CSV.historyCSV(rows), CSV.historyFilename());
      toast("파일을 저장했어요 · " + name);
    } catch (e) {
      toast("파일을 만들지 못했어요 · " + ((e && e.message) || e));
    }
  }

  /* ------------------------------------------------ 친구 공유 */
  function playerNames(round) {
    return ((round && round.players) || []).map(function (p) {
      return typeof p === "string" ? p : ((p && p.name) || "");
    });
  }

  function shareToast(out) {
    if (!out) return;
    if (out.mode === "copied") toast("공유 링크가 복사됐어요! 카톡에 붙여넣기 하세요");
    else if (out.mode === "failed") toast("공유 링크를 준비하지 못했어요 · 잠시 뒤 다시 눌러 주세요");
  }

  function shareRoundNow(round) {
    if (!round) { toast("공유할 라운드가 없어요"); return; }
    var res = E.settleRound(round.base_unit, round.holes, playerNames(round));
    SHARE.shareRound(round, res).then(shareToast).catch(function () {
      toast("공유 링크를 준비하지 못했어요");
    });
  }

  function shareAppLink() {
    SHARE.shareApp().then(shareToast).catch(function () {
      toast("공유 링크를 준비하지 못했어요");
    });
  }

  function isStandalone() {
    try {
      if (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) return true;
    } catch (e) { /* ignore */ }
    return !!(window.navigator && window.navigator.standalone);
  }

  function closeShareReceive() {
    $("shareVeil").classList.remove("on");
    SHARE.clearHash();            /* 새로고침해도 다시 뜨지 않게 */
  }

  /* 친구가 보낸 라운드 저장 — 같은 id면 갱신(중복 없음), 원하면 새 id로 한 건 더 */
  function saveSharedRound(round, asNew) {
    var copy = JSON.parse(JSON.stringify(round));
    if (asNew) copy.id = newId();
    copy.synced_at = null;
    copy.sheet_block_row = null;
    copy.updated_at = nowISO();
    if (!copy.created_at) copy.created_at = nowISO();
    if (!copy.pars) copy.pars = { front: [], back: [] };
    return DB.putRound(copy).then(function () {
      replaceInRounds(copy);
      closeShareReceive();
      showView("records");
      loadRecords();
      toast(asNew ? "새 라운드로 저장했어요 · 기록에 바로 반영" : "내 GolfDude에 저장했어요 · 기록에 바로 반영");
    }).catch(function (e) {
      toast("저장하지 못했어요 · " + ((e && e.message) || e));
      throw e;
    });
  }

  function openShareReceive(round) {
    var box = $("shareBox");
    clear(box);
    var res = E.settleRound(round.base_unit, round.holes, playerNames(round));
    var total = (round.holes || []).length;
    var entered = 0;
    (round.holes || []).forEach(function (h) {
      if ((h.scores || []).some(function (x) { return x !== null && x !== undefined; })) entered++;
    });
    var fin = round.status === "finalized";

    box.appendChild(el("div", "sh-eyebrow", "친구가 보낸 라운드"));
    box.appendChild(el("h3", null, round.club || "골프장"));
    box.appendChild(el("div", "sub", (round.played_on || "") + " (" + (round.dow || dowOf(round.played_on)) + ") · " +
      round.front_course + " / " + round.back_course + " · 타당 " + won(round.base_unit) + "원"));

    var tags = el("div", "sharetags");
    tags.appendChild(el("span", "status " + (fin ? "done" : "live"), fin ? "확정" : "진행 중"));
    tags.appendChild(el("span", "status", entered + "/" + total + "홀 입력"));
    if (entered && res.balanced) tags.appendChild(el("span", "status synced", "4인 합계 0원"));
    box.appendChild(tags);

    var head = el("div", "sumrow head");
    head.appendChild(el("div", null, "플레이어"));
    head.appendChild(el("div", "v", "타수"));
    head.appendChild(el("div", "v", "손익"));
    box.appendChild(head);
    res.players.forEach(function (p) {
      var row = el("div", "sumrow");
      row.appendChild(el("div", "sn", playerNames(round)[p.seat]));
      row.appendChild(el("div", "v", p.strokes ? p.strokes + "타" : "—"));
      var v = el("div", "v " + (p.final > 0 ? "up" : (p.final < 0 ? "down" : "")));
      v.textContent = signed(p.final);
      row.appendChild(v);
      box.appendChild(row);
    });

    if (!isStandalone()) {
      var hint = el("div", "shareinstallhint");
      hint.appendChild(el("b", null, "홈 화면에 설치하는 법"));
      hint.appendChild(el("div", null, "갤럭시 Chrome · ⋮ → 설치 및 바로가기 만들기 → 설치"));
      hint.appendChild(el("div", null, "아이폰 Safari · 공유 → 홈 화면에 추가"));
      box.appendChild(hint);
    }

    var foot = el("div");
    box.appendChild(foot);

    DB.getRound(round.id).then(function (existing) {
      var acts = el("div", "sheet-actions");
      var close = el("button", "btn", "닫기");
      close.type = "button";
      close.addEventListener("click", closeShareReceive);
      acts.appendChild(close);
      var save = el("button", "btn primary", existing ? "최신 내용으로 덮어쓰기" : "내 GolfDude에 저장하기");
      save.type = "button";
      save.addEventListener("click", function () {
        save.disabled = true;
        save.textContent = "저장 중…";
        saveSharedRound(round, false).catch(function () {
          save.disabled = false;
          save.textContent = existing ? "최신 내용으로 덮어쓰기" : "내 GolfDude에 저장하기";
        });
      });
      acts.appendChild(save);
      foot.appendChild(acts);

      if (existing) {
        foot.appendChild(el("div", "okbox", "이미 내 기록에 있는 라운드예요. 같은 링크를 다시 저장해도 중복되지 않고 최신 내용으로 갱신됩니다."));
        var asNew = el("button", "btn sm sharefull", "내 기록에 새 라운드로 따로 저장");
        asNew.type = "button";
        asNew.style.marginTop = "8px";
        asNew.addEventListener("click", function () {
          asNew.disabled = true;
          saveSharedRound(round, true).catch(function () { asNew.disabled = false; });
        });
        foot.appendChild(asNew);
      }
      foot.appendChild(el("div", "hint", "저장하면 이 기기의 기록·누적 탭에 바로 반영됩니다. 내 구글 시트로 보내지 않은 상태로 남습니다."));
      $("shareVeil").classList.add("on");
    }).catch(function (e) {
      toast("받은 라운드를 열지 못했어요 · " + e.message);
    });
  }

  /* #share=… 링크로 앱이 열렸는지 확인 */
  function handleShareLink() {
    var token = SHARE.readHash();
    if (!token) return false;
    var out = SHARE.decode(token);
    if (!out.ok) {
      SHARE.clearHash();
      toast("공유 링크를 읽지 못했어요 · " + (out.error || "형식 오류"));
      return false;
    }
    openShareReceive(out.round);
    return true;
  }

  /* ------------------------------------------------ 스코어카드 */
  function computeRound() {
    if (!S.round) return null;
    return E.settleRound(S.round.base_unit, S.round.holes, S.round.players.map(function (p) { return p.name; }));
  }

  function renderRound() {
    if (!S.round) return;
    var res = computeRound();
    renderMoneyBar(res);
    renderBoardHead();
    renderBoard(res);
    renderTotals(res);
    $("bhClub").textContent = S.round.club;
    var fin = S.round.status === "finalized";
    var sheetOn = !!(S.cfg.url && S.cfg.token);
    var fb = $("btnFinalize");
    fb.className = "abtn " + (fin ? "" : "primary");
    clear(fb);
    fb.appendChild(el("span", "ico", fin ? "✎" : "✔"));
    fb.appendChild(el("span", null, fin ? "수정 열기" : "라운드 확정"));

    var fsv = $("btnSaveFile");
    fsv.hidden = !fin;
    fsv.querySelector("span:last-child").textContent = "파일 저장";

    var shb = $("btnSheet");
    shb.hidden = !sheetOn;
    shb.querySelector("span:last-child").textContent = S.round.synced_at ? "시트 기록됨" : "시트 올리기";
    setBoardModeUI();
  }

  /* 상대타수 / 실제타수 2칸 세그먼트 토글 상태 */
  function setBoardModeUI() {
    var box = $("boardMode");
    if (!box) return;
    box.setAttribute("data-mode", S.boardMode);
    var opts = box.querySelectorAll(".mt-opt");
    for (var i = 0; i < opts.length; i++) {
      var on = opts[i].getAttribute("data-mode") === S.boardMode;
      opts[i].classList.toggle("on", on);
      opts[i].setAttribute("aria-selected", on ? "true" : "false");
    }
  }

  /* 플레이어 이름 + 규정타수 대비 점수(크게) · 상금(작게) */
  function relOfSeat(res, seat) {
    var par = 0, entered = 0;
    res.holes.forEach(function (h) {
      if (h.scores[seat] !== null) { par += h.par; entered++; }
    });
    if (!entered) return null;
    return res.players[seat].strokes - par;
  }

  function renderMoneyBar(res) {
    var bar = $("moneyBar");
    clear(bar);
    var row = el("div", "mrow");
    var best = -Infinity;
    res.players.forEach(function (p) { if (p.final > best) best = p.final; });
    res.players.forEach(function (p) {
      var lead = p.final === best && best > 0;
      var card = el("div", "pcard" + (lead ? " lead" : ""));
      card.appendChild(el("div", "pname", S.round.players[p.seat].name));
      var rel = relOfSeat(res, p.seat);
      var relCls = rel === null || rel === 0 ? "par" : (rel > 0 ? "over" : "under");
      card.appendChild(el("div", "prel " + relCls, rel === null ? "—" : relText(rel)));
      card.appendChild(el("div", "pmoney " + (p.final > 0 ? "up" : (p.final < 0 ? "down" : "")), signed(p.final) + "원"));
      if (lead) card.appendChild(el("div", "plead", "선두"));
      row.appendChild(card);
    });
    bar.appendChild(row);
  }

  function renderBoardHead() {
    var box = $("boardHead");
    clear(box);
    box.appendChild(el("div", "ph-blank", ""));
    (S.round.players || []).forEach(function (p) {
      box.appendChild(el("div", "ph-name", p.name));
    });
  }

  function renderBoard(res) {
    var board = $("board");
    clear(board);
    var front = [], back = [];
    res.holes.forEach(function (h) { (h.hole <= 9 ? front : back).push(h); });

    function section(label, list) {
      var sum = computeRangeSum(list);
      var sec = el("div", "brow sec");
      var l = el("div", "secl");
      l.appendChild(el("span", null, label));
      l.appendChild(el("span", null, "PAR " + sum.par));
      sec.appendChild(l);
      board.appendChild(sec);
      list.forEach(function (h) { board.appendChild(holeRow(h)); });
      board.appendChild(totalRow(label.slice(0, 2) + " 계", sum, false));
    }

    function computeRangeSum(list) {
      var out = { strokes: [0, 0, 0, 0], net: [0, 0, 0, 0], par: 0, count: 0, entered: [0, 0, 0, 0] };
      list.forEach(function (h) {
        out.par += h.par;
        for (var s = 0; s < 4; s++) {
          if (h.scores[s] !== null) { out.strokes[s] += h.scores[s]; out.net[s] += h.net[s]; out.entered[s]++; }
        }
      });
      return out;
    }

    function holeRow(h) {
      var row = el("div", "brow");
      var hc = el("div", "hc");
      hc.appendChild(el("div", "hn", String(h.hole)));
      if (h.doubled) hc.appendChild(el("div", "x2", "×2"));
      row.appendChild(hc);

      var pc = el("div", "pc" + (h.par === 3 ? " par3" : "") + (h.nearpin_seat !== null ? " npset" : ""));
      pc.appendChild(el("div", "pv", String(h.par)));
      if (h.par === 3) {
        var np = el("div", "np" + (h.nearpin_seat !== null ? " on" : ""), h.nearpin_seat !== null ? "⛳" + (h.nearpin_ok ? "✓" : "") : "⛳");
        pc.appendChild(np);
        pc.addEventListener("click", function () { openNearPin(h.hole); });
      }
      row.appendChild(pc);

      for (var s = 0; s < 4; s++) {
        (function (seat) {
          var st = h.scores[seat];
          var rel = st === null ? null : st - h.par;
          var cls = "sc";
          if (st === null) cls += " empty";
          else if (st === 1 || rel <= -1) cls += " birdie";
          /* 붉은 음영: 파3만 더블(+2) 이상, 파4 이상은 트리플(+3) 이상 */
          else if (rel >= (h.par <= 3 ? 2 : 3)) cls += " double";
          if (h.nearpin_seat === seat) cls += " near";
          if (S.hp.hole === h.hole) cls += " cur";
          var cell = el("button", cls);
          cell.type = "button";
          var relMode = S.boardMode === "rel";
          cell.appendChild(el("div", "s" + (relMode ? " rel" : ""),
            st === null ? "·" : (relMode ? relText(rel) : String(st))));
          if (st !== null) {
            cell.appendChild(el("div", "net " + (h.net[seat] > 0 ? "up" : (h.net[seat] < 0 ? "down" : "")), signed(h.net[seat])));
            /* 우측 상단 작은 참고 글씨 — 파3 니어핀 당첨자는 니어성공/니어실패(빨강 볼드) */
            if (h.par === 3 && h.nearpin_seat === seat) {
              cell.appendChild(el("div", "nterm", rel <= 0 ? "니어성공" : "니어실패"));
            } else {
              cell.appendChild(el("div", "term", termOf(st, h.par)));
            }
          }
          cell.addEventListener("click", function () { openPanel(h.hole); });
          row.appendChild(cell);
        })(s);
      }
      return row;
    }

    function totalRow(label, sum, isFinal) {
      var row = el("div", "brow tot" + (isFinal ? " final" : ""));
      var lab = el("div", "hc");
      lab.style.gridColumn = "1 / span 2";
      lab.style.borderRight = "1px solid var(--line-2)";
      lab.appendChild(el("div", "hn", label));
      row.appendChild(lab);
      for (var s = 0; s < 4; s++) {
        var tc = el("div", "tc");
        var big = sum.entered[s]
          ? (S.boardMode === "rel" ? relText(sum.strokes[s] - sum.par) : String(sum.strokes[s]))
          : "—";
        tc.appendChild(el("div", "ts" + (S.boardMode === "rel" ? " rel" : ""), big));
        tc.appendChild(el("div", "tn " + (sum.net[s] > 0 ? "up" : (sum.net[s] < 0 ? "down" : "")), sum.entered[s] ? signed(sum.net[s]) : ""));
        row.appendChild(tc);
      }
      return row;
    }

    /* 전반/후반 구간 헤더 — 앞 화면에서 고른 실제 코스명을 그대로 쓴다 */
    var frontName = (S.round && S.round.front_course) || "OUT";
    var backName = (S.round && S.round.back_course) || "IN";
    section("전반 " + frontName, front);
    section("후반 " + backName, back);
    var allSum = { strokes: [0, 0, 0, 0], net: [0, 0, 0, 0], par: 0, entered: [0, 0, 0, 0] };
    res.holes.forEach(function (h) {
      allSum.par += h.par;
      for (var s = 0; s < 4; s++) {
        if (h.scores[s] !== null) { allSum.strokes[s] += h.scores[s]; allSum.net[s] += h.net[s]; allSum.entered[s]++; }
      }
    });
    board.appendChild(totalRow("계 PAR " + allSum.par, allSum, true));
  }

  function renderTotals(res) {
    var box = $("roundTotals");
    clear(box);
    box.appendChild(el("h2", "sumtitle", "경기결과"));
    var head = el("div", "sumrow head");
    head.appendChild(el("div", null, "플레이어"));
    head.appendChild(el("div", "v", "타수"));
    head.appendChild(el("div", "v", "최종 손익"));
    box.appendChild(head);
    res.players.forEach(function (p) {
      var row = el("div", "sumrow");
      row.appendChild(el("div", "sn", S.round.players[p.seat].name));
      row.appendChild(el("div", "v", (p.strokes ? p.strokes + "타" : "—")));
      var v = el("div", "v " + (p.final > 0 ? "up" : (p.final < 0 ? "down" : "")));
      v.textContent = signed(p.final);
      row.appendChild(v);
      box.appendChild(row);
    });
    var det = el("div", "hint");
    det.textContent = "홀손익 " + res.players.map(function (p) { return signed(p.base); }).join(" / ") +
      " · 보너스·니어핀 " + res.players.map(function (p) { return signed(p.bonus + p.nearpin); }).join(" / ");
    box.appendChild(det);
    if (S.round.status === "finalized") {
      var sw = el("div", "stampwrap");
      sw.appendChild(el("div", "stamp", "확정"));
      box.appendChild(sw);
      var ex = el("div", "exportbox");
      var eb = el("button", "btn primary", "파일 저장 (엑셀·시트용)");
      eb.type = "button";
      eb.addEventListener("click", function () { saveRoundFile(S.round); });
      ex.appendChild(eb);
      ex.appendChild(el("div", "hint", "엑셀·구글 시트에서 바로 열리는 CSV로 내려받습니다. 한글이 깨지지 않아요."));
      box.appendChild(ex);
    }
  }

  function openNearPin(hole) {
    if (S.round.status === "finalized") {
      toast("확정된 라운드예요. [수정 열기]로 다시 열면 고칠 수 있어요");
      return;
    }
    var h = holeOf(S.round, hole);
    var box = $("pickBox");
    clear(box);
    box.appendChild(el("h3", null, hole + "번홀 파3 니어핀"));
    box.appendChild(el("div", "sub", "니어핀을 한 플레이어를 고르면 그 홀 점수 칸에 니어성공·니어실패로 표시됩니다. 파3 니어핀은 파 +1타분, 버디 이하 +2타분을 더 받아요."));
    var list = el("div", "picklist");
    list.appendChild(mkPick("없음", h.nearpin_seat === null, function () { saveNear(hole, null); }));
    for (var s = 0; s < 4; s++) {
      var nm = S.round.players[s].name + (h.scores[s] !== null ? " · " + h.scores[s] + "타" : "");
      list.appendChild(mkPick(nm, h.nearpin_seat === s, (function (seat) {
        return function () { saveNear(hole, seat); };
      })(s)));
    }
    box.appendChild(list);
    var act = el("div", "sheet-actions");
    var close = el("button", "btn", "닫기");
    close.type = "button";
    close.addEventListener("click", closePick);
    act.appendChild(close);
    box.appendChild(act);
    $("pickVeil").classList.add("on");
  }

  function mkPick(label, on, fn) {
    var b = el("button", on ? "on" : "", label);
    b.type = "button";
    b.addEventListener("click", fn);
    return b;
  }

  function saveNear(hole, seat) {
    closePick();
    var h = holeOf(S.round, hole);
    if (!h) return;
    h.nearpin_seat = seat;
    renderRound();
    if (S.hp.hole === hole) renderPanel();
    saveRound("니어핀 저장 중…");
  }

  /* ------------------------------------------------ 점수 입력 (4인 세로) */
  function relText(rel) {
    if (rel === null || rel === undefined) return "–";
    if (rel === 0) return "0";
    return (rel > 0 ? "+" : "−") + Math.abs(rel);
  }
  /* 타수 명칭 — 양파는 규정타수의 2배(파3=6타·파4=8타·파5=10타) 이상, 그 위로는 더 올라가지 않는다. */
  function termOf(strokes, par) {
    if (strokes === null || strokes === undefined) return "";
    if (strokes === 1) return "홀인원";
    if (strokes >= par * 2) return "양파";
    var d = strokes - par;
    if (d <= -3) return "알바트로스";
    if (d === -2) return "이글";
    if (d === -1) return "버디";
    if (d === 0) return "파";
    if (d === 1) return "보기";
    if (d === 2) return "더블";
    if (d === 3) return "트리플";
    if (d === 4) return "쿼드로플";
    return "양파";
  }
  function setSaveFlag(txt, cls) {
    var n = $("hpSave");
    if (!n) return;
    n.textContent = txt || "";
    n.className = "saveflag" + (cls ? " " + cls : "");
  }

  function holeOf(round, n) {
    if (!round) return null;
    for (var i = 0; i < round.holes.length; i++) if (round.holes[i].hole === n) return round.holes[i];
    return null;
  }

  function openPanel(hole) {
    if (!S.round) return;
    if (S.round.status === "finalized") {
      toast("확정된 라운드예요. [수정 열기]로 다시 열면 고칠 수 있어요");
      return;
    }
    S.hp.hole = hole;
    renderPanel();
    $("holeVeil").classList.add("on");
    var strip = $("hpStrip");
    if (strip && strip.scrollWidth && strip.children[hole - 1]) {
      var chip = strip.children[hole - 1];
      strip.scrollLeft = Math.max(0, (chip.offsetLeft || 0) - 40);
    }
  }

  function closePanel() {
    $("holeVeil").classList.remove("on");
    S.hp.hole = null;
    if (S.round) renderRound();
  }

  function goHole(n) {
    if (n < 1 || n > 18) return;
    S.hp.hole = n;
    renderPanel();
  }

  function arrowBtn(icon, hint, fn) {
    var b = el("button", "arrow");
    b.type = "button";
    b.setAttribute("aria-label", "타수 " + hint);
    b.appendChild(el("span", "ai", icon));
    b.appendChild(el("span", "al", hint));
    b.addEventListener("click", fn);
    return b;
  }

  function renderPanel() {
    if (!S.round || S.hp.hole === null) return;
    var hole = S.hp.hole;
    var h = holeOf(S.round, hole);
    if (!h) return;
    $("hpHole").textContent = hole + "번홀";
    var frontName = (S.round && S.round.front_course) || "OUT";
    var backName = (S.round && S.round.back_course) || "IN";
    var meta = (hole <= 9 ? "전반 " + frontName : "후반 " + backName) + " · Par " + h.par;
    if (h.doubled) meta += " · 배판 ×2";
    $("hpMeta").textContent = meta;
    $("hpPrev").disabled = hole <= 1;
    $("hpNext").disabled = hole >= 18;

    var strip = $("hpStrip");
    var keepScroll = strip.scrollLeft || 0;
    clear(strip);
    for (var n = 1; n <= 18; n++) {
      (function (no) {
        var hh = holeOf(S.round, no);
        var cls = [];
        if (hh.scores.some(function (x) { return x !== null; })) cls.push("has");
        if (no === hole) cls.push("cur");
        if (hh.doubled) cls.push("x2");
        var b = el("button", cls.join(" "), String(no));
        b.type = "button";
        b.addEventListener("click", function () { goHole(no); });
        strip.appendChild(b);
      })(n);
    }
    strip.scrollLeft = keepScroll;
    if (strip.scrollWidth && strip.clientWidth) {
      var curChip = strip.children[hole - 1];
      if (curChip) {
        var cl = curChip.offsetLeft || 0;
        var cw = curChip.offsetWidth || 27;
        if (cl < strip.scrollLeft || cl + cw > strip.scrollLeft + strip.clientWidth) {
          strip.scrollLeft = Math.max(0, cl - 60);
        }
      }
    }

    var hr = holeResultOf(hole);
    var grid = $("hpGrid");
    clear(grid);
    for (var seat = 0; seat < 4; seat++) {
      (function (seat) {
        var st = h.scores[seat];
        var par = h.par;
        var rel = st === null ? null : st - par;
        var col = el("div", "pcol" + (h.nearpin_seat === seat ? " npset" : ""));

        var head = el("div", "chead");
        head.appendChild(el("span", "cn", S.round.players[seat].name));
        if (st !== null) {
          var clr = el("button", "clr", "✕");
          clr.type = "button";
          clr.setAttribute("aria-label", S.round.players[seat].name + " 점수 지우기");
          clr.addEventListener("click", function () { clearSeat(hole, seat); });
          head.appendChild(clr);
        }
        col.appendChild(head);

        if (par === 3) {
          var npb = el("button", "npbtn" + (h.nearpin_seat === seat ? " on" : ""), h.nearpin_seat === seat ? "⛳ 니어핀" : "⛳");
          npb.type = "button";
          npb.addEventListener("click", function () { toggleNear(hole, seat); });
          col.appendChild(npb);
        }

        col.appendChild(arrowBtn("▲", "+1타", function () { bump(hole, seat, 1); }));

        var num = el("button", "numbtn");
        num.type = "button";
        num.appendChild(el("span", "rn " + (rel === null ? "none" : (rel > 0 ? "plus" : (rel < 0 ? "minus" : ""))), relText(rel)));
        num.appendChild(el("span", "rt", rel === null ? "빈칸 · 파 = 0" : termOf(st, par) + " · " + st + "타"));
        num.addEventListener("click", function () { if (st === null) setRel(hole, seat, 0); });
        col.appendChild(num);

        col.appendChild(arrowBtn("▼", "−1타", function () { bump(hole, seat, -1); }));

        var netv = (hr && st !== null) ? hr.net[seat] : 0;
        col.appendChild(el("div", "hnet " + (netv > 0 ? "up" : (netv < 0 ? "down" : "")), st === null ? "" : signed(netv)));
        grid.appendChild(col);
      })(seat);
    }

    var res = computeRound();
    var tot = $("hpTotals");
    clear(tot);
    res.players.forEach(function (p) {
      tot.appendChild(el("div", "hv " + (p.final > 0 ? "up" : (p.final < 0 ? "down" : "")), signed(p.final)));
    });
  }

  function holeResultOf(hole) {
    var res = computeRound();
    if (!res) return null;
    for (var i = 0; i < res.holes.length; i++) if (res.holes[i].hole === hole) return res.holes[i];
    return null;
  }

  function setRel(hole, seat, rel) {
    var h = holeOf(S.round, hole);
    if (!h) return;
    rel = Math.max(1 - h.par, Math.min(30 - h.par, rel));
    h.scores[seat] = h.par + rel;
    afterChange(hole);
  }

  function bump(hole, seat, delta) {
    var h = holeOf(S.round, hole);
    if (!h) return;
    var cur = h.scores[seat];
    var rel = (cur === null ? 0 : cur - h.par) + delta;
    setRel(hole, seat, rel);
  }

  function clearSeat(hole, seat) {
    var h = holeOf(S.round, hole);
    if (!h) return;
    h.scores[seat] = null;
    afterChange(hole);
  }

  function toggleNear(hole, seat) {
    var h = holeOf(S.round, hole);
    if (!h) return;
    h.nearpin_seat = h.nearpin_seat === seat ? null : seat;
    afterChange(hole);
  }

  function afterChange(hole) {
    renderPanel();
    renderRound();
    saveRound();           /* 홀 입력마다 즉시 IndexedDB에 저장 */
  }

  /* ------------------------------------------------ 확정 / 시트 */
  function openFinalize() {
    if (!S.round) return;
    if (S.round.status === "finalized") {
      S.round.status = "live";
      delete S.round.finalized_at;
      saveRound("여는 중…").then(function () {
        renderRound();
        toast("수정할 수 있게 다시 열었어요");
      }).catch(function () {});
      return;
    }
    var box = $("pickBox");
    clear(box);
    box.appendChild(el("h3", null, "라운드를 확정할까요?"));
    box.appendChild(el("div", "sub", "확정하면 결과를 엑셀·구글 시트용 파일로 저장할 수 있어요. 점수를 더 고치려면 [수정 열기]로 다시 열면 됩니다."));
    var res = computeRound();
    var line = el("div", "banner");
    line.appendChild(el("span", null, res.balanced ? "4인 합계 0원 ✓" : "합계 확인 필요"));
    var b = el("b", res.balanced ? "up" : "down");
    b.textContent = res.players.map(function (p) { return S.round.players[p.seat].name + " " + signed(p.final); }).join(" · ");
    line.appendChild(b);
    line.style.flexDirection = "column";
    line.style.alignItems = "flex-start";
    box.appendChild(line);
    var act = el("div", "sheet-actions");
    var cancel = el("button", "btn", "취소");
    cancel.type = "button";
    cancel.addEventListener("click", closePick);
    act.appendChild(cancel);
    var ok = el("button", "btn primary", "확정");
    ok.type = "button";
    ok.addEventListener("click", function () {
      closePick();
      S.round.status = "finalized";
      S.round.finalized_at = nowISO();
      saveRound("확정 중…").then(function () {
        renderRound();
        toast("라운드를 확정했어요");
        openDone();
      }).catch(function () {});
    });
    act.appendChild(ok);
    box.appendChild(act);
    $("pickVeil").classList.add("on");
  }

  /* 확정 직후 완료 카드 — 기본은 파일 저장, 시트 연결을 해 둔 사람에게만 시트 버튼 */
  function openDone() {
    if (!S.round) return;
    var box = $("sheetBox");
    clear(box);
    var res = computeRound();
    box.appendChild(el("h3", null, "라운드 확정 완료"));
    box.appendChild(el("div", "sub", S.round.played_on + " (" + (S.round.dow || dowOf(S.round.played_on)) + ") · " + S.round.club +
      " · " + S.round.front_course + " / " + S.round.back_course));

    var line = el("div", "banner");
    line.style.flexDirection = "column";
    line.style.alignItems = "flex-start";
    line.appendChild(el("span", null, res.balanced ? "4인 합계 0원 ✓ · 18홀 Par " + res.total_par : "합계 확인 필요"));
    var b = el("b", res.balanced ? "up" : "down");
    b.textContent = res.players.map(function (p) { return S.round.players[p.seat].name + " " + signed(p.final); }).join(" · ");
    line.appendChild(b);
    box.appendChild(line);

    var act = el("div", "sheet-actions");
    var close = el("button", "btn", "닫기");
    close.type = "button";
    close.addEventListener("click", closeSheet);
    act.appendChild(close);
    var save = el("button", "btn primary", "파일 저장 (엑셀·시트용)");
    save.type = "button";
    save.addEventListener("click", function () { saveRoundFile(S.round); });
    act.appendChild(save);
    box.appendChild(act);

    if (S.cfg.url && S.cfg.token) {
      var up = el("button", "btn sm", S.round.synced_at ? "이미 시트에 올라갔어요 · 다시 올리기" : "구글 시트 바로 올리기");
      up.type = "button";
      up.style.width = "100%";
      up.style.marginTop = "8px";
      up.addEventListener("click", function () { closeSheet(); openSheet(); });
      box.appendChild(up);
    }

    var share = el("button", "btn sharefull", "🔗 친구에게 이 라운드 공유");
    share.type = "button";
    share.style.marginTop = "8px";
    share.addEventListener("click", function () { shareRoundNow(S.round); });
    box.appendChild(share);

    box.appendChild(el("div", "hint", "내려받은 CSV는 PC·모바일 엑셀과 구글 시트에서 바로 열립니다(UTF-8). 기록 탭에서 언제든 다시 받을 수 있어요."));
    $("sheetVeil").classList.add("on");
  }

  function openSheet() {
    if (!S.round) { toast("먼저 라운드를 열어 주세요"); return; }
    if (S.round.status !== "finalized") { toast("먼저 [라운드 확정]을 눌러 주세요"); return; }
    var box = $("sheetBox");
    clear(box);
    box.appendChild(el("h3", null, "구글 시트에 바로 올리기"));
    box.appendChild(el("div", "sub", S.round.played_on + " (" + (S.round.dow || dowOf(S.round.played_on)) + ") · " + S.round.club));

    var res = computeRound();
    var line = el("div", "banner");
    line.style.flexDirection = "column";
    line.style.alignItems = "flex-start";
    line.appendChild(el("span", null, res.balanced ? "4인 합계 0원 ✓ · 18홀 Par " + res.total_par : "합계 확인 필요"));
    var b = el("b", "up");
    b.textContent = res.players.map(function (p) { return S.round.players[p.seat].name + " " + signed(p.final); }).join(" · ");
    line.appendChild(b);
    box.appendChild(line);

    var configured = !!(S.cfg.url && S.cfg.token);
    if (!configured) {
      var w = el("div", "warnbox", "아직 시트 연결이 없어요. 설정 맨 아래 [고급 · 구글 시트 자동 연동]에서 Apps Script 웹앱 주소와 토큰을 한 번만 넣어 주세요. 지금은 [파일 저장]으로 엑셀·시트용 파일을 받으면 됩니다.");
      box.appendChild(w);
    } else {
      var host = "";
      try { host = new URL(S.cfg.url).host; } catch (e) { host = S.cfg.url.slice(0, 40); }
      var kv = el("div", "kv");
      kv.appendChild(el("span", "k", "보낼 곳"));
      kv.appendChild(el("span", "v mono tiny", host));
      box.appendChild(kv);
      if (S.round.synced_at) {
        box.appendChild(el("div", "okbox", "이미 시트에 기록된 라운드예요. 다시 보내면 새 블록으로 한 번 더 쌓입니다."));
      }
    }

    var act = el("div", "sheet-actions");
    var cancel = el("button", "btn", "닫기");
    cancel.type = "button";
    cancel.addEventListener("click", closeSheet);
    act.appendChild(cancel);
    if (!configured) {
      var go = el("button", "btn primary", "설정 열기");
      go.type = "button";
      go.addEventListener("click", function () { closeSheet(); showView("settings"); });
      act.appendChild(go);
      var sv0 = el("button", "btn", "파일 저장");
      sv0.type = "button";
      sv0.addEventListener("click", function () { saveRoundFile(S.round); });
      act.appendChild(sv0);
    } else {
      var send = el("button", "btn primary", "지금 올리기");
      send.type = "button";
      send.addEventListener("click", function () {
        send.disabled = true;
        send.textContent = "보내는 중…";
        SYNC.send(S.round, res, S.cfg).then(function (reply) {
          S.round.synced_at = nowISO();
          S.round.sheet_block_row = reply.block_row || null;
          replaceInRounds(S.round);
          renderRound();
          closeSheet();
          toast("시트에 기록했어요" + (reply.block_row ? " · 기록 " + reply.block_row + "행" : ""));
        }).catch(function (e) {
          SYNC.queue(S.round, res, e).catch(function () {});
          send.disabled = false;
          send.textContent = "다시 보내기";
          toast("전송하지 못했어요 · " + e.message);
        });
      });
      act.appendChild(send);
    }
    box.appendChild(act);
    var hint = el("div", "hint", "보내는 것은 라운드 최종 기록 하나입니다. 실패하면 이 기기에 남아 있다가 [설정 → 다시 보내기]로 재전송할 수 있어요.");
    box.appendChild(hint);
    $("sheetVeil").classList.add("on");
  }

  /* ------------------------------------------------ 기록 */
  function briefOf(r) {
    var names = (r.players || []).map(function (p) { return typeof p === "string" ? p : p.name; });
    var res = E.settleRound(r.base_unit, r.holes, names);
    var entered = 0;
    (r.holes || []).forEach(function (h) {
      if ((h.scores || []).some(function (x) { return x !== null && x !== undefined; })) entered++;
    });
    return {
      id: r.id,
      played_on: r.played_on,
      dow: r.dow || dowOf(r.played_on),
      club: r.club,
      front_course: r.front_course,
      back_course: r.back_course,
      base_unit: r.base_unit,
      players: names,
      finals: res.players.map(function (p) { return p.final; }),
      strokes: res.players.map(function (p) { return p.strokes; }),
      holes_entered: entered,
      holes_total: (r.holes || []).length,
      status: r.status,
      synced_at: r.synced_at,
      raw: r
    };
  }

  function loadRecords() {
    DB.allRounds().then(function (list) {
      S.rounds = list;
      renderRecords(list.map(briefOf));
    }).catch(function (e) {
      var list = $("recordsList");
      clear(list);
      list.appendChild(el("div", "empty", "기록을 불러오지 못했어요 · " + e.message));
    });
  }

  function renderRecords(rows) {
    var list = $("recordsList");
    clear(list);
    var cum = $("cumCard");
    clear(cum);
    renderExportCard(rows);

    var totals = {};
    rows.forEach(function (r) {
      if (r.status !== "finalized") return;
      r.players.forEach(function (n, i) {
        var t = totals[n] || (totals[n] = { rounds: 0, final: 0, strokes: 0, scored: 0 });
        t.rounds++;
        t.final += r.finals[i];
        if (r.strokes[i]) { t.strokes += r.strokes[i]; t.scored++; }
      });
    });
    var names = Object.keys(totals);
    cum.appendChild(el("h2", null, "선수별 누적"));
    if (names.length) {
      var head = el("div", "cumrow head");
      head.appendChild(el("div", null, "선수"));
      head.appendChild(el("div", "v", "라운드"));
      head.appendChild(el("div", "v", "누적 손익"));
      head.appendChild(el("div", "v", "평균 타수"));
      cum.appendChild(head);
      names.sort(function (a, b) { return totals[b].final - totals[a].final; }).forEach(function (n) {
        var t = totals[n];
        var row = el("div", "cumrow");
        row.appendChild(el("div", null, n));
        row.appendChild(el("div", "v", String(t.rounds)));
        var v = el("div", "v " + (t.final > 0 ? "up" : (t.final < 0 ? "down" : "")));
        v.textContent = signed(t.final);
        row.appendChild(v);
        row.appendChild(el("div", "v", t.scored ? String(Math.round(t.strokes / t.scored)) : "—"));
        cum.appendChild(row);
      });
      cum.appendChild(el("div", "hint", "확정된 라운드만 집계합니다."));
    } else {
      cum.appendChild(el("div", "empty", "라운드를 확정하면 선수별 누적이 쌓입니다."));
    }

    if (!rows.length) {
      var e = el("div", "empty", "아직 기록이 없어요.\n[새 게임]으로 첫 라운드를 시작해 보세요.");
      e.style.whiteSpace = "pre-line";
      list.appendChild(e);
      return;
    }
    rows.forEach(function (r) {
      var b = el("div", "rrow");
      b.setAttribute("role", "button");
      b.setAttribute("tabindex", "0");
      var t = el("div", "rt");
      t.appendChild(el("div", "rd", r.played_on + " (" + r.dow + ")"));
      var st = r.synced_at ? "synced" : (r.status === "finalized" ? "done" : "live");
      t.appendChild(el("div", "status " + st, r.synced_at ? "시트 기록됨" : (r.status === "finalized" ? "확정" : "진행 중")));
      b.appendChild(t);
      b.appendChild(el("div", "rc", r.club));
      b.appendChild(el("div", "rs", r.front_course + " / " + r.back_course + " · 타당 " + won(r.base_unit) + "원 · " + r.holes_entered + "/" + r.holes_total + "홀 입력"));
      var ps = el("div", "rp");
      for (var i = 0; i < 4; i++) {
        var chip = el("span", "pchip");
        chip.appendChild(document.createTextNode(r.players[i] + " "));
        var f = el("b", r.finals[i] > 0 ? "up" : (r.finals[i] < 0 ? "down" : ""));
        f.textContent = signed(r.finals[i]);
        chip.appendChild(f);
        ps.appendChild(chip);
      }
      b.appendChild(ps);
      b.addEventListener("click", function () { openRecord(r); });
      list.appendChild(b);
    });
  }

  function renderExportCard(rows) {
    var card = $("exportCard");
    if (!card) return;
    clear(card);
    card.appendChild(el("h2", null, "파일로 저장"));
    card.appendChild(el("div", "hint", "누적 전적과 모든 라운드를 엑셀·구글 시트용 CSV 한 파일로 내려받습니다."));
    var b = el("button", "btn primary", "전체 기록·누적 다운로드");
    b.type = "button";
    b.disabled = !rows.length;
    b.style.marginTop = "10px";
    b.addEventListener("click", saveHistoryFile);
    card.appendChild(b);
    card.appendChild(el("div", "tiny", rows.length
      ? "PC·모바일 엑셀, 구글 시트에서 바로 열립니다 (한글 안 깨짐)"
      : "라운드가 생기면 내려받을 수 있어요"));
  }

  function openRecord(r) {
    var box = $("recBox");
    clear(box);
    box.appendChild(el("h3", null, r.club));
    box.appendChild(el("div", "sub", r.played_on + " (" + r.dow + ") · " + r.front_course + " / " + r.back_course + " · 타당 " + won(r.base_unit) + "원"));
    var head = el("div", "sumrow head");
    head.appendChild(el("div", null, "선수"));
    head.appendChild(el("div", "v", "총타수"));
    head.appendChild(el("div", "v", "최종 손익"));
    box.appendChild(head);
    for (var i = 0; i < 4; i++) {
      var row = el("div", "sumrow");
      row.appendChild(el("div", "sn", r.players[i]));
      row.appendChild(el("div", "v", r.strokes[i] ? r.strokes[i] + "타" : "—"));
      var v = el("div", "v " + (r.finals[i] > 0 ? "up" : (r.finals[i] < 0 ? "down" : "")));
      v.textContent = signed(r.finals[i]);
      row.appendChild(v);
      box.appendChild(row);
    }
    var ex = el("div", "sheet-actions");
    var sv = el("button", "btn", "파일 저장");
    sv.type = "button";
    sv.addEventListener("click", function () { saveRoundFile(r.raw); });
    ex.appendChild(sv);
    var shr = el("button", "btn primary", "🔗 친구 공유");
    shr.type = "button";
    shr.addEventListener("click", function () { shareRoundNow(r.raw); });
    ex.appendChild(shr);
    box.appendChild(ex);

    var act = el("div", "sheet-actions");
    var open = el("button", "btn primary", r.status === "finalized" ? "열기" : "이어서 입력");
    open.type = "button";
    open.addEventListener("click", function () {
      closeRec();
      S.round = r.raw;
      showView("round");
      renderRound();
    });
    act.appendChild(open);
    var del = el("button", "btn", "삭제");
    del.type = "button";
    var armed = false;
    var armTimer = null;
    del.addEventListener("click", function () {
      if (!armed) {
        armed = true;
        del.textContent = "정말 삭제?";
        del.className = "btn danger";
        armTimer = setTimeout(function () { armed = false; del.textContent = "삭제"; del.className = "btn"; }, 3200);
        return;
      }
      if (armTimer) clearTimeout(armTimer);
      DB.deleteRound(r.id).then(function () {
        closeRec();
        if (S.round && S.round.id === r.id) { S.round = null; showView("setup"); }
        loadRecords();
        toast("라운드를 지웠어요");
      }).catch(function (e) { toast("지우지 못했어요 · " + e.message); });
    });
    act.appendChild(del);
    box.appendChild(act);
    $("recVeil").classList.add("on");
  }
  function closeRec() { $("recVeil").classList.remove("on"); }

  /* ------------------------------------------------ 골프장 추가 */
  function openAddClub() {
    $("addClubName").value = $("clubQ").value.trim();
    $("addClubRegion").value = "";
    $("addCourseName").value = "OUT";
    S.addPars = [4, 4, 4, 4, 4, 4, 4, 4, 4];
    renderAddPars();
    $("addVeil").classList.add("on");
  }
  function renderAddPars() {
    var g = $("addPars");
    clear(g);
    for (var i = 0; i < 9; i++) {
      (function (idx) {
        var cell = el("button", "parcell tap");
        cell.type = "button";
        cell.appendChild(el("div", "pn", String(idx + 1)));
        cell.appendChild(el("div", "pp", String(S.addPars[idx])));
        cell.addEventListener("click", function () {
          S.addPars[idx] = S.addPars[idx] >= 7 ? 3 : S.addPars[idx] + 1;
          renderAddPars();
        });
        g.appendChild(cell);
      })(i);
    }
  }

  function saveAddClub() {
    var name = $("addClubName").value.trim();
    var course = $("addCourseName").value.trim();
    if (!name) { toast("골프장 이름을 입력해 주세요"); return; }
    if (!course) { toast("코스 이름을 입력해 주세요"); return; }
    var entry = {
      club: name, region: $("addClubRegion").value.trim(), holes: 18,
      courses: [{ name: course, pars: S.addPars.slice() }], custom: true
    };
    var exists = -1;
    for (var i = 0; i < S.customs.length; i++) if (normKey(S.customs[i].club) === normKey(name)) { exists = i; break; }
    if (exists >= 0) S.customs[exists] = entry; else S.customs.push(entry);
    DB.setMeta("custom_clubs", S.customs).then(function () {
      $("addVeil").classList.remove("on");
      setClubs(baseClubs().concat(S.customs));
      var merged = findClub(name);
      if (merged) {
        $("clubQ").value = merged.club;
        pickClub(merged);
      }
      renderClubList();
      toast("골프장을 추가했어요");
    }).catch(function (e) { toast("추가하지 못했어요 · " + e.message); });
  }

  /* ------------------------------------------------ 설정 화면 */
  function renderSettings() {
    var box = $("settingsBox");
    clear(box);

    /* 새 서비스워커가 기다리고 있으면 [새 버전 적용]을 늘 보여 준다.
       (updatefound 를 놓쳐도 설정 화면을 열 때 실제 등록 상태로 확인) */
    if (!S.swWaiting && S.swReg && S.swReg.waiting) S.swWaiting = true;

    var configured = !!(S.cfg.url && S.cfg.token);

    /* ---------------- 앱 정보 ---------------- */
    var card2 = el("section", "card setcard");
    card2.appendChild(el("h2", null, "앱 정보"));
    var k1 = el("div", "kv");
    k1.appendChild(el("span", "k", "버전"));
    k1.appendChild(el("span", "v mono", APP_VERSION));
    card2.appendChild(k1);
    var k2 = el("div", "kv");
    k2.appendChild(el("span", "k", "골프장"));
    k2.appendChild(el("span", "v", S.clubs.length + "곳 · 직접 추가 " + S.customs.length));
    card2.appendChild(k2);
    var k3 = el("div", "kv");
    k3.appendChild(el("span", "k", "저장된 라운드"));
    k3.appendChild(el("span", "v", S.rounds.length + "건"));
    card2.appendChild(k3);
    var k4 = el("div", "kv");
    k4.appendChild(el("span", "k", "영구 저장"));
    var ps = el("span", "v " + (S.persist === false ? "bad" : "ok"));
    ps.textContent = S.persist === null ? "확인 중…" : (S.persist ? "허용됨" : "제한적 (브라우저가 정리할 수 있어요)");
    k4.appendChild(ps);
    card2.appendChild(k4);
    var k5 = el("div", "kv");
    k5.appendChild(el("span", "k", "상태"));
    k5.appendChild(el("span", "v", navigator.onLine ? "온라인" : "오프라인 (기록은 그대로 저장돼요)"));
    card2.appendChild(k5);
    if (S.swWaiting) {
      var up = el("button", "btn sm", "새 버전 적용");
      up.type = "button";
      up.style.marginTop = "10px";
      up.addEventListener("click", applyUpdate);
      card2.appendChild(up);
    }
    box.appendChild(card2);

    /* ---------------- 폰에 앱으로 설치 ---------------- */
    var card4 = el("section", "card setcard");
    card4.appendChild(el("h2", null, "폰에 앱으로 설치"));
    var s1 = el("div", "step");
    s1.appendChild(el("b", null, "1"));
    s1.appendChild(document.createTextNode("Android·Chrome: 오른쪽 위 ⋮ → [앱 설치] 또는 [홈 화면에 추가]"));
    card4.appendChild(s1);
    var s2 = el("div", "step");
    s2.appendChild(el("b", null, "2"));
    s2.appendChild(document.createTextNode("iPhone·Safari: 아래 공유 버튼 → [홈 화면에 추가]"));
    card4.appendChild(s2);
    var s3 = el("div", "step");
    s3.appendChild(el("b", null, "3"));
    s3.appendChild(document.createTextNode("설치하면 주소창 없이 전체 화면으로 열리고, 인터넷이 없어도 라운드를 기록할 수 있어요."));
    card4.appendChild(s3);
    var shareInstall = el("button", "btn sm sharefull", "🔗 친구에게 GolfDude 설치 링크 공유");
    shareInstall.type = "button";
    shareInstall.style.marginTop = "11px";
    shareInstall.addEventListener("click", shareAppLink);
    card4.appendChild(shareInstall);
    box.appendChild(card4);

    /* ---------------- 고급 · 구글 시트 자동 연동 (선택) ---------------- */
    var adv = document.createElement("details");
    adv.className = "advcard";
    if (S.advOpen || S.pendingCount > 0) adv.open = true;

    var sum = document.createElement("summary");
    sum.appendChild(el("span", null, "고급 · 구글 시트 자동 연동 (선택)"));
    sum.appendChild(el("span", "advstate" + (configured ? " on" : ""), configured ? "연결됨" : "사용 안 함"));
    adv.appendChild(sum);

    var body = el("div", "advbody");
    body.appendChild(el("div", "hint",
      "라운드를 확정할 때마다 내 스프레드시트의 [기록]·[라운드요약]·[누적] 탭에 자동으로 쌓고 싶을 때만 설정합니다. " +
      "설정하지 않아도 [파일 저장]으로 엑셀·구글 시트용 파일을 받을 수 있어요."));

    var steps = el("ol", "steplist");

    function addStep(n, title, lines) {
      var li = el("li");
      li.appendChild(el("span", "n", String(n)));
      var d = el("div");
      d.appendChild(el("b", null, title));
      (lines || []).forEach(function (t) {
        if (t && typeof t === "object") d.appendChild(t);
        else d.appendChild(el("span", "sub2", t));
      });
      li.appendChild(d);
      steps.appendChild(li);
      return d;
    }

    function linkTo(text, href) {
      var a = document.createElement("a");
      a.href = href;
      a.target = "_blank";
      a.rel = "noopener";
      a.textContent = text;
      return a;
    }

    addStep(1, "내 드라이브에 스프레드시트 만들기", [
      "drive.google.com → 새로 만들기 → Google 스프레드시트. 이름은 예: 골프 내기 기록"
    ]);

    addStep(2, "확장 프로그램 → Apps Script 열기", [
      "방금 만든 시트 위쪽 메뉴에서 [확장 프로그램] → [Apps Script]를 누릅니다."
    ]);

    var d3 = addStep(3, "apps_script.gs 코드 붙여넣기", [
      "편집기의 기존 코드(function myFunction…)를 모두 지우고, 아래 파일 내용을 통째로 붙여넣습니다."
    ]);
    var links = el("span", "sub2");
    links.appendChild(linkTo("코드 보기 (GitHub)", CODE_URL));
    links.appendChild(document.createTextNode("  ·  "));
    links.appendChild(linkTo("원문(Raw) 바로 열기", RAW_URL));
    d3.appendChild(links);
    d3.appendChild(el("span", "sub2", "시트 ID는 넣지 않아도 됩니다 — 이 시트에 묶여서 동작합니다."));

    addStep(4, "TOKEN을 내 비밀번호로 바꾸고 저장 → setup 한 번 실행", [
      "코드 맨 위 TOKEN = 'CHANGE-ME-golfdude' 를 나만 아는 값으로 바꿉니다. (예: mygolf2026)",
      "저장(Ctrl+S / ⌘+S) 후, 편집기 위쪽 함수 목록에서 setup 을 골라 ▶ 실행 → 권한 허용.",
      "이 한 번의 실행이 이 시트를 기억시킵니다. (웹 앱에서는 시트를 스스로 찾을 수 없어서 필요해요.)"
    ]);

    addStep(5, "웹 앱으로 배포", [
      "[배포] → [새 배포] → 유형 선택(톱니)에서 [웹 앱]",
      "실행 계정: 나  ·  액세스 권한: 모든 사용자 → [배포] → 권한 승인",
      "나오는 웹 앱 주소(…/exec)를 복사합니다."
    ]);

    addStep(6, "아래에 주소와 TOKEN을 붙여넣고 저장", [
      "저장 후 상태가 [연결됨]으로 바뀌면 끝입니다. 이후 라운드를 확정하면 [구글 시트 바로 올리기] 버튼이 생깁니다."
    ]);

    body.appendChild(steps);

    var kv = el("div", "kv");
    kv.appendChild(el("span", "k", "연결 상태"));
    var state = el("span", "v " + (configured ? "ok" : "bad"));
    state.textContent = configured ? "연결됨" : "아직 설정 전";
    kv.appendChild(state);
    body.appendChild(kv);

    var f1 = el("div", "field");
    f1.appendChild(el("label", "lbl", "웹 앱 주소 (…/exec)"));
    var url = document.createElement("input");
    url.className = "txt"; url.id = "cfgUrl"; url.type = "url"; url.autocomplete = "off";
    url.placeholder = "https://script.google.com/macros/s/…/exec";
    url.value = S.cfg.url || "";
    f1.appendChild(url);
    body.appendChild(f1);

    var f2 = el("div", "field");
    f2.appendChild(el("label", "lbl", "TOKEN (Apps Script의 TOKEN 값과 같아야 해요)"));
    var tok = document.createElement("input");
    tok.className = "txt"; tok.id = "cfgToken"; tok.type = "password"; tok.autocomplete = "off";
    tok.placeholder = "예: mygolf2026";
    tok.value = S.cfg.token || "";
    f2.appendChild(tok);
    body.appendChild(f2);

    var acts = el("div", "settings-actions");
    var save = el("button", "btn primary", "저장");
    save.type = "button";
    save.addEventListener("click", function () {
      var u = $("cfgUrl").value.trim(), t = $("cfgToken").value.trim();
      if (u && !/^https:\/\//i.test(u)) { toast("웹 앱 주소는 https:// 로 시작해야 해요"); return; }
      S.cfg = { url: u, token: t };
      SYNC.saveConfig(S.cfg).then(function () {
        toast(u && t ? "시트 연결을 저장했어요" : "저장했어요 (주소와 TOKEN을 모두 넣어야 전송됩니다)");
        renderSettings();
      }).catch(function (e) { toast("저장하지 못했어요 · " + e.message); });
    });
    acts.appendChild(save);
    var clr = el("button", "btn", "지우기");
    clr.type = "button";
    clr.addEventListener("click", function () {
      S.cfg = { url: "", token: "" };
      SYNC.saveConfig(S.cfg).then(function () { toast("시트 연결을 지웠어요"); renderSettings(); });
    });
    acts.appendChild(clr);
    body.appendChild(acts);

    body.appendChild(el("div", "hint", "주소와 TOKEN은 이 기기 저장소에만 들어갑니다. 앱에는 어떤 기본값도 들어 있지 않아요."));

    /* 보내지 못한 기록 (시트 연결을 쓴 사람에게만 의미가 있어 여기에 둡니다) */
    SYNC.pending().then(function (items) {
      if (S.view !== "settings") return;
      S.pendingCount = (items || []).length;
      if (!items || !items.length) return;
      var wrap = el("div");
      wrap.appendChild(el("div", "hint", items.length + "건이 아직 시트로 가지 못했어요."));
      items.forEach(function (it) {
        var r = el("div", "kv");
        r.appendChild(el("span", "k", it.title || it.round_id));
        r.appendChild(el("span", "v tiny", "시도 " + (it.attempts || 1) + "회"));
        wrap.appendChild(r);
        if (it.last_error) wrap.appendChild(el("div", "tiny", it.last_error.slice(0, 90)));
      });
      var retry = el("button", "btn sm", "다시 보내기");
      retry.type = "button";
      retry.style.marginTop = "10px";
      retry.addEventListener("click", function () {
        retry.disabled = true;
        retry.textContent = "보내는 중…";
        SYNC.flush().then(function (out) {
          toast(out.sent ? out.sent + "건을 보냈어요" : "아직 보내지 못했어요");
          loadRoundsQuiet();
          renderSettings();
        }).catch(function (e) { toast("보내지 못했어요 · " + e.message); renderSettings(); });
      });
      wrap.appendChild(retry);
      body.appendChild(wrap);
    });

    adv.appendChild(body);
    adv.addEventListener("toggle", function () { S.advOpen = adv.open; });
    box.appendChild(adv);
  }

  function applyUpdate() {
    if (!S.swReg || !S.swReg.waiting) { location.reload(); return; }
    S.swReg.waiting.postMessage({ type: "SKIP_WAITING" });
    setTimeout(function () { location.reload(); }, 400);
  }

  function loadRoundsQuiet() {
    return DB.allRounds().then(function (list) { S.rounds = list; }).catch(function () {});
  }

  /* ------------------------------------------------ 서비스워커 */
  function registerSW() {
    if (!("serviceWorker" in navigator)) return;
    var start = function () {
      navigator.serviceWorker.register("./sw.js").then(function (reg) {
        S.swReg = reg;
        if (reg.waiting) { S.swWaiting = true; if (S.view === "settings") renderSettings(); }
        reg.addEventListener("updatefound", function () {
          var nw = reg.installing;
          if (!nw) return;
          nw.addEventListener("statechange", function () {
            if (nw.state === "installed" && navigator.serviceWorker.controller) {
              S.swWaiting = true;
              if (S.view === "settings") renderSettings();
            }
          });
        });
      }).catch(function (e) {
        console.warn("service worker 등록 실패", e);
      });
    };
    /* 스크립트가 body 끝에서 돌기 때문에 load 를 기다리면 이미 지나 있을 수 있다. */
    if (document.readyState === "complete") start();
    else window.addEventListener("load", start);
  }

  /* ------------------------------------------------ 초기화 */
  function requestPersist() {
    if (!navigator.storage || !navigator.storage.persist) { S.persist = false; return; }
    navigator.storage.persisted().then(function (already) {
      if (already) { S.persist = true; return null; }
      return navigator.storage.persist().then(function (ok) { S.persist = !!ok; });
    }).catch(function () { S.persist = false; });
  }

  function loadCourses() {
    if (S.clubs.length) return Promise.resolve();
    return fetch("./data/courses.json", { cache: "force-cache" })
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (j) {
        S.coursesMeta = j;
        S.baseClubs = (j.clubs || []).slice();
        setClubs(S.baseClubs.concat(S.customs));
        return DB.setCourses(j).catch(function () {});
      })
      .catch(function (e) {
        console.warn("골프장 목록을 불러오지 못했어요", e);
        setClubs(S.customs.slice());
      });
  }

  function boot() {
    DB.open().then(function () {
      return Promise.all([
        DB.getMeta("last_setup", null),
        DB.getMeta("unit", 2000),
        DB.getMeta("courses", null),
        DB.getMeta("custom_clubs", []),
        DB.getMeta("par_overrides", {}),
        SYNC.config(),
        DB.getCourses()
      ]);
    }).then(function (res) {
      S.lastSetup = res[0];
      S.unit = Number(res[1]) || 2000;
      S.customs = res[3] || [];
      S.parOverrides = res[4] || {};
      S.cfg = res[5];
      S.coursesMeta = res[6];
      if (S.coursesMeta && S.coursesMeta.clubs) {
        S.baseClubs = S.coursesMeta.clubs.slice();
        setClubs(S.baseClubs.concat(S.customs));
      }
    }).then(function () {
      requestPersist();
      return loadCourses();
    }).then(function () {
      setupDefaults();
      return DB.activeRound();
    }).then(function (active) {
      return DB.allRounds().then(function (list) {
        S.rounds = list;
        if (active) {
          S.round = active;
          showView("round");
          renderRound();
        } else {
          showView("setup");
        }
      });
    }).then(function () {
      if (!navigator.onLine) document.body.classList.add("is-offline");
      handleShareLink();          /* 카톡에서 #share=… 링크로 열렸으면 받은 라운드 카드 */
      SYNC.flush().then(function (out) {
        if (out && out.sent) {
          toast("보내지 못했던 기록 " + out.sent + "건을 시트로 보냈어요");
          loadRoundsQuiet();
        }
      }).catch(function () {});
    }).catch(function (e) {
      console.error(e);
      var list = $("clubList");
      if (list) {
        clear(list);
        list.appendChild(el("div", "empty", "저장소를 열지 못했어요 · " + e.message));
      }
      toast("앱을 시작하지 못했어요 · " + (e.message || e));
    });
  }

  /* ------------------------------------------------ 이벤트 */
  $("clubQ").addEventListener("input", function () { S.listOpen = true; renderClubList(); });
  $("frontSel").addEventListener("change", function () {
    S.frontIdx = this.value === "" ? null : Number(this.value);
    S.draftOverride = {};
    renderCourses();
  });
  $("backSel").addEventListener("change", function () {
    S.backIdx = this.value === "" ? null : Number(this.value);
    S.draftOverride = {};
    renderCourses();
  });
  $("playedOn").addEventListener("change", function () { S.today = this.value; });
  $("unitInput").addEventListener("input", function () { setUnit(this.value); });
  document.querySelectorAll("[data-unit]").forEach(function (b) {
    b.addEventListener("click", function () { setUnit(b.getAttribute("data-unit")); });
  });
  $("btnStart").addEventListener("click", startGame);

  $("btnRecords").addEventListener("click", function () {
    if (S.view === "records") { showView(S.round ? "round" : "setup"); return; }
    showView("records");
    loadRecords();
  });
  $("btnNew").addEventListener("click", function () {
    if (S.round && S.round.status !== "finalized") {
      showView("round");
      toast("진행 중인 라운드가 있어요");
      return;
    }
    S.round = null;
    showView("setup");
    renderClubList();
  });
  $("btnSettings").addEventListener("click", function () {
    if (S.view === "settings") { showView(S.round ? "round" : "setup"); return; }
    showView("settings");
    if (S.swReg) {
      S.swReg.update().then(function () {
        if (S.swReg.waiting) {
          S.swWaiting = true;
          if (S.view === "settings") renderSettings();
        }
      }).catch(function () {});
    }
  });

  $("btnFinalize").addEventListener("click", openFinalize);
  $("btnShare").addEventListener("click", function () { shareRoundNow(S.round); });
  $("btnSaveFile").addEventListener("click", function () { saveRoundFile(S.round); });
  $("btnSheet").addEventListener("click", openSheet);
  $("hpPrev").addEventListener("click", function () { goHole(S.hp.hole - 1); });
  $("hpNext").addEventListener("click", function () { goHole(S.hp.hole + 1); });
  $("hpDone").addEventListener("click", closePanel);
  $("hpAllPar").addEventListener("click", function () {
    var hole = S.hp.hole;
    if (hole === null) return;
    var h = holeOf(S.round, hole);
    for (var s = 0; s < 4; s++) h.scores[s] = h.par;
    afterChange(hole);
    toast("4명 모두 파로 넣었어요");
  });
  $("hpClear").addEventListener("click", function () {
    var hole = S.hp.hole;
    if (hole === null) return;
    var h = holeOf(S.round, hole);
    for (var s = 0; s < 4; s++) h.scores[s] = null;
    h.nearpin_seat = null;
    afterChange(hole);
    toast(hole + "번홀 점수를 지웠어요");
  });
  $("holeVeil").addEventListener("click", function (e) { if (e.target === $("holeVeil")) closePanel(); });
  $("boardMode").addEventListener("click", function (e) {
    var btn = e.target && e.target.closest ? e.target.closest(".mt-opt") : null;
    var mode = btn ? btn.getAttribute("data-mode") : "";
    if (!mode || mode === S.boardMode) return;
    S.boardMode = mode;
    setBoardModeUI();
    if (S.round) renderRound();
  });

  function closePick() { $("pickVeil").classList.remove("on"); }
  function closeSheet() { $("sheetVeil").classList.remove("on"); }
  $("pickVeil").addEventListener("click", function (e) { if (e.target === $("pickVeil")) closePick(); });
  $("recVeil").addEventListener("click", function (e) { if (e.target === $("recVeil")) closeRec(); });
  $("sheetVeil").addEventListener("click", function (e) { if (e.target === $("sheetVeil")) closeSheet(); });
  $("shareVeil").addEventListener("click", function (e) { if (e.target === $("shareVeil")) closeShareReceive(); });
  window.addEventListener("hashchange", function () { handleShareLink(); });
  $("btnAddClub").addEventListener("click", openAddClub);
  $("addCancel").addEventListener("click", function () { $("addVeil").classList.remove("on"); });
  $("addSave").addEventListener("click", saveAddClub);

  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState !== "visible") return;
    if (S.view === "records") loadRecords();
    if (S.view === "settings") renderSettings();
    DB.activeRound().then(function (a) {
      if (!S.round && a) { S.round = a; showView("round"); renderRound(); }
    }).catch(function () {});
  });

  window.addEventListener("online", function () {
    document.body.classList.remove("is-offline");
    SYNC.flush().then(function (out) {
      if (out && out.sent) { toast("보내지 못했던 기록 " + out.sent + "건을 시트로 보냈어요"); loadRoundsQuiet(); }
    }).catch(function () {});
  });
  window.addEventListener("offline", function () { document.body.classList.add("is-offline"); });

  registerSW();   /* 부팅과 무관하게 바로 등록 (오프라인 캐시는 첫 방문에서 채운다) */
  boot();
})();
