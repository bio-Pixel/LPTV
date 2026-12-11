/* Resolve user-supplied text-URL APIs before native video playback. ES5. */
(function(root){'use strict';
function needs(url){return /^https:\/\/live\.yormb\.cn\/(?:\?[^#]*)?$/i.test(url)&&/[?&]format=m3u8(?:&|$)/i.test(url);}
function parse(text){var u=String(text).replace(/^\uFEFF/,'').replace(/^\s+|\s+$/g,'');if(!/^https?:\/\/[^\s<>"']+$/i.test(u)){throw Error('接口未返回有效的视频网址');}return u;}
function resolve(url,done){if(!needs(url)){done(null,url);return {abort:function(){}};}var xhr=new XMLHttpRequest(),finished=false;
function finish(error,value){if(finished){return;}finished=true;done(error,value);}
xhr.open('GET',url,true);xhr.timeout=12000;
xhr.onload=function(){if(xhr.status<200||xhr.status>=300){finish('接口请求失败：HTTP '+xhr.status);return;}if(xhr.responseText.length>8192){finish('接口响应过大');return;}try{var u=parse(xhr.responseText);if(needs(u)){finish('接口未返回实际视频地址');return;}finish(null,u);}catch(e){finish(e.message);}};
xhr.onerror=function(){finish('读取播放地址失败，可能是网络或跨域限制；可重试或用 VLC。');};xhr.ontimeout=function(){finish('获取播放地址超时，请重试或用 VLC。');};
xhr.onprogress=function(e){if(e.loaded>8192){xhr.abort();finish('接口响应过大');}};
try{xhr.send();}catch(e){finish('无法读取播放地址，请重试或用 VLC。');}
return {abort:function(){finished=true;xhr.abort();}};
}
root.TVResolver={needs:needs,parse:parse,resolve:resolve};
}(this));
