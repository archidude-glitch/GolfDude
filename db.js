/* GolfDude · IndexedDB 저장소
 *
 * rounds : 라운드 원본(홀별 스코어 포함) — 홀 입력마다 즉시 덮어쓴다.
 * meta   : 설정·골프장 목록·마지막 라운드 등 작은 값들 (k, v)
 * outbox : 구글 시트로 아직 못 보낸 최종 기록 (재시도용)
 */
(function (global) {
  "use strict";

  var DB_NAME = "golfdude";
  var DB_VERSION = 1;
  var _db = null;

  function open() {
    if (_db) return Promise.resolve(_db);
    return new Promise(function (resolve, reject) {
      if (!global.indexedDB) { reject(new Error("이 브라우저에서는 저장소를 쓸 수 없어요")); return; }
      var req = global.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function (e) {
        var db = req.result;
        if (!db.objectStoreNames.contains("rounds")) db.createObjectStore("rounds", { keyPath: "id" });
        if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "k" });
        if (!db.objectStoreNames.contains("outbox")) db.createObjectStore("outbox", { keyPath: "id" });
      };
      req.onsuccess = function () { _db = req.result; resolve(_db); };
      req.onerror = function () { reject(req.error || new Error("저장소를 열지 못했어요")); };
      req.onblocked = function () { reject(new Error("다른 창에서 앱을 쓰고 있어요. 그 창을 닫고 다시 열어 주세요")); };
    });
  }

  function store(name, mode) {
    return open().then(function (db) {
      return db.transaction(name, mode).objectStore(name);
    });
  }

  function wrap(request) {
    return new Promise(function (resolve, reject) {
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { reject(request.error); };
    });
  }

  function getAll(name) {
    return store(name, "readonly").then(function (st) { return wrap(st.getAll()); });
  }

  var GolfDB = {
    open: open,

    /* ---------------- meta ---------------- */
    getMeta: function (k, fallback) {
      return store("meta", "readonly").then(function (st) { return wrap(st.get(k)); })
        .then(function (row) { return row ? row.v : fallback; });
    },
    setMeta: function (k, v) {
      return store("meta", "readwrite").then(function (st) { return wrap(st.put({ k: k, v: v })); });
    },
    delMeta: function (k) {
      return store("meta", "readwrite").then(function (st) { return wrap(st.delete(k)); });
    },

    /* ---------------- rounds ---------------- */
    putRound: function (r) {
      return store("rounds", "readwrite").then(function (st) { return wrap(st.put(r)); });
    },
    getRound: function (id) {
      return store("rounds", "readonly").then(function (st) { return wrap(st.get(id)); });
    },
    allRounds: function () {
      return getAll("rounds").then(function (list) {
        return (list || []).sort(function (a, b) {
          if (a.played_on === b.played_on) return (a.created_at || "") < (b.created_at || "") ? 1 : -1;
          return a.played_on < b.played_on ? 1 : -1;
        });
      });
    },
    deleteRound: function (id) {
      return store("rounds", "readwrite").then(function (st) { return wrap(st.delete(id)); });
    },
    activeRound: function () {
      return GolfDB.allRounds().then(function (list) {
        for (var i = 0; i < list.length; i++) if (list[i].status !== "finalized") return list[i];
        return null;
      });
    },

    /* ---------------- 골프장 DB 캐시 ---------------- */
    getCourses: function () { return GolfDB.getMeta("courses", null); },
    setCourses: function (payload) { return GolfDB.setMeta("courses", payload); },

    /* ---------------- outbox ---------------- */
    outboxAdd: function (item) {
      return store("outbox", "readwrite").then(function (st) { return wrap(st.put(item)); });
    },
    outboxAll: function () { return getAll("outbox"); },
    outboxDelete: function (id) {
      return store("outbox", "readwrite").then(function (st) { return wrap(st.delete(id)); });
    },

    /* ---------------- 기타 ---------------- */
    estimate: function () {
      if (global.navigator && navigator.storage && navigator.storage.estimate) return navigator.storage.estimate();
      return Promise.resolve(null);
    }
  };

  global.GolfDB = GolfDB;
})(typeof self !== "undefined" ? self : this);
