/* Home TV 3.0 | Real Weather Widgets (Harbin & San Diego via Open-Meteo) | ES5 */
(function (w, d) {
  'use strict';

  var CACHE_KEY = 'home-tv-weather-cache-v1';
  var REFRESH_MS = 45 * 60 * 1000; // 45 minutes (within 30-60 min requirement)

  var CITIES = [
    {
      id: 'harbin',
      nameZh: '哈尔滨',
      nameEn: 'Harbin',
      lat: 45.8038,
      lon: 126.5349,
      tz: 'Asia/Shanghai'
    },
    {
      id: 'sandiego',
      nameZh: '圣地亚哥',
      nameEn: 'San Diego',
      lat: 32.7157,
      lon: -117.1611,
      tz: 'America/Los_Angeles'
    }
  ];

  var WEEKDAYS_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  function el(id) { return d.getElementById(id); }
  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  function readCache() {
    try {
      var raw = w.localStorage.getItem(CACHE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (ignore) {
      return {};
    }
  }

  function writeCache(obj) {
    try { w.localStorage.setItem(CACHE_KEY, JSON.stringify(obj)); } catch (ignore) {}
  }

  function wmoInfo(code) {
    var c = Number(code);
    if (c === 0) { return { text: '晴', icon: 'sun' }; }
    if (c === 1) { return { text: '晴间多云', icon: 'partly' }; }
    if (c === 2) { return { text: '多云', icon: 'partly' }; }
    if (c === 3) { return { text: '阴', icon: 'cloud' }; }
    if (c === 45 || c === 48) { return { text: '雾', icon: 'fog' }; }
    if ((c >= 51 && c <= 57) || (c >= 61 && c <= 67) || (c >= 80 && c <= 82)) {
      return { text: c >= 63 || c >= 81 ? '中雨' : '小雨', icon: 'rain' };
    }
    if ((c >= 71 && c <= 77) || c === 85 || c === 86) {
      return { text: c >= 75 || c === 86 ? '大雪' : '小雪', icon: 'snow' };
    }
    if (c >= 95) { return { text: '雷雨', icon: 'storm' }; }
    return { text: '多云', icon: 'cloud' };
  }

  function iconSvg(kind) {
    if (kind === 'sun') {
      return '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2.5M12 19.5V22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M2 12h2.5M19.5 12H22M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"></path></svg>';
    }
    if (kind === 'partly') {
      return '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9.5" cy="9" r="3"></circle><path d="M9.5 3.5V5M4 9h1.5M5.6 5.6l1.1 1.1M13.4 5.6l-1.1 1.1"></path><path d="M8.5 19h9a3.5 3.5 0 0 0 .5-7 4.8 4.8 0 0 0-9.2-1.2A3.2 3.2 0 0 0 8.5 19z"></path></svg>';
    }
    if (kind === 'rain') {
      return '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 15.5h11a3.5 3.5 0 0 0 .4-7 5 5 0 0 0-9.7-1.4A3.4 3.4 0 0 0 6.5 15.5z"></path><path d="M9 18.5l-1 2.5M13 18.5l-1 2.5M17 18.5l-1 2.5"></path></svg>';
    }
    if (kind === 'snow') {
      return '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 15h11a3.5 3.5 0 0 0 .4-7 5 5 0 0 0-9.7-1.4A3.4 3.4 0 0 0 6.5 15z"></path><circle cx="9" cy="19" r="0.9" fill="currentColor"></circle><circle cx="13" cy="20" r="0.9" fill="currentColor"></circle><circle cx="17" cy="19" r="0.9" fill="currentColor"></circle></svg>';
    }
    if (kind === 'storm') {
      return '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 15h11a3.5 3.5 0 0 0 .4-7 5 5 0 0 0-9.7-1.4A3.4 3.4 0 0 0 6.5 15z"></path><polyline points="13 15 10.5 19 13.5 19 11 22"></polyline></svg>';
    }
    if (kind === 'fog') {
      return '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 10h16M3 14h18M6 18h12"></path></svg>';
    }
    return '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 18h11a3.5 3.5 0 0 0 .4-7 5 5 0 0 0-9.7-1.4A3.4 3.4 0 0 0 6.5 18z"></path></svg>';
  }

  function formatStamp(ms) {
    if (!ms) { return ''; }
    var dt = new Date(ms);
    return pad2(dt.getHours()) + ':' + pad2(dt.getMinutes());
  }

  function dayLabel(isoDate, idx) {
    if (idx === 0) { return '明天'; }
    var parts = String(isoDate || '').split('-');
    if (parts.length !== 3) { return isoDate; }
    var dt = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])));
    return WEEKDAYS_ZH[dt.getUTCDay()];
  }

  function renderCity(city, entry, staleNote) {
    var tempEl = el('w-' + city.id + '-temp');
    var condEl = el('w-' + city.id + '-cond');
    var iconEl = el('w-' + city.id + '-icon');
    var hlEl = el('w-' + city.id + '-hl');
    var fcEl = el('w-' + city.id + '-forecast');
    var metaEl = el('w-' + city.id + '-meta');
    if (!tempEl || !fcEl) { return; }

    if (!entry || !isFinite(entry.temp)) {
      tempEl.textContent = '--°';
      if (condEl) { condEl.textContent = staleNote || '暂未获取天气'; }
      if (hlEl) { hlEl.textContent = ''; }
      if (iconEl) { iconEl.innerHTML = iconSvg('cloud'); }
      fcEl.textContent = '';
      if (metaEl) { metaEl.textContent = staleNote || '等待联网获取实时天气'; }
      return;
    }

    var info = wmoInfo(entry.code);
    tempEl.textContent = Math.round(entry.temp) + '°';
    if (condEl) { condEl.textContent = info.text; }
    if (iconEl) { iconEl.innerHTML = iconSvg(info.icon); }
    if (hlEl && isFinite(entry.high) && isFinite(entry.low)) {
      hlEl.textContent = '最高 ' + Math.round(entry.high) + '°  最低 ' + Math.round(entry.low) + '°';
    }

    fcEl.textContent = '';
    var days = Array.isArray(entry.forecast) ? entry.forecast.slice(0, 3) : [];
    days.forEach(function (day, idx) {
      var row = d.createElement('div');
      row.className = 'w-fc-row';

      var dName = d.createElement('span');
      dName.className = 'w-fc-day';
      dName.textContent = dayLabel(day.date, idx);

      var dCond = d.createElement('span');
      dCond.className = 'w-fc-cond';
      dCond.textContent = wmoInfo(day.code).text;

      var dRange = d.createElement('span');
      dRange.className = 'w-fc-range';
      dRange.textContent = Math.round(day.low) + '° / ' + Math.round(day.high) + '°';

      row.appendChild(dName);
      row.appendChild(dCond);
      row.appendChild(dRange);
      fcEl.appendChild(row);
    });

    if (metaEl) {
      var ageMin = entry.updatedAt ? Math.floor((Date.now() - entry.updatedAt) / 60000) : 0;
      if (staleNote) {
        metaEl.textContent = '缓存 ' + formatStamp(entry.updatedAt) + ' · ' + staleNote;
      } else if (ageMin > 60) {
        metaEl.textContent = '上次更新 ' + formatStamp(entry.updatedAt);
      } else {
        metaEl.textContent = '更新于 ' + formatStamp(entry.updatedAt);
      }
    }
  }

  function fetchCity(city, cache) {
    var url = 'https://api.open-meteo.com/v1/forecast' +
      '?latitude=' + city.lat +
      '&longitude=' + city.lon +
      '&current=temperature_2m,weather_code' +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min' +
      '&timezone=' + encodeURIComponent(city.tz) +
      '&forecast_days=4';

    var xhr = new XMLHttpRequest();
    xhr.open('GET', url, true);
    xhr.timeout = 10000;
    xhr.onload = function () {
      if (xhr.status < 200 || xhr.status >= 300) {
        renderCity(city, cache[city.id], '天气服务暂不可用');
        return;
      }
      try {
        var data = JSON.parse(xhr.responseText);
        if (!data || !data.current || !data.daily || !Array.isArray(data.daily.time)) {
          throw Error('invalid');
        }
        var forecast = [];
        var i;
        // Daily index 0 is today; indices 1..3 are next 3 days
        for (i = 1; i < Math.min(4, data.daily.time.length); i++) {
          forecast.push({
            date: data.daily.time[i],
            code: data.daily.weather_code[i],
            high: data.daily.temperature_2m_max[i],
            low: data.daily.temperature_2m_min[i]
          });
        }
        var entry = {
          temp: data.current.temperature_2m,
          code: data.current.weather_code,
          high: data.daily.temperature_2m_max[0],
          low: data.daily.temperature_2m_min[0],
          forecast: forecast,
          updatedAt: Date.now()
        };
        cache = readCache();
        cache[city.id] = entry;
        writeCache(cache);
        renderCity(city, entry, '');
      } catch (e) {
        renderCity(city, cache[city.id], '天气解析失败');
      }
    };
    xhr.onerror = xhr.ontimeout = function () {
      renderCity(city, cache[city.id], '离线');
    };
    try { xhr.send(); } catch (e) { renderCity(city, cache[city.id], '离线'); }
  }

  function refresh(force) {
    var cache = readCache();
    var now = Date.now();
    CITIES.forEach(function (city) {
      var cached = cache[city.id];
      if (cached) { renderCity(city, cached, ''); }
      else { renderCity(city, null, '正在获取…'); }
      if (force || !cached || !cached.updatedAt || (now - cached.updatedAt) >= REFRESH_MS) {
        fetchCity(city, cache);
      }
    });
  }

  w.TVWeather = {
    refresh: function () { refresh(true); },
    cities: CITIES,
    wmoInfo: wmoInfo
  };

  if (d.getElementById('w-harbin-temp')) {
    refresh(false);
    w.setInterval(function () {
      if (d.hidden || (d.body && (d.body.classList.contains('tv-mode') || d.body.classList.contains('vod-playing')))) {
        return;
      }
      refresh(false);
    }, REFRESH_MS);
  }
}(window, document));
