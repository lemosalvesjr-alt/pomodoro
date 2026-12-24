'use strict';

// Service Worker restrito ao escopo /pomodoro/web/. Todos os recursos são
// locais e resolvidos relativos à pasta do próprio worker.
var CACHE_PREFIX = 'pomodoro-previa-';
var CACHE_NAME = 'pomodoro-previa-pr2-v6';
var SCOPE_URL = new URL('./', self.location.href);
var INDEX_URL = new URL('./index.html', SCOPE_URL).href;

var ESSENTIAL_PATHS = [
  './',
  './index.html',
  './styles.css',
  './core.js',
  './app.js',
  './manifest.webmanifest',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

var ESSENTIAL_URLS = ESSENTIAL_PATHS.map(function (path) {
  return new URL(path, SCOPE_URL).href;
});

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.delete(CACHE_NAME).then(function () {
      return caches.open(CACHE_NAME);
    }).then(function (cache) {
      return cache.addAll(ESSENTIAL_URLS.map(function (url) {
        return new Request(url, { cache: 'reload' });
      }));
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        if (key.indexOf(CACHE_PREFIX) === 0 && key !== CACHE_NAME) {
          return caches.delete(key);
        }
        return Promise.resolve(false);
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method !== 'GET') return;

  var url = new URL(request.url);
  if (url.origin !== SCOPE_URL.origin) return;
  if (url.pathname.indexOf(SCOPE_URL.pathname) !== 0) return;

  var isMainNavigation = request.mode === 'navigate' &&
    (url.pathname === SCOPE_URL.pathname || url.pathname === new URL(INDEX_URL).pathname);

  event.respondWith((async function () {
    if (isMainNavigation) {
      var cache = await caches.open(CACHE_NAME);
      var cachedIndex = await cache.match(INDEX_URL);
      if (cachedIndex) return cachedIndex;
    }

    var resources = await caches.open(CACHE_NAME);
    var cached = await resources.match(request);
    if (cached) return cached;

    return fetch(request);
  })());
});
