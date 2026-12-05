/* GolfDude · 친구 공유 (v1.0.7)
 *
 * 라운드 하나를 #share=<base64url> 링크 하나에 접어 카톡·문자로 보낸다.
 * 친구가 그 링크를 열면 받은 라운드 요약을 보고, 자기 GolfDude(IndexedDB)에 저장할 수 있다.
 *
 * 인코딩: { … } → JSON → UTF-8(TextEncoder) → base64url
 *   · 카톡·문자 링크로도 그대로 지나가도록 URL에 안전한 글자만 쓴다.
 *   · 18홀 4인 기준 대략 700~1,000자. 빈 칸은 0, 니어핀은 좌석번호+1(없으면 0)로 줄인다.
 *
 * 공유: navigator.share 가 있으면 카톡·문자 등 네이티브 공유 시트를 띄우고,
 *   없거나 실패하면 링크+요약을 클립보드에 복사한다(호출한 쪽이 토스트를 띄운다).
 */
(function (global) {
  "use strict";

  var VERSION = 1;
  var BASE_URL = "https://archidude-glitch.github.io/GolfDude/";
  var DOW = ["일", "월", "화", "수", "목", "금", "토"];

  function pad2(n) { return (n < 10 ? "0" : "") + n; }

  function dowOf(dayStr) {
    var p = String(dayStr || "").split("-");
    if (p.length !== 3) return "";
    var d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
    if (isNaN(d.getTime())) return "";
    return DOW[d.getDay()];
  }

  function won(n) {
    var v = Math.abs(Math.round(Number(n) || 0));
    return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }
  function signed(n) {
    n = Math.round(Number(n) || 0);
    if (!n) return "0";
    return (n > 0 ? "+" : "−") + won(n);
  }

  /* ------------------------------------------------ 인코딩 */
  function b64url(bytes) {
    var bin = "";
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return global.btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function unb64url(s) {
    var t = String(s || "").replace(/-/g, "+").replace(/_/g, "/");
    while (t.length % 4) t += "=";
    var bin = global.atob(t);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function namesOf(round) {
    return ((round && round.players) || []).map(function (p) {
      return typeof p === "string" ? p : ((p && p.name) || "");
    });
  }

  /* 라운드 → 토큰 (한글 포함 UTF-8 안전) */
  function encodeRound(round) {
    if (!round) throw new Error("라운드가 없어요");
    var holes = (round.holes || []).slice().sort(function (a, b) {
      return (Number(a && a.hole) || 0) - (Number(b && b.hole) || 0);
    });
    var rows = holes.map(function (h) {
      var sc = (h && h.scores) || [];
      var row = [Number(h && h.par) || 4];
      for (var i = 0; i < 4; i++) {
        var v = sc[i];
        row.push(v === null || v === undefined ? 0 : (Number(v) || 0));
      }
      var np = h && h.nearpin_seat;
      row.push(np === null || np === undefined ? 0 : Number(np) + 1);
      return row;
    });
    var payload = {
      v: VERSION,
      i: round.id,
      d: round.played_on || "",
      c: round.club || "",
      r: round.region || "",
      f: round.front_course || "",
      b: round.back_course || "",
      u: Number(round.base_unit) || 0,
      x: round.status === "finalized" ? 1 : 0,
      p: namesOf(round).slice(0, 4),
      h: rows
    };
    var json = JSON.stringify(payload);
    var bytes = new global.TextEncoder().encode(json);
    return b64url(bytes);
  }

  /* 토큰 → 라운드 (저장 가능한 모양) */
  function decodeToken(token) {
    var p;
    try {
      p = JSON.parse(new global.TextDecoder().decode(unb64url(token)));
    } catch (e) {
      return { ok: false, error: "링크 형식이 맞지 않아요" };
    }
    if (!p || Number(p.v) !== VERSION || !p.c || !Array.isArray(p.h)) {
      return { ok: false, error: "이 버전에서 읽을 수 없는 링크예요" };
    }
    var names = (p.p || []).slice(0, 4).map(function (n) { return String(n || ""); });
    while (names.length < 4) names.push("");
    var pars = { front: [], back: [] };
    var holes = p.h.slice(0, 18).map(function (row, idx) {
      var par = Number(row && row[0]) || 4;
      var scores = [0, 1, 2, 3].map(function (k) {
        var v = Number(row && row[k + 1]) || 0;
        return v > 0 ? v : null;
      });
      var np = Number(row && row[5]) || 0;
      var seat = (np >= 1 && np <= 4) ? np - 1 : null;
      if (par !== 3) seat = null;
      (idx < 9 ? pars.front : pars.back).push(par);
      return { hole: idx + 1, par: par, scores: scores, nearpin_seat: seat };
    });
    var day = String(p.d || "");
    var stamp = new Date().toISOString();
    var round = {
      id: String(p.i || "") || ("s" + Date.now().toString(36)),
      played_on: day,
      dow: dowOf(day),
      club: String(p.c || ""),
      region: String(p.r || ""),
      front_course: String(p.f || ""),
      back_course: String(p.b || ""),
      players: names.map(function (n) { return { name: n }; }),
      base_unit: Number(p.u) || 2000,
      pars: pars,
      holes: holes,
      status: Number(p.x) === 1 ? "finalized" : "live",
      created_at: stamp,
      updated_at: stamp,
      synced_at: null,
      sheet_block_row: null,
      from_share: true
    };
    if (round.status === "finalized") round.finalized_at = stamp;
    return { ok: true, round: round };
  }

  /* ------------------------------------------------ 링크 · 요약 */
  function linkFor(round) {
    return BASE_URL + "#share=" + encodeRound(round);
  }

  function countEntered(round) {
    var n = 0;
    ((round && round.holes) || []).forEach(function (h) {
      if (((h && h.scores) || []).some(function (x) { return x !== null && x !== undefined; })) n++;
    });
    return n;
  }

  /* 공유 본문 — 날짜·골프장·코스·4인 손익을 한눈에 */
  function roundText(round, settle) {
    var names = namesOf(round);
    var day = String(round.played_on || "");
    var dateLine = day ? day.replace(/-/g, ".") + (dowOf(day) ? " (" + dowOf(day) + ")" : "") : "";
    var fin = round.status === "finalized";
    var total = (round.holes || []).length || 18;
    var lines = [];

    lines.push((fin ? "⛳ 확정" : "⛳ 진행 중 " + countEntered(round) + "/" + total + "홀") + " · " + round.club);
    lines.push(round.front_course + " / " + round.back_course + (dateLine ? " · " + dateLine : "") +
      (round.base_unit ? " · 타당 " + won(round.base_unit) + "원" : ""));

    if (settle && settle.players) {
      lines.push(settle.players.map(function (pl) {
        return names[pl.seat] + " " + signed(pl.final);
      }).join(" · "));
    } else {
      lines.push(names.join(" · "));
    }
    if (settle && countEntered(round) && settle.balanced) lines.push("4인 합계 0원 ✓");
    lines.push("앱 설치 및 기록 저장:");
    return lines.join("\n");
  }

  function appText() {
    return "GolfDude · 4인 골프 내기 스코어카드\n" +
      "홀마다 바로 저장되고, 라운드가 끝나면 4인 정산까지 한 번에. 인터넷 없어도 기록돼요.\n" +
      "앱 설치 및 시작:";
  }

  /* ------------------------------------------------ 공유 / 복사 */
  function fullText(data) {
    return data.text + (data.url ? "\n" + data.url : "");
  }

  function legacyCopy(s) {
    return new Promise(function (resolve, reject) {
      try {
        var ta = document.createElement("textarea");
        ta.value = s;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.top = "-1000px";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0, s.length);
        var ok = document.execCommand("copy");
        document.body.removeChild(ta);
        if (ok) resolve(); else reject(new Error("copy failed"));
      } catch (e) { reject(e); }
    });
  }

  function copy(data) {
    var s = fullText(data);
    var nav = global.navigator || {};
    if (nav.clipboard && nav.clipboard.writeText) {
      return nav.clipboard.writeText(s).catch(function () { return legacyCopy(s); });
    }
    return legacyCopy(s);
  }

  /* {title, text, url} → {mode:'shared'|'copied'|'cancelled'|'failed'} */
  function shareData(data) {
    var nav = global.navigator || {};
    function fallback() {
      return copy(data).then(function () { return { mode: "copied" }; },
        function () { return { mode: "failed" }; });
    }
    if (nav.share && typeof nav.share === "function") {
      var p;
      try {
        p = nav.share(data);
      } catch (e) {
        return fallback();
      }
      return Promise.resolve(p).then(function () {
        return { mode: "shared" };
      }).catch(function (err) {
        /* 사용자가 공유 시트를 닫은 경우는 복사하지 않는다 */
        if (err && (err.name === "AbortError" || err.name === "CanceledError")) return { mode: "cancelled" };
        return fallback();
      });
    }
    return fallback();
  }

  function shareRound(round, settle) {
    return shareData({
      title: "GolfDude · " + (round.club || "라운드") + " 기록",
      text: roundText(round, settle),
      url: linkFor(round)
    });
  }

  function shareApp() {
    return shareData({
      title: "GolfDude · 4인 골프 내기 스코어카드",
      text: appText(),
      url: BASE_URL
    });
  }

  /* ------------------------------------------------ #share=… 읽기 */
  function readHash() {
    var h = String((global.location && global.location.hash) || "");
    var m = /^#share=([A-Za-z0-9\-_]+)$/.exec(h);
    if (!m) return "";
    try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; }
  }

  function clearHash() {
    try {
      global.history.replaceState(null, "", global.location.pathname + global.location.search);
    } catch (e) {
      global.location.hash = "";
    }
  }

  global.GolfShare = {
    VERSION: VERSION,
    BASE_URL: BASE_URL,
    encode: encodeRound,
    decode: decodeToken,
    linkFor: linkFor,
    roundText: roundText,
    shareData: shareData,
    shareRound: shareRound,
    shareApp: shareApp,
    readHash: readHash,
    clearHash: clearHash
  };
})(typeof self !== "undefined" ? self : this);
