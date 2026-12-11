(function (w) {
    'use strict';
    var key = 'home-tv-deletion-queue', sending = false;
    function read() {
        return JSON.parse(w.localStorage.getItem(key) || '[]');
    }
    function flush() {
        if (sending) { return; }
        var records = read(), first = records[0];
        if (!first) { return; }
        var xhr = new XMLHttpRequest();
        xhr.open('POST', w.location.protocol + '//' + w.location.hostname + ':8087/delete');
        xhr.timeout = 5000;
        xhr.setRequestHeader('Content-Type', 'application/json');
        xhr.setRequestHeader('X-Home-TV', '1');
        xhr.onloadend = function () {
            sending = false;
            if (xhr.status === 204) {
                w.localStorage.setItem(key, JSON.stringify(read().filter(function (r) { return r.id !== first.id; })));
                flush();
            }
        };
        sending = true;
        xhr.send(JSON.stringify(first));
    }
    w.recordDeletion = function (item) {
        var records = read();
        records.push({id: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2),
            name: item.name, kind: item.kind, time: new Date().toISOString()});
        w.localStorage.setItem(key, JSON.stringify(records));
        flush();
    };
    w.addEventListener('online', flush);
    w.addEventListener('load', flush);
    w.setInterval(flush, 30000);
}(window));
