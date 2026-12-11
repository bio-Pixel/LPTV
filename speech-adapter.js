/* Home TV 4.2 | Modular 3-Provider Speech Adapter (Browser SpeechRecognition + MediaRecorder/Aliyun ISI + Keyboard Dictation) */
(function (w) {
  'use strict';

  var MAX_DURATION_SEC = 15;

  function detectMimeTypes() {
    var list = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
    var supported = [];
    if (typeof w.MediaRecorder === 'undefined' || !w.MediaRecorder.isTypeSupported) {
      return supported;
    }
    for (var i = 0; i < list.length; i++) {
      try {
        if (w.MediaRecorder.isTypeSupported(list[i])) { supported.push(list[i]); }
      } catch (e) {}
    }
    return supported;
  }

  function diagnose(cloudSttConfigured) {
    var proto = (w.location && w.location.protocol) || '';
    var isSecure = typeof w.isSecureContext === 'boolean' ? w.isSecureContext : (proto === 'https:' || (w.location && /^(localhost|127\.0\.0\.1)$/i.test(w.location.hostname)));
    var hasMediaDevices = !!(navigator && navigator.mediaDevices);
    var hasGetUserMedia = !!(hasMediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function');
    var hasMediaRecorder = typeof w.MediaRecorder !== 'undefined';
    var mimeTypes = detectMimeTypes();
    var hasSpeechRec = typeof w.SpeechRecognition !== 'undefined';
    var hasWebkitSpeechRec = typeof w.webkitSpeechRecognition !== 'undefined';
    var inIframe = false;
    try { inIframe = w.self !== w.top; } catch (e) { inIframe = true; }

    var reason = '';
    var activeProvider = 'keyboard';
    if (!isSecure) {
      reason = '当前页面为 HTTP（非安全上下文 window.isSecureContext=false），手机浏览器禁止网页直连麦克风；请通过 HTTPS 域名访问，或暂用下方键盘语音听写。';
      activeProvider = 'keyboard';
    } else if (cloudSttConfigured && hasGetUserMedia && hasMediaRecorder) {
      reason = '安全上下文就绪 · 已启用「按住录音 + 阿里云短语音识别」（Provider B）';
      activeProvider = 'aliyun-isi';
    } else if (hasSpeechRec || hasWebkitSpeechRec) {
      reason = '安全上下文就绪 · 使用浏览器原生中文语音识别（Provider A）；若无 VPN 无法连网可启用阿里云语音或用键盘听写。';
      activeProvider = 'browser-speech';
    } else if (hasGetUserMedia && hasMediaRecorder) {
      reason = '浏览器支持麦克风录音（' + (mimeTypes[0] || 'audio') + '），但无原生语音转文字 API；配置服务端阿里云语音后即可云端转写。';
      activeProvider = 'media-recorder-only';
    } else {
      reason = '当前浏览器未暴露录音或语音识别接口，请使用下方键盘语音听写或文字搜索。';
      activeProvider = 'keyboard';
    }

    return {
      protocol: proto,
      isSecureContext: isSecure,
      hasMediaDevices: hasMediaDevices,
      hasGetUserMedia: hasGetUserMedia,
      hasMediaRecorder: hasMediaRecorder,
      supportedMimeTypes: mimeTypes,
      hasSpeechRecognition: hasSpeechRec,
      hasWebkitSpeechRecognition: hasWebkitSpeechRec,
      inIframe: inIframe,
      cloudSttConfigured: !!cloudSttConfigured,
      activeProvider: activeProvider,
      reason: reason
    };
  }

  // Lightweight browser PCM 16kHz mono WAV encoder for universal Aliyun ISI compatibility (Safari MP4 & Chrome WebM)
  function encodeWav16k(audioBuffer) {
    var targetRate = 16000;
    var input = audioBuffer.getChannelData(0);
    var ratio = audioBuffer.sampleRate / targetRate;
    var newLen = Math.max(1, Math.floor(input.length / ratio));
    var pcm = new Int16Array(newLen);
    for (var i = 0; i < newLen; i++) {
      var s = Math.max(-1, Math.min(1, input[Math.floor(i * ratio)] || 0));
      pcm[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
    }
    var buf = new ArrayBuffer(44 + pcm.length * 2);
    var view = new DataView(buf);
    function writeStr(off, str) {
      for (var k = 0; k < str.length; k++) { view.setUint8(off + k, str.charCodeAt(k)); }
    }
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + pcm.length * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, targetRate, true);
    view.setUint32(28, targetRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, pcm.length * 2, true);
    var offset = 44;
    for (var j = 0; j < pcm.length; j++, offset += 2) {
      view.setInt16(offset, pcm[j], true);
    }
    return new Blob([buf], { type: 'audio/wav' });
  }

  function createController(opts) {
    var callbacks = opts || {};
    var cloudConfigured = !!callbacks.cloudConfigured;
    var getRemoteToken = callbacks.getRemoteToken || function () { return ''; };

    var active = false;
    var cancelled = false;
    var startTime = 0;
    var durationTimer = null;
    var recognition = null;
    var latestTranscript = '';
    var mediaStream = null;
    var mediaRecorder = null;
    var audioChunks = [];
    var audioCtx = null;
    var levelTimer = null;

    function releaseMedia() {
      if (durationTimer) { w.clearInterval(durationTimer); durationTimer = null; }
      if (levelTimer) { w.clearInterval(levelTimer); levelTimer = null; }
      if (mediaStream) {
        try {
          mediaStream.getTracks().forEach(function (t) { t.stop(); });
        } catch (e) {}
        mediaStream = null;
      }
      if (audioCtx) {
        try { audioCtx.close(); } catch (e) {}
        audioCtx = null;
      }
      mediaRecorder = null;
    }

    function startDurationCounter() {
      startTime = Date.now();
      if (callbacks.onTick) { callbacks.onTick(0, MAX_DURATION_SEC); }
      durationTimer = w.setInterval(function () {
        var sec = Math.floor((Date.now() - startTime) / 1000);
        if (callbacks.onTick) { callbacks.onTick(sec, MAX_DURATION_SEC); }
        if (sec >= MAX_DURATION_SEC) {
          stop(false);
        }
      }, 250);
    }

    function uploadToCloudStt(blob) {
      var token = getRemoteToken();
      if (!token) {
        if (callbacks.onError) { callbacks.onError('请先配对电视再使用语音识别'); }
        return;
      }
      if (callbacks.onRecognizing) { callbacks.onRecognizing('正在通过阿里云识别语音…'); }

      function sendBlob(finalBlob, fmt) {
        var xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/remote/stt?format=' + fmt + '&sample_rate=16000', true);
        xhr.timeout = 14000;
        xhr.setRequestHeader('X-Remote-Token', token);
        xhr.setRequestHeader('Content-Type', 'application/octet-stream');
        xhr.onload = function () {
          var json = null;
          try { json = JSON.parse(xhr.responseText || '{}'); } catch (e) {}
          if (xhr.status === 200 && json && json.ok && json.text) {
            if (callbacks.onFinal) { callbacks.onFinal(json.text, 'aliyun-isi', json.latencyMs); }
          } else {
            if (callbacks.onError) { callbacks.onError((json && json.error) || ('语音识别失败 (HTTP ' + xhr.status + ')')); }
          }
        };
        xhr.onerror = function () { if (callbacks.onError) { callbacks.onError('上传语音失败，请检查网络'); } };
        xhr.ontimeout = function () { if (callbacks.onError) { callbacks.onError('云端语音识别超时'); } };
        xhr.send(finalBlob);
      }

      // Convert recorded WebM/MP4 to 16kHz mono WAV when AudioContext is available
      var AC = w.AudioContext || w.webkitAudioContext;
      if (AC && blob.arrayBuffer) {
        blob.arrayBuffer().then(function (ab) {
          var ctx = new AC();
          return ctx.decodeAudioData(ab).then(function (decoded) {
            try { ctx.close(); } catch (e) {}
            sendBlob(encodeWav16k(decoded), 'wav');
          }, function () {
            try { ctx.close(); } catch (e) {}
            sendBlob(blob, 'opus');
          });
        }, function () {
          sendBlob(blob, 'opus');
        });
      } else {
        sendBlob(blob, 'opus');
      }
    }

    function startAudioCapture() {
      navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
        if (cancelled) {
          stream.getTracks().forEach(function (t) { t.stop(); });
          return;
        }
        mediaStream = stream;
        audioChunks = [];
        active = true;
        if (callbacks.onStart) { callbacks.onStart('aliyun-isi'); }
        startDurationCounter();

        // Live audio level meter for waveform animation
        try {
          var AC = w.AudioContext || w.webkitAudioContext;
          if (AC) {
            audioCtx = new AC();
            var srcNode = audioCtx.createMediaStreamSource(stream);
            var analyser = audioCtx.createAnalyser();
            analyser.fftSize = 256;
            srcNode.connect(analyser);
            var data = new Uint8Array(analyser.frequencyBinCount);
            levelTimer = w.setInterval(function () {
              if (!active) { return; }
              analyser.getByteFrequencyData(data);
              var sum = 0;
              for (var i = 0; i < data.length; i++) { sum += data[i]; }
              var avg = Math.min(1, (sum / data.length) / 90);
              if (callbacks.onLevel) { callbacks.onLevel(avg); }
            }, 90);
          }
        } catch (e) {}

        var mimes = detectMimeTypes();
        mediaRecorder = mimes.length ? new w.MediaRecorder(stream, { mimeType: mimes[0] }) : new w.MediaRecorder(stream);
        mediaRecorder.ondataavailable = function (ev) {
          if (ev.data && ev.data.size > 0) { audioChunks.push(ev.data); }
        };
        mediaRecorder.onstop = function () {
          var chunks = audioChunks.slice();
          audioChunks = [];
          var wasCancelled = cancelled;
          releaseMedia();
          active = false;
          if (callbacks.onStop) { callbacks.onStop(wasCancelled); }
          if (wasCancelled) { return; }
          var blob = new Blob(chunks, { type: (mimes[0] || 'audio/webm') });
          if (blob.size < 256) {
            if (callbacks.onError) { callbacks.onError('录音过短，请按住说话 1 秒以上'); }
            return;
          }
          uploadToCloudStt(blob);
        };
        mediaRecorder.start(200);
      }, function (err) {
        releaseMedia();
        active = false;
        var name = (err && err.name) || 'Error';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          if (callbacks.onError) { callbacks.onError('麦克风权限被拒绝：请在手机浏览器设置中允许本站点使用麦克风。'); }
        } else if (name === 'NotFoundError') {
          if (callbacks.onError) { callbacks.onError('未检测到可用麦克风设备。'); }
        } else {
          if (callbacks.onError) { callbacks.onError('无法启动麦克风（' + name + '）：' + (err && err.message ? err.message : '')); }
        }
      });
    }

    function startBrowserSpeech() {
      var SR = w.SpeechRecognition || w.webkitSpeechRecognition;
      latestTranscript = '';
      try {
        recognition = new SR();
        recognition.lang = 'zh-CN';
        recognition.interimResults = true;
        recognition.continuous = false;
        recognition.onstart = function () {
          active = true;
          if (callbacks.onStart) { callbacks.onStart('browser-speech'); }
          startDurationCounter();
          levelTimer = w.setInterval(function () {
            if (active && callbacks.onLevel) { callbacks.onLevel(0.25 + Math.random() * 0.55); }
          }, 140);
        };
        recognition.onresult = function (ev) {
          var txt = '';
          for (var i = ev.resultIndex; i < ev.results.length; i++) {
            txt += ev.results[i][0].transcript;
          }
          latestTranscript = txt;
          if (callbacks.onInterim) { callbacks.onInterim(txt); }
        };
        recognition.onerror = function (ev) {
          var code = (ev && ev.error) || 'unknown';
          var wasCancelled = cancelled;
          releaseMedia();
          active = false;
          recognition = null;
          if (callbacks.onStop) { callbacks.onStop(wasCancelled); }
          if (wasCancelled) { return; }
          if (code === 'not-allowed' || code === 'service-not-allowed') {
            if (callbacks.onError) { callbacks.onError('未获得浏览器麦克风权限（请在浏览器地址栏允许麦克风，并确认使用 HTTPS）。'); }
          } else if (code === 'network') {
            if (callbacks.onError) { callbacks.onError('浏览器语音服务网络不可达（国内无 VPN 环境常见），可启用阿里云语音或使用下方键盘听写。'); }
          } else if (code === 'no-speech') {
            if (callbacks.onError) { callbacks.onError('未检测到语音输入，请靠近麦克风重试。'); }
          } else {
            if (callbacks.onError) { callbacks.onError('语音识别中断（' + code + '），请重试或用下方输入框。'); }
          }
        };
        recognition.onend = function () {
          var txt = latestTranscript;
          var wasCancelled = cancelled;
          latestTranscript = '';
          releaseMedia();
          active = false;
          recognition = null;
          if (callbacks.onStop) { callbacks.onStop(wasCancelled); }
          if (!wasCancelled && txt && callbacks.onFinal) {
            callbacks.onFinal(txt, 'browser-speech', 0);
          }
        };
        recognition.start();
      } catch (e) {
        releaseMedia();
        active = false;
        recognition = null;
        if (callbacks.onError) { callbacks.onError('无法启动浏览器语音识别：' + e.message); }
      }
    }

    function start() {
      if (active) { return; }
      cancelled = false;
      var diag = diagnose(cloudConfigured);
      if (!diag.isSecureContext) {
        if (callbacks.onError) { callbacks.onError(diag.reason); }
        return;
      }
      if (cloudConfigured && diag.hasGetUserMedia && diag.hasMediaRecorder) {
        startAudioCapture();
        return;
      }
      if (diag.hasSpeechRecognition || diag.hasWebkitSpeechRecognition) {
        startBrowserSpeech();
        return;
      }
      if (diag.hasGetUserMedia && diag.hasMediaRecorder) {
        startAudioCapture();
        return;
      }
      if (callbacks.onError) { callbacks.onError(diag.reason); }
    }

    function stop(isCancel) {
      cancelled = !!isCancel;
      if (recognition) {
        try {
          if (cancelled && recognition.abort) { recognition.abort(); }
          else { recognition.stop(); }
        } catch (e) {}
        return;
      }
      if (mediaRecorder && mediaRecorder.state !== 'inactive') {
        try { mediaRecorder.stop(); } catch (e) { releaseMedia(); active = false; }
        return;
      }
      releaseMedia();
      if (active) {
        active = false;
        if (callbacks.onStop) { callbacks.onStop(cancelled); }
      }
    }

    return {
      setCloudConfigured: function (flag) { cloudConfigured = !!flag; },
      diagnose: function () { return diagnose(cloudConfigured); },
      isActive: function () { return active; },
      start: start,
      stop: function () { stop(false); },
      cancel: function () { stop(true); }
    };
  }

  w.TVSpeechAdapter = {
    MAX_DURATION_SEC: MAX_DURATION_SEC,
    diagnose: diagnose,
    createController: createController
  };
}(window));
