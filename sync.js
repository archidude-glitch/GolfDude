/* GolfDude · 구글 시트 최종 저장 (Google Apps Script 웹훅)
 *
 * - 라운드가 확정된 뒤에만 보낸다. 보내는 것은 "최종 기록" 하나뿐.
 * - 설정에서 웹훅 URL + 보안 토큰을 한 번 넣으면 이 기기 IndexedDB에 저장된다.
 * - 실패하면 outbox에 남겨 두고, 앱을 다시 열거나 [다시 보내기]를 누르면 재시도한다.
 * - Content-Type: text/plain → 브라우저 사전요청(CORS preflight) 없이 전송.
 */
(function (global) {
  "use strict";

  var SYNC_VERSION = 1;
  var TIMEOUT_MS = 25000;

  function nowISO() { return new Date().toISOString(); }

  function payloadOf(round, result) {
    var cfg = round && round.players ? round : null;
    var names = (round.players || []).map(function (p) { return typeof p === "string" ? p : (p && p.name) || ""; });
    var holes = (result.holes || []).map(function (h) {
      return {
        hole: h.hole,
        par: h.par,
        nearpin_seat: h.nearpin_seat,
        scores: h.scores,
        net: h.net,
        doubled: !!h.doubled
      };
    });
    return {
      app: "GolfDude",
      version: SYNC_VERSION,
      round: {
        id: round.id,
        played_on: round.played_on,
        dow: round.dow || "",
        club: round.club,
        region: round.region || "",
        front_course: round.front_course,
        back_course: round.back_course,
        base_unit: round.base_unit
      },
      players: names,
      holes: holes,
      summary: {
        players: (result.players || []).map(function (p) {
          return {
            name: names[p.seat],
            strokes: p.strokes,
            base: p.base,
            bonus: p.bonus,
            nearpin: p.nearpin,
            final: p.final
          };
        }),
        sum: result.sum_final,
        balanced: !!result.balanced,
        doubled_holes: (result.doubled_holes || []).length,
        nearpin_holes: result.nearpin_holes || 0,
        total_par: result.total_par || 0
      }
    };
  }

  function request(url, payload) {
    return new Promise(function (resolve, reject) {
      if (!url || !/^https:\/\//i.test(url)) { reject(new Error("웹훅 URL이 올바르지 않아요 (https://…)")); return; }
      var ctrl = null, timer = null;
      var opts = {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(payload),
        redirect: "follow",
        cache: "no-store"
      };
      if (global.AbortController) {
        ctrl = new global.AbortController();
        opts.signal = ctrl.signal;
        timer = setTimeout(function () { ctrl.abort(); }, TIMEOUT_MS);
      }
      function done() { if (timer) clearTimeout(timer); }
      fetch(url, opts).then(function (r) {
        return r.text().then(function (text) {
          done();
          if (!r.ok) throw new Error("HTTP " + r.status);
          var j = null;
          try { j = JSON.parse(text); } catch (e) { j = null; }
          if (!j) throw new Error("시트 응답을 읽지 못했어요");
          if (j.ok === false) throw new Error(j.error || "시트가 거부했어요");
          resolve(j);
        });
      }).catch(function (e) {
        done();
        if (e && e.name === "AbortError") reject(new Error("응답이 없어요 (시간 초과)"));
        else reject(e);
      });
    });
  }

  function config() {
    return GolfDB.getMeta("sheet_cfg", { url: "", token: "" }).then(function (c) {
      return { url: (c && c.url) || "", token: (c && c.token) || "" };
    });
  }

  function saveConfig(cfg) {
    return GolfDB.setMeta("sheet_cfg", { url: (cfg.url || "").trim(), token: (cfg.token || "").trim() });
  }

  function markSynced(roundId, blockRow, target) {
    return GolfDB.getRound(roundId).then(function (r) {
      if (!r) return null;
      r.synced_at = nowISO();
      r.sheet_block_row = blockRow || null;
      r.sheet_target = target || "";
      return GolfDB.putRound(r).then(function () { return r; });
    });
  }

  /* 확정 라운드의 최종 기록을 전송한다. 실패하면 outbox에 남긴다. */
  function send(round, result, cfg) {
    cfg = cfg || null;
    var useCfg = cfg ? Promise.resolve(cfg) : config();
    return useCfg.then(function (c) {
      var payload = payloadOf(round, result);
      payload.token = c.token;
      return request(c.url, payload).then(function (reply) {
        return markSynced(round.id, reply.block_row, c.url).then(function () {
          return GolfDB.outboxDelete(round.id).catch(function () {});
        }).then(function () {
          return GolfDB.setMeta("last_sync", { at: nowISO(), round_id: round.id, block_row: reply.block_row || null });
        }).then(function () { return reply; });
      });
    });
  }

  /* 전송 실패 시: 보낼 내용을 그대로 outbox에 둔다. */
  function queue(round, result, error) {
    var payload = payloadOf(round, result);
    var item = {
      id: round.id,
      round_id: round.id,
      title: round.played_on + " · " + round.club,
      payload: payload,
      created_at: nowISO(),
      attempts: 1,
      last_error: String((error && error.message) || error || "")
    };
    return GolfDB.outboxAdd(item).then(function () { return item; });
  }

  function pending() { return GolfDB.outboxAll(); }

  /* outbox 재시도 — 성공한 것만 지우고, 실패하면 거기서 멈춘다. */
  function flush() {
    return config().then(function (c) {
      if (!c.url || !c.token) return { sent: 0, failed: 0, skipped: true };
      return GolfDB.outboxAll().then(function (items) {
        var out = { sent: 0, failed: 0, skipped: false };
        var chain = Promise.resolve();
        (items || []).forEach(function (item) {
          chain = chain.then(function () {
            if (out.failed) return null;
            var p = item.payload || {};
            var payload = JSON.parse(JSON.stringify(p));
            payload.token = c.token;
            return request(c.url, payload).then(function (reply) {
              return markSynced(item.round_id, reply.block_row, c.url)
                .then(function () { return GolfDB.outboxDelete(item.id); })
                .then(function () { out.sent++; });
            }).catch(function (e) {
              out.failed++;
              item.attempts = (item.attempts || 0) + 1;
              item.last_error = String(e.message || e);
              return GolfDB.outboxAdd(item);
            });
          });
        });
        return chain.then(function () { return out; });
      });
    });
  }

  global.GolfSync = {
    VERSION: SYNC_VERSION,
    payloadOf: payloadOf,
    config: config,
    saveConfig: saveConfig,
    send: send,
    queue: queue,
    pending: pending,
    flush: flush,
    markSynced: markSynced
  };
})(typeof self !== "undefined" ? self : this);
