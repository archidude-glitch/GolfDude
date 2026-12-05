/* GolfDude · 엑셀·구글 시트용 CSV 만들기
 *
 * - UTF-8 BOM(\uFEFF) + CRLF → PC 엑셀·모바일 엑셀·구글 시트에서 한글이 깨지지 않고 바로 열린다.
 * - 라운드 하나: 스코어카드(홀별 Par·배판·니어핀·4인 타수·손익) + 정산 요약 + 합계 0원 검증
 * - 전체 기록: 선수별 누적 + 라운드 요약
 * - 숫자 칸은 숫자로 써서 엑셀에서 바로 합계를 낼 수 있게 한다.
 */
(function (root, factory) {
  "use strict";
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.GolfCSV = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var BOM = "\uFEFF";
  var EOL = "\r\n";

  function pad2(n) { return (n < 10 ? "0" : "") + n; }
  function todayStr() {
    var d = new Date();
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }
  function stampStr() {
    var d = new Date();
    return todayStr() + " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }

  function val(v) {
    if (v === null || v === undefined || v === "") return "";
    if (typeof v === "number") return isFinite(v) ? String(Math.round(v)) : "";
    return String(v);
  }
  function cell(v) {
    var s = val(v);
    if (/[",\r\n]/.test(s) || /^\s|\s$/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }
  function line(arr) { return arr.map(cell).join(","); }
  function block(list) { return list.join(EOL); }

  function namesOf(round) {
    return (round && round.players ? round.players : []).map(function (p) {
      return typeof p === "string" ? p : ((p && p.name) || "");
    });
  }
  function has(v) { return v !== null && v !== undefined && v !== ""; }

  function safeName(s) {
    return String(s || "")
      .replace(/[\\/:*?"<>|\r\n\t]/g, "_")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 40) || "라운드";
  }

  function roundFilename(round) {
    var day = (round && round.played_on) || todayStr();
    return "GolfDude_" + day + "_" + safeName(round && round.club) + ".csv";
  }
  function historyFilename() {
    return "GolfDude_전체기록_" + todayStr() + ".csv";
  }

  /* ---------------------------------------------------- 라운드 하나 */
  function roundCSV(round, result) {
    if (!round) throw new Error("라운드가 없어요");
    var names = namesOf(round);
    var out = [];
    var holes = ((result && result.holes) || []).slice().sort(function (a, b) { return a.hole - b.hole; });

    out.push(line(["GolfDude 스코어카드 — " + round.club + " · " + round.played_on]));
    out.push(line(["라운드", round.played_on + (round.dow ? " (" + round.dow + ")" : "")]));
    out.push(line(["골프장", round.club]));
    out.push(line(["코스", round.front_course + " / " + round.back_course]));
    out.push(line(["타당 단위금액(원)", round.base_unit]));
    out.push(line(["상태", round.status === "finalized" ? "확정" : "진행 중"]));
    out.push(line(["내보낸 시각", stampStr()]));
    out.push("");
    out.push(line(["[스코어카드]"]));
    var head = ["홀", "Par", "배판", "니어핀"];
    for (var n = 0; n < 4; n++) { head.push((names[n] || ("선수" + (n + 1))) + " 타수"); head.push((names[n] || ("선수" + (n + 1))) + " 손익"); }
    out.push(line(head));

    function holeLine(h) {
      var np = "";
      if (typeof h.nearpin_seat === "number" && h.nearpin_seat >= 0 && h.nearpin_seat < 4) {
        np = (names[h.nearpin_seat] || ("선수" + (h.nearpin_seat + 1))) + (h.nearpin_ok ? " ✓" : "");
      }
      var r = [h.hole, h.par, h.doubled ? "×2" : "", np];
      for (var s = 0; s < 4; s++) {
        var st = h.scores ? h.scores[s] : null;
        r.push(has(st) ? st : "");
        r.push(has(st) ? (h.net ? h.net[s] : "") : "");
      }
      return r;
    }

    function sumRange(list) {
      var o = { par: 0, strokes: [0, 0, 0, 0], net: [0, 0, 0, 0], entered: [0, 0, 0, 0] };
      list.forEach(function (h) {
        o.par += Number(h.par) || 0;
        for (var s = 0; s < 4; s++) {
          var st = h.scores ? h.scores[s] : null;
          if (has(st)) { o.strokes[s] += Number(st); o.net[s] += Number(h.net ? h.net[s] : 0); o.entered[s]++; }
        }
      });
      return o;
    }
    function totalLine(label, sum) {
      var r = [label, sum.par, "", ""];
      for (var s = 0; s < 4; s++) {
        r.push(sum.entered[s] ? sum.strokes[s] : "");
        r.push(sum.entered[s] ? sum.net[s] : "");
      }
      return r;
    }

    var front = holes.filter(function (h) { return h.hole <= 9; });
    var back = holes.filter(function (h) { return h.hole > 9; });
    front.forEach(function (h) { out.push(line(holeLine(h))); });
    out.push(line(totalLine("전반 계", sumRange(front))));
    back.forEach(function (h) { out.push(line(holeLine(h))); });
    out.push(line(totalLine("후반 계", sumRange(back))));
    out.push(line(totalLine("합계", sumRange(holes))));

    out.push("");
    out.push(line(["[정산 요약]"]));
    out.push(line(["선수", "총타수", "홀손익", "보너스", "니어핀", "최종 손익"]));
    var t = { strokes: 0, base: 0, bonus: 0, nearpin: 0, final: 0 };
    var players = (result && result.players) || [];
    players.forEach(function (p) {
      var nm = names[p.seat] || ("선수" + (p.seat + 1));
      out.push(line([nm, p.strokes ? p.strokes : "", p.base, p.bonus, p.nearpin, p.final]));
      t.strokes += Number(p.strokes) || 0;
      t.base += Number(p.base) || 0;
      t.bonus += Number(p.bonus) || 0;
      t.nearpin += Number(p.nearpin) || 0;
      t.final += Number(p.final) || 0;
    });
    out.push(line(["합계", t.strokes || "", t.base, t.bonus, t.nearpin, t.final]));

    out.push("");
    var okBalance = !!(result && result.balanced);
    out.push(line(["4인 합계 0원 검증", okBalance ? "통과 (합계 0원)" : ("확인 필요 (합계 " + (result ? result.sum_final : "") + "원)")]));
    out.push(line(["배판 홀 수", (result && result.doubled_holes ? result.doubled_holes.length : 0)]));
    out.push(line(["니어핀 성공", (result && result.nearpin_holes) || 0]));
    out.push(line(["18홀 Par", (result && result.total_par) || 0]));

    return block(out);
  }

  /* ---------------------------------------------------- 전체 기록·누적 */
  function historyCSV(rounds) {
    var list = (rounds || []).slice();
    var out = [];
    var done = list.filter(function (r) { return r.status === "finalized"; });

    out.push(line(["GolfDude 전체 기록·누적 — " + todayStr()]));
    out.push(line(["기록한 라운드", list.length + "건"]));
    out.push(line(["확정 라운드", done.length + "건"]));
    out.push(line(["내보낸 시각", stampStr()]));
    out.push("");
    out.push(line(["[선수별 누적]"]));
    out.push(line(["선수", "라운드", "누적 손익", "평균 타수"]));

    var totals = {};
    var order = [];
    done.forEach(function (r) {
      (r.players || []).forEach(function (nm, i) {
        var t = totals[nm];
        if (!t) { t = totals[nm] = { rounds: 0, final: 0, strokes: 0, scored: 0 }; order.push(nm); }
        t.rounds++;
        t.final += Number(r.finals[i]) || 0;
        if (r.strokes[i]) { t.strokes += Number(r.strokes[i]) || 0; t.scored++; }
      });
    });
    order.sort(function (a, b) { return totals[b].final - totals[a].final; });
    if (!order.length) {
      out.push(line(["확정된 라운드가 아직 없어요"]));
    } else {
      order.forEach(function (nm) {
        var t = totals[nm];
        out.push(line([nm, t.rounds, t.final, t.scored ? Math.round(t.strokes / t.scored) : ""]));
      });
    }

    out.push("");
    out.push(line(["[전체 라운드 요약]"]));
    var head = ["날짜", "요일", "골프장", "코스", "타당 단위금액(원)", "상태",
                "선수1", "손익1", "선수2", "손익2", "선수3", "손익3", "선수4", "손익4", "합계"];
    out.push(line(head));
    list.forEach(function (r) {
      var row = [
        r.played_on, r.dow || "",
        r.club,
        (r.front_course || "") + " / " + (r.back_course || ""),
        r.base_unit,
        r.status === "finalized" ? "확정" : "진행 중"
      ];
      var sum = 0;
      for (var i = 0; i < 4; i++) {
        var nm = (r.players || [])[i] || "";
        var f = Number((r.finals || [])[i]) || 0;
        sum += f;
        row.push(nm);
        row.push(nm ? f : "");
      }
      row.push(sum);
      out.push(line(row));
    });

    return block(out);
  }

  /* ---------------------------------------------------- 내려받기 */
  function blobOf(text) {
    return new Blob([BOM + text], { type: "text/csv;charset=utf-8" });
  }

  function download(text, filename) {
    if (typeof document === "undefined" || typeof Blob === "undefined") {
      throw new Error("이 환경에서는 파일을 저장할 수 없어요");
    }
    var url = URL.createObjectURL(blobOf(text));
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.rel = "noopener";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      try { URL.revokeObjectURL(url); } catch (e) {}
      if (a.parentNode) a.parentNode.removeChild(a);
    }, 4000);
    return filename;
  }

  return {
    BOM: BOM,
    roundCSV: roundCSV,
    historyCSV: historyCSV,
    roundFilename: roundFilename,
    historyFilename: historyFilename,
    blobOf: blobOf,
    download: download,
    save: download
  };
});
