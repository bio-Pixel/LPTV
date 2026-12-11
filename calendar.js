/* Home TV 3.0 | World Clocks (Beijing & California w/ Auto DST) & Offline Chinese Lunar Calendar | ES5 */
(function (w, d) {
  'use strict';

  // Classic bit-packed Chinese Lunar Calendar table (1900-2100)
  // Bits 0-3: leap month (0 if none); Bits 4-15: 12 months (1=30d, 0=29d); Bit 16: leap month days (1=30d, 0=29d)
  var LUNAR_INFO = [
    0x04bd8,0x04ae0,0x0a570,0x054d5,0x0d260,0x0d950,0x16554,0x056a0,0x09ad0,0x055d2,
    0x04ae0,0x0a5b6,0x0a4d0,0x0d250,0x1d255,0x0b540,0x0d6a0,0x0ada2,0x095b0,0x14977,
    0x04970,0x0a4b0,0x0b4b5,0x06a50,0x06d40,0x1ab54,0x02b60,0x09570,0x052f2,0x04970,
    0x06566,0x0d4a0,0x0ea50,0x06e95,0x05ad0,0x02b60,0x186e3,0x092e0,0x1c8d7,0x0c950,
    0x0d4a0,0x1d8a6,0x0b550,0x056a0,0x1a5b4,0x025d0,0x092d0,0x0d2b2,0x0a950,0x0b557,
    0x06ca0,0x0b550,0x15355,0x04da0,0x0a5b0,0x14573,0x052b0,0x0a9a8,0x0e950,0x06aa0,
    0x0aea6,0x0ab50,0x04b60,0x0aae4,0x0a570,0x05260,0x0f263,0x0d950,0x05b57,0x056a0,
    0x096d0,0x04dd5,0x04ad0,0x0a4d0,0x0d4d4,0x0d250,0x0d558,0x0b540,0x0b6a0,0x195a6,
    0x095b0,0x049b0,0x0a974,0x0a4b0,0x0b27a,0x06a50,0x06d40,0x0af46,0x0ab60,0x09570,
    0x04af5,0x04970,0x064b0,0x074a3,0x0ea50,0x06b58,0x055c0,0x0ab60,0x096d5,0x092e0,
    0x0c960,0x0d954,0x0d4a0,0x0da50,0x07552,0x056a0,0x0abb7,0x025d0,0x092d0,0x0cab5,
    0x0a950,0x0b4a0,0x0baa4,0x0ad50,0x055d9,0x04ba0,0x0a5b0,0x15176,0x052b0,0x0a930,
    0x07954,0x06aa0,0x0ad50,0x05b52,0x04b60,0x0a6e6,0x0a4e0,0x0d260,0x0ea65,0x0d530,
    0x05aa0,0x076a3,0x096d0,0x04afb,0x04ad0,0x0a4d0,0x1d0b6,0x0d250,0x0d520,0x0dd45,
    0x0b5a0,0x056d0,0x055b2,0x049b0,0x0a577,0x0a4b0,0x0aa50,0x1b255,0x06d20,0x0ada0,
    0x14b63,0x09370,0x049f8,0x04970,0x064b0,0x168a6,0x0ea50,0x06b20,0x1a6c4,0x0aae0,
    0x0a2e0,0x0d2e3,0x0c960,0x0d557,0x0d4a0,0x0da50,0x05d55,0x056a0,0x0a6d0,0x055d4,
    0x052d0,0x0a9b8,0x0a950,0x0b4a0,0x0b6a6,0x0ad50,0x055a0,0x0aba4,0x0a5b0,0x052b0,
    0x0b273,0x06930,0x07337,0x06aa0,0x0ad50,0x14b55,0x04b60,0x0a570,0x054e4,0x0d160,
    0x0e968,0x0d520,0x0daa0,0x16aa6,0x056d0,0x04ae0,0x0a9d4,0x0a2d0,0x0d150,0x0f252,
    0x0d520
  ];

  var SOLAR_TERM_INFO = [
    0, 21208, 42467, 63836, 85337, 107014, 128867, 150921,
    173149, 195551, 218072, 240693, 263343, 285989, 308563, 331033,
    353350, 375494, 397447, 419210, 440795, 462224, 483532, 504758
  ];

  var SOLAR_TERMS = [
    '小寒', '大寒', '立春', '雨水', '惊蛰', '春分',
    '清明', '谷雨', '立夏', '小满', '芒种', '夏至',
    '小暑', '大暑', '立秋', '处暑', '白露', '秋分',
    '寒露', '霜降', '立冬', '小雪', '大雪', '冬至'
  ];

  var GAN = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸'];
  var ZHI = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥'];
  var ZODIAC = ['鼠', '牛', '虎', '兔', '龙', '蛇', '马', '羊', '猴', '鸡', '狗', '猪'];
  var LUNAR_MONTHS = ['正', '二', '三', '四', '五', '六', '七', '八', '九', '十', '冬', '腊'];
  var LUNAR_DAYS_PREFIX = ['初', '十', '廿', '三'];
  var CN_NUMS = ['日', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
  var WEEKDAYS_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  var WEEKDAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  var LUNAR_FESTIVALS = {
    '1-1': '春节',
    '1-15': '元宵节',
    '2-2': '龙抬头',
    '5-5': '端午节',
    '7-7': '七夕',
    '7-15': '中元节',
    '8-15': '中秋节',
    '9-9': '重阳节',
    '12-8': '腊八节',
    '12-23': '小年'
  };

  var SOLAR_FESTIVALS = {
    '1-1': '元旦',
    '5-1': '劳动节',
    '6-1': '儿童节',
    '10-1': '国庆节'
  };

  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  function leapMonth(y) {
    if (y < 1900 || y > 2100) { return 0; }
    return LUNAR_INFO[y - 1900] & 0xf;
  }

  function leapDays(y) {
    if (!leapMonth(y)) { return 0; }
    return (LUNAR_INFO[y - 1900] & 0x10000) ? 30 : 29;
  }

  function monthDays(y, m) {
    if (y < 1900 || y > 2100) { return 29; }
    return (LUNAR_INFO[y - 1900] & (0x10000 >> m)) ? 30 : 29;
  }

  function lYearDays(y) {
    var i, sum = 348;
    for (i = 0x8000; i > 0x8; i >>= 1) {
      sum += (LUNAR_INFO[y - 1900] & i) ? 1 : 0;
    }
    return sum + leapDays(y);
  }

  function lunarDayName(day) {
    if (day === 10) { return '初十'; }
    if (day === 20) { return '二十'; }
    if (day === 30) { return '三十'; }
    return LUNAR_DAYS_PREFIX[Math.floor(day / 10)] + CN_NUMS[day % 10];
  }

  function solarTermDay(y, n) {
    var offMs = 31556925974.7 * (y - 1900) + SOLAR_TERM_INFO[n] * 60000;
    var base = Date.UTC(1900, 0, 6, 2, 5);
    var dt = new Date(base + offMs);
    // Shift to Beijing UTC+8 for China calendar day
    var bj = new Date(dt.getTime() + 8 * 3600000);
    return bj.getUTCDate();
  }

  function getSolarTerm(y, m, day) {
    var idx1 = (m - 1) * 2;
    var idx2 = idx1 + 1;
    if (solarTermDay(y, idx1) === day) { return SOLAR_TERMS[idx1]; }
    if (solarTermDay(y, idx2) === day) { return SOLAR_TERMS[idx2]; }
    return '';
  }

  function solarToLunar(y, m, day) {
    if (y < 1900 || y > 2100) {
      return { year: y, month: m, day: day, isLeap: false, monthStr: '', dayStr: '', ganZhi: '', zodiac: '', festival: '', term: '' };
    }
    var baseDate = Date.UTC(1900, 0, 31);
    var targetDate = Date.UTC(y, m - 1, day);
    var offset = Math.round((targetDate - baseDate) / 86400000);

    var i, temp = 0;
    for (i = 1900; i < 2101 && offset > 0; i++) {
      temp = lYearDays(i);
      offset -= temp;
    }
    if (offset < 0) {
      offset += temp;
      i--;
    }
    var lunarYear = i;
    var leap = leapMonth(lunarYear);
    var isLeap = false;

    for (i = 1; i < 13 && offset > 0; i++) {
      if (leap > 0 && i === (leap + 1) && !isLeap) {
        --i;
        isLeap = true;
        temp = leapDays(lunarYear);
      } else {
        temp = monthDays(lunarYear, i);
      }
      if (isLeap && i === (leap + 1)) { isLeap = false; }
      offset -= temp;
    }
    if (offset === 0 && leap > 0 && i === leap + 1) {
      if (isLeap) {
        isLeap = false;
      } else {
        isLeap = true;
        --i;
      }
    }
    if (offset < 0) {
      offset += temp;
      --i;
    }

    var lunarMonth = i;
    var lunarDay = offset + 1;
    var ganZhi = GAN[(lunarYear - 4) % 10] + ZHI[(lunarYear - 4) % 12];
    var zodiac = ZODIAC[(lunarYear - 4) % 12];
    var monthStr = (isLeap ? '闰' : '') + LUNAR_MONTHS[lunarMonth - 1] + '月';
    var dayStr = lunarDayName(lunarDay);
    var term = getSolarTerm(y, m, day);

    var fest = '';
    if (!isLeap) {
      if (lunarMonth === 12 && lunarDay === monthDays(lunarYear, 12)) {
        fest = '除夕';
      } else if (LUNAR_FESTIVALS[lunarMonth + '-' + lunarDay]) {
        fest = LUNAR_FESTIVALS[lunarMonth + '-' + lunarDay];
      }
    }
    if (!fest && SOLAR_FESTIVALS[m + '-' + day]) {
      fest = SOLAR_FESTIVALS[m + '-' + day];
    }

    return {
      year: lunarYear,
      month: lunarMonth,
      day: lunarDay,
      isLeap: isLeap,
      monthStr: monthStr,
      dayStr: dayStr,
      fullStr: monthStr + dayStr,
      ganZhi: ganZhi,
      zodiac: zodiac,
      term: term,
      festival: fest
    };
  }

  // Pure ES5 US Pacific Time (America/Los_Angeles) DST rule (2007+):
  // Starts 2nd Sunday of March at 02:00 PST (10:00 UTC)
  // Ends 1st Sunday of November at 02:00 PDT (09:00 UTC)
  function nthSundayUTC(year, monthZero, nth, utcHour) {
    var firstDow = new Date(Date.UTC(year, monthZero, 1)).getUTCDay();
    var firstSunday = 1 + ((7 - firstDow) % 7);
    var day = firstSunday + (nth - 1) * 7;
    return Date.UTC(year, monthZero, day, utcHour, 0, 0);
  }

  function californiaOffsetMinutes(dateObj) {
    var utcMs = dateObj.getTime();
    var y = dateObj.getUTCFullYear();
    var dstStart = nthSundayUTC(y, 2, 2, 10); // March, 2nd Sunday, 10:00 UTC
    var dstEnd = nthSundayUTC(y, 10, 1, 9);   // November, 1st Sunday, 09:00 UTC
    return (utcMs >= dstStart && utcMs < dstEnd) ? -420 : -480; // PDT (-7h) vs PST (-8h)
  }

  function partsForOffset(dateObj, offsetMinutes) {
    var shifted = new Date(dateObj.getTime() + offsetMinutes * 60000);
    return {
      year: shifted.getUTCFullYear(),
      month: shifted.getUTCMonth() + 1,
      day: shifted.getUTCDate(),
      weekday: shifted.getUTCDay(),
      hour: shifted.getUTCHours(),
      minute: shifted.getUTCMinutes(),
      second: shifted.getUTCSeconds(),
      timeStr: pad2(shifted.getUTCHours()) + ':' + pad2(shifted.getUTCMinutes()),
      dateZh: (shifted.getUTCMonth() + 1) + '月' + shifted.getUTCDate() + '日 ' + WEEKDAYS_ZH[shifted.getUTCDay()],
      dateEn: WEEKDAYS_EN[shifted.getUTCDay()] + ', ' + shifted.getUTCFullYear() + '-' + pad2(shifted.getUTCMonth() + 1) + '-' + pad2(shifted.getUTCDate())
    };
  }

  function getBeijingNow(now) {
    var base = now || new Date();
    var p = partsForOffset(base, 480);
    p.tzLabel = 'UTC+8';
    return p;
  }

  function getCaliforniaNow(now) {
    var base = now || new Date();
    var off = californiaOffsetMinutes(base);
    var p = partsForOffset(base, off);
    p.isDST = off === -420;
    p.tzLabel = p.isDST ? 'PDT' : 'PST';
    return p;
  }

  // DOM Rendering & Perpetual Calendar Modal
  var modalYear = 0;
  var modalMonth = 0;

  function el(id) { return d.getElementById(id); }

  function renderClocksAndToday() {
    var now = new Date();
    var bj = getBeijingNow(now);
    var ca = getCaliforniaNow(now);
    var lunar = solarToLunar(bj.year, bj.month, bj.day);

    if (el('clock-beijing-time')) { el('clock-beijing-time').textContent = bj.timeStr; }
    if (el('clock-beijing-date')) { el('clock-beijing-date').textContent = bj.dateZh; }

    if (el('clock-ca-time')) { el('clock-ca-time').textContent = ca.timeStr; }
    if (el('clock-ca-date')) { el('clock-ca-date').textContent = ca.dateZh + ' · ' + ca.tzLabel; }

    if (el('overlay-clock')) { el('overlay-clock').textContent = bj.timeStr; }

    if (el('cal-ym')) { el('cal-ym').textContent = bj.year + '年' + bj.month + '月'; }
    if (el('cal-day')) { el('cal-day').textContent = String(bj.day); }
    if (el('cal-weekday')) { el('cal-weekday').textContent = WEEKDAYS_ZH[bj.weekday]; }
    if (el('cal-lunar')) { el('cal-lunar').textContent = '农历 ' + lunar.fullStr; }
    if (el('cal-zodiac')) { el('cal-zodiac').textContent = lunar.ganZhi + '年 · ' + lunar.zodiac + '年'; }

    var badge = el('cal-special');
    if (badge) {
      var special = lunar.festival || lunar.term;
      if (special) {
        badge.textContent = special;
        badge.hidden = false;
      } else {
        badge.hidden = true;
      }
    }
  }

  function renderMonthlyModal(year, month) {
    modalYear = year;
    modalMonth = month;
    var grid = el('perpetual-grid');
    var heading = el('perpetual-heading');
    if (!grid || !heading) { return; }

    var bjToday = getBeijingNow();
    var sampleLunar = solarToLunar(year, month, 15);
    heading.textContent = year + '年' + month + '月 · ' + sampleLunar.ganZhi + '年（' + sampleLunar.zodiac + '年）';

    grid.textContent = '';
    var firstDay = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
    var totalDays = new Date(Date.UTC(year, month, 0)).getUTCDate();
    var i, cell, numEl, subEl, lu, isToday, label;

    for (i = 0; i < firstDay; i++) {
      cell = d.createElement('div');
      cell.className = 'pcal-cell is-empty';
      grid.appendChild(cell);
    }

    for (i = 1; i <= totalDays; i++) {
      lu = solarToLunar(year, month, i);
      isToday = (year === bjToday.year && month === bjToday.month && i === bjToday.day);
      cell = d.createElement('div');
      cell.className = 'pcal-cell' + (isToday ? ' is-today' : '') + ((lu.festival || lu.term) ? ' is-special' : '');

      numEl = d.createElement('strong');
      numEl.className = 'pcal-num';
      numEl.textContent = String(i);

      subEl = d.createElement('span');
      subEl.className = 'pcal-lunar';
      label = lu.festival || lu.term || (lu.day === 1 ? lu.monthStr : lu.dayStr);
      subEl.textContent = label;

      cell.appendChild(numEl);
      cell.appendChild(subEl);
      grid.appendChild(cell);
    }
  }

  function openCalendarModal() {
    var modal = el('calendar-modal');
    if (!modal) { return; }
    var bj = getBeijingNow();
    renderMonthlyModal(bj.year, bj.month);
    modal.hidden = false;
    if (el('cal-modal-close')) {
      w.setTimeout(function () {
        try { el('cal-modal-close').focus(); } catch (ignore) {}
      }, 0);
    }
  }

  function closeCalendarModal() {
    var modal = el('calendar-modal');
    if (!modal || modal.hidden) { return; }
    modal.hidden = true;
    if (el('widget-calendar')) {
      try { el('widget-calendar').focus(); } catch (ignore) {}
    }
  }

  function wireCalendarUI() {
    if (el('widget-calendar')) {
      el('widget-calendar').onclick = openCalendarModal;
    }
    if (el('cal-modal-close')) {
      el('cal-modal-close').onclick = closeCalendarModal;
    }
    if (el('cal-modal-prev')) {
      el('cal-modal-prev').onclick = function () {
        var m = modalMonth - 1, y = modalYear;
        if (m < 1) { m = 12; y--; }
        if (y >= 1900) { renderMonthlyModal(y, m); }
      };
    }
    if (el('cal-modal-next')) {
      el('cal-modal-next').onclick = function () {
        var m = modalMonth + 1, y = modalYear;
        if (m > 12) { m = 1; y++; }
        if (y <= 2100) { renderMonthlyModal(y, m); }
      };
    }
    if (el('cal-modal-today')) {
      el('cal-modal-today').onclick = function () {
        var bj = getBeijingNow();
        renderMonthlyModal(bj.year, bj.month);
      };
    }
    if (el('calendar-modal')) {
      el('calendar-modal').addEventListener('click', function (e) {
        if (e.target === el('calendar-modal')) { closeCalendarModal(); }
      });
    }
  }

  w.TVCalendar = {
    getBeijingNow: getBeijingNow,
    getCaliforniaNow: getCaliforniaNow,
    solarToLunar: solarToLunar,
    refresh: renderClocksAndToday,
    openModal: openCalendarModal,
    closeModal: closeCalendarModal,
    isModalOpen: function () { return !!(el('calendar-modal') && !el('calendar-modal').hidden); }
  };

  if (d.getElementById('clock-beijing-time')) {
    wireCalendarUI();
    renderClocksAndToday();
    w.setInterval(renderClocksAndToday, 15000);
  }
}(window, document));
