/* GolfDude · 정산 엔진 (순수 함수) — mini-apps/golf-betting/engine.py 와 100% 동일한 규칙.
 *
 * 규칙 요약
 * - 기본: 각 홀에서 4명 모든 쌍 (i, j)에 대해 둘 다 스코어가 입력된 경우
 *         (score[j] - score[i]) * 해당홀 단위금액
 * - 배판(×2): 4명 중 한 명이라도 아래 중 하나면 그 홀 단위금액 = 기본 단위 × 2
 *         · 버디 이하 (score - par <= -1) — 모든 홀
 *         · 큰 실수: 파3 홀은 더블보기 이상 (score - par >= 2),
 *                     파4·파5·파6 홀은 트리플보기 이상 (score - par >= 3)
 * - 보너스(해당 홀 단위금액 기준): 홀인원 → 다른 3명이 각 +5타분,
 *         이글 이하 → 다른 3명이 각 +3타분
 * - 파3 니어핀: 파 = +1타분, 버디 이하 = +2타분 (다른 3명이 지급)
 * - 4인 순손익 합은 항상 0
 */
(function (root, factory) {
  "use strict";
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.GolfEngine = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var SEATS = 4;
  var PAR_FOR_NEARPIN = 3;

  function toInt(v) {
    if (v === null || v === undefined || v === "") return null;
    var n = typeof v === "number" ? v : Number(v);
    if (!isFinite(n)) return null;
    return Math.trunc(n);
  }

  /* 타수 명칭 — 양파(규정타수의 2배) 이상은 더 올라가지 않고 양파로 멈춘다.
   * 파3: 6타(+3)부터, 파4: 8타(+4)부터, 파5: 10타(+5)부터 양파. */
  function scoreBadge(strokes, par) {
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

  function settleHole(par, unit, scores, nearpinSeat) {
    par = toInt(par);
    unit = toInt(unit);
    scores = scores || [];
    var sc = [], i, j;
    for (i = 0; i < SEATS; i++) sc.push(toInt(scores[i]));
    var npSeat = toInt(nearpinSeat);
    if (npSeat !== null && (npSeat < 0 || npSeat >= SEATS)) npSeat = null;
    if (par !== PAR_FOR_NEARPIN) npSeat = null;

    var entered = sc.filter(function (s) { return s !== null; });
    var bigMiss = par <= PAR_FOR_NEARPIN ? 2 : 3;
    var doubled = entered.some(function (s) { return (s - par) >= bigMiss || (s - par) <= -1; });
    var holeUnit = doubled ? unit * 2 : unit;

    var base = [0, 0, 0, 0], bonus = [0, 0, 0, 0], near = [0, 0, 0, 0];

    for (i = 0; i < SEATS; i++) {
      if (sc[i] === null) continue;
      for (j = i + 1; j < SEATS; j++) {
        if (sc[j] === null) continue;
        var amt = (sc[j] - sc[i]) * holeUnit;
        base[i] += amt;
        base[j] -= amt;
      }
    }

    for (i = 0; i < SEATS; i++) {
      var s = sc[i];
      if (s === null) continue;
      var add = 0;
      if (s === 1) add = 5 * holeUnit;
      else if ((s - par) <= -2) add = 3 * holeUnit;
      if (add) {
        bonus[i] += (SEATS - 1) * add;
        for (j = 0; j < SEATS; j++) if (j !== i) bonus[j] -= add;
      }
    }

    var nearpinOk = false, nearpinSteps = 0;
    if (npSeat !== null) {
      var ns = sc[npSeat];
      if (ns !== null) {
        if (ns <= par - 1) nearpinSteps = 2;
        else if (ns === par) nearpinSteps = 1;
      }
      if (nearpinSteps) {
        nearpinOk = true;
        var pay = nearpinSteps * holeUnit;
        near[npSeat] += (SEATS - 1) * pay;
        for (j = 0; j < SEATS; j++) if (j !== npSeat) near[j] -= pay;
      }
    }

    var net = [], badges = [], sum = 0;
    for (i = 0; i < SEATS; i++) {
      net.push(base[i] + bonus[i] + near[i]);
      badges.push(scoreBadge(sc[i], par));
      sum += net[i];
    }

    return {
      par: par,
      hole_unit: holeUnit,
      doubled: doubled,
      nearpin_seat: npSeat,
      nearpin_ok: nearpinOk,
      nearpin_steps: nearpinSteps,
      scores: sc,
      base: base,
      bonus: bonus,
      nearpin: near,
      net: net,
      badges: badges,
      hole_sum: sum
    };
  }

  function settleRound(unit, holes, names) {
    unit = toInt(unit);
    var list = (holes || []).slice().sort(function (a, b) {
      return toInt(a && a.hole) - toInt(b && b.hole);
    });
    var outHoles = [];
    var players = [];
    for (var s0 = 0; s0 < SEATS; s0++) {
      players.push({ seat: s0, strokes: 0, holes_entered: 0, base: 0, bonus: 0, nearpin: 0, final: 0 });
    }
    var doubledHoles = [], nearpinHoles = 0, totalPar = 0;

    for (var k = 0; k < list.length; k++) {
      var item = list[k] || {};
      var res = settleHole(item.par, unit, item.scores || [], item.nearpin_seat);
      res.hole = toInt(item.hole);
      res.front = res.hole <= 9;
      outHoles.push(res);
      if (res.doubled && res.scores.some(function (x) { return x !== null; })) doubledHoles.push(res.hole);
      if (res.nearpin_ok) nearpinHoles++;
      totalPar += res.par;
      for (var s = 0; s < SEATS; s++) {
        var p = players[s];
        p.base += res.base[s];
        p.bonus += res.bonus[s];
        p.nearpin += res.nearpin[s];
        p.final += res.net[s];
        var st = res.scores[s];
        if (st !== null) { p.strokes += st; p.holes_entered++; }
      }
    }

    if (names) {
      for (var n = 0; n < SEATS; n++) players[n].name = n < names.length ? names[n] : "";
    }

    var total = 0;
    for (var t = 0; t < SEATS; t++) total += players[t].final;

    return {
      unit: unit,
      holes: outHoles,
      players: players,
      sum_final: total,
      balanced: total === 0,
      doubled_holes: doubledHoles,
      nearpin_holes: nearpinHoles,
      total_par: totalPar
    };
  }

  return {
    SEATS: SEATS,
    toInt: toInt,
    scoreBadge: scoreBadge,
    settleHole: settleHole,
    settleRound: settleRound
  };
});
