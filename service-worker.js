/* Home TV 3.0 | Offline Application Shell Service Worker | iOS 12.2+ & ES5 Compatible
 * Caches ONLY the lightweight application shell, wallpaper, and channel JSON.
 * NEVER caches live video streams, weather APIs, or LibreTV API responses.
 */
'use strict';

var CACHE_NAME = 'home-tv-shell-v4.8.3';
var APP_SHELL = [
  './',
  './index.html',
  './style.css',
  './manifest.json',
  './manifest-remote.json',
  './icon.png',
  './assets/lptv-logo.png',
  './assets/lptv-remote-logo.png',
  './assets/icons/lptv-app-180.png',
  './assets/icons/lptv-remote-180.png',
  './remote.html',
  './wifi-remote.html',
  './assets/backgrounds/jiuzhaigou-wallpaper.jpg',
  './assets/tv-artwork/tv-cctv.svg',
  './assets/tv-artwork/tv-satellite.svg',
  './assets/tv-artwork/tv-news.svg',
  './assets/tv-artwork/tv-doc.svg',
  './assets/tv-artwork/tv-sports.svg',
  './assets/tv-artwork/tv-cinema.svg',
  './artwork.js',
  './i18n.js',
  './core.js',
  './catalog.js',
  './resolver.js',
  './deletions.js',
  './vod-store.js',
  './app.js',
  './updater.js',
  './calendar.js',
  './weather.js',
  './resolver-hub.js',
  './libretv.js',
  './tv.js',
  './vod-player.js',
  './cinema.js',
  './ui.js',
  './voice-nlu.js',
  './speech-adapter.js',
  './cloud-remote.js',
  './cast.js',
  './keys.js',
  './pair.js',
  './movies.js',
  './household.js',
  './data/version.json',
  './data/channels.json',
  './data/config.json'
];

function isMediaRequest(url) {
  return /\.(m3u8|ts|m4s|mp4|mkv|flv|mp3|aac|webm)(\?|$)/i.test(url);
}

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(APP_SHELL).catch(function () {
        return Promise.resolve();
      });
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (names) {
      return Promise.all(names.map(function (name) {
        if (name.indexOf('home-tv-shell-') === 0 && name !== CACHE_NAME) {
          return caches.delete(name);
        }
        return Promise.resolve();
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (!req || req.method !== 'GET') { return; }

  var url = req.url || '';
  if (url.indexOf(self.location.origin) !== 0) { return; }
  if (url.indexOf('/api/') >= 0) { return; }
  if (isMediaRequest(url) || /[?&]t=\d+/.test(url)) { return; }

  event.respondWith(
    fetch(req).then(function (response) {
      if (response && response.status === 200 && response.type === 'basic') {
        var copy = response.clone();
        caches.open(CACHE_NAME).then(function (cache) {
          cache.put(req, copy);
        });
      }
      return response;
    }).catch(function () {
      return caches.match(req, { ignoreSearch: true }).then(function (cached) {
        if (cached) { return cached; }
        if (req.mode === 'navigate') {
          return caches.match('./index.html');
        }
        return new Response('Offline', { status: 503, statusText: 'Offline' });
      });
    })
  );
});
