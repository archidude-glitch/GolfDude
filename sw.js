/* GolfDude · 서비스워커
 *
 * - 앱 셸과 data/courses.json 을 미리 캐시해서 비행기·골프장에서도 그대로 열린다.
 * - 라운딩 중에는 새로고침을 시키지 않는다. 새 버전은 조용히 기다렸다가
 *   설정 화면의 [새 버전 적용]을 눌렀을 때만 갈아끼운다.
 * - 구글 시트로 보내는 POST 요청은 건드리지 않고 네트워크로 그대로 보낸다.
 */
var CACHE_NAME = "golfdude-v1.0.7";

var SHELL = [
  "./",
  "./index.html",
  "./style.css?v=1.0.7",
  "./engine.js?v=1.0.7",
  "./db.js?v=1.0.7",
  "./sync.js?v=1.0.7",
  "./csv.js?v=1.0.7",
  "./share.js?v=1.0.7",
  "./app.js?v=1.0.7",
  "./manifest.webmanifest",
  "./data/courses.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/maskable-512.png",
  "./icons/apple-touch-icon.png"
];

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      /* cache:'reload' — 브라우저 HTTP 캐시에 남은 옛 파일을 집어오지 않게 한다 */
      return Promise.all(SHELL.map(function (url) {
        return cache.add(new Request(url, { cache: "reload" }));
      }));
    }).then(function () {
      /* 첫 설치일 때만 바로 제어를 잡는다(업데이트는 사용자가 누를 때). */
      if (!self.registration.active) return self.skipWaiting();
      return null;
    })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (k !== CACHE_NAME) return caches.delete(k);
        return null;
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener("message", function (event) {
  var data = event.data || {};
  if (data.type === "SKIP_WAITING") self.skipWaiting();
});

function isSameOrigin(url) {
  try { return new URL(url).origin === self.location.origin; } catch (e) { return false; }
}

self.addEventListener("fetch", function (event) {
  var req = event.request;
  if (req.method !== "GET") return;              /* 시트 전송(POST)은 그대로 */
  if (!isSameOrigin(req.url)) return;

  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(function (hit) {
      var network = fetch(req).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE_NAME).then(function (c) { c.put(req, copy); }).catch(function () {});
        }
        return res;
      }).catch(function () { return null; });

      if (hit) return hit;                        /* 캐시 먼저 → 야외에서도 즉시 */

      return network.then(function (res) {
        if (res) return res;
        if (req.mode === "navigate") return caches.match("./index.html");
        if (req.destination === "image") return caches.match("./icons/icon-192.png");
        return new Response("offline", { status: 504, statusText: "offline" });
      });
    })
  );
});
