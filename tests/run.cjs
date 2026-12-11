const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),acorn=require('acorn'),{JSDOM}=require('jsdom');
const base=path.resolve(__dirname,'..'),TV=require('../core.js');let count=0;function test(name,fn){fn();count++;console.log('PASS '+name);}
test('ES5 syntax',()=>{for(const f of ['core.js','catalog.js','resolver.js','app.js'])acorn.parse(fs.readFileSync(path.join(base,f),'utf8'),{ecmaVersion:5});});
test('M3U BOM / groups / duplicate fallback',()=>{const x=TV.m3u('\uFEFF#EXTM3U\r\n#EXTINF:-1 group-title="新闻,直播",中文台\r\nhttps://a.test/live.m3u8\r\n#EXTINF:-1 group-title="新闻,直播",中文台\r\nhttps://b.test/live.m3u8','live');assert.equal(x.length,1);assert.equal(x[0].name,'中文台');assert.equal(x[0].group,'新闻,直播');assert.equal(x[0].urls.length,2);});
test('reject HLS media playlist and unsafe schemes',()=>{assert.throws(()=>TV.m3u('#EXTM3U\n#EXT-X-TARGETDURATION:6\na.ts','live'));assert.throws(()=>TV.m3u('#EXTM3U\njavascript:alert(1)','live'));assert.equal(TV.url('file:///tmp/a'),'');assert.equal(TV.url('https://a.test/v?x=1&b=2'),'https://a.test/v?x=1&b=2');});
test('VLC URL preserves nested query',()=>{let u='https://a.test/v?a=1&token=a+b%20';assert.equal(decodeURIComponent(TV.vlc(u).split('?url=')[1]),u);});
test('VOD and live with same name remain separate',()=>{assert.equal(TV.merge([],[{name:'A',urls:['https://a.test/v'],kind:'live'},{name:'A',urls:['https://a.test/v'],kind:'vod'}]).length,2);});
const dom=new JSDOM(fs.readFileSync(path.join(base,'index.html'),'utf8'),{url:'https://home.test/',runScripts:'outside-only'}),w=dom.window,d=w.document;
w.HTMLMediaElement.prototype.load=function(){};w.HTMLMediaElement.prototype.pause=function(){this.dispatchEvent(new w.Event('pause'));};w.HTMLMediaElement.prototype.play=function(){return Promise.resolve();};w.HTMLElement.prototype.scrollIntoView=function(){};w.confirm=()=>true;
w.eval(fs.readFileSync(path.join(base,'core.js'),'utf8'));w.eval(fs.readFileSync(path.join(base,'app.js'),'utf8'));function click(id){d.getElementById(id).click();}function submit(name,kind,urls){d.getElementById('name').value=name;d.getElementById('kind').value=kind;d.getElementById('urls').value=urls;d.getElementById('manual').dispatchEvent(new w.Event('submit',{cancelable:true}));}function stored(){return JSON.parse(w.localStorage.getItem('home-tv-v1'));}
test('empty state and manual addition',()=>{assert.match(d.getElementById('cards').textContent,/片库还是空/);submit('<img src=x onerror=alert(1)>','live','https://a.test/a\nhttps://b.test/b');assert.equal(d.querySelectorAll('.card').length,1);assert.equal(d.querySelectorAll('.card img').length,0);assert.equal(stored().items[0].urls.length,2);});
test('favorites and persistence',()=>{d.querySelectorAll('.card button')[1].click();assert.equal(stored().favorites.length,1);});
test('playback / failure fallback / exhaustion',()=>{d.querySelector('.card button').click();let v=d.getElementById('video');assert.equal(v.src,'https://a.test/a');v.dispatchEvent(new w.Event('error'));assert.equal(v.src,'https://b.test/b');v.dispatchEvent(new w.Event('error'));assert.match(d.getElementById('status').textContent,/没有更多/);click('stop');});
test('VOD resume survives changing current media',()=>{submit('电影','vod','https://a.test/movie.mp4');d.querySelector('[data-tab=vod]').click();d.querySelector('.card button').click();let v=d.getElementById('video');Object.defineProperty(v,'duration',{configurable:true,value:1000});v.dispatchEvent(new w.Event('loadedmetadata'));v.currentTime=123;v.dispatchEvent(new w.Event('playing'));click('stop');d.querySelector('.card button').click();v.currentTime=0;v.dispatchEvent(new w.Event('loadedmetadata'));assert.equal(v.currentTime,123);click('stop');});
test('file import / export / remote handlers installed',()=>{for(const id of ['file','export','fetch','paste'])assert.equal(typeof d.getElementById(id)[id==='file'?'onchange':'onclick'],'function');});
test('M3U import and search',()=>{d.getElementById('playlist').value='#EXTM3U\n#EXTINF:-1,第二台\nhttps://c.test/live';click('paste');assert.equal(stored().items.length,3);d.querySelector('[data-tab=live]').click();d.getElementById('search').value='第二';d.getElementById('search').dispatchEvent(new w.Event('input'));assert.equal(d.querySelectorAll('.card').length,1);});
test('reload restores favorites and catalog',()=>{assert.equal(stored().favorites.length,1);assert.equal(stored().items.length,3);});
w.close();
function catalogPage(saved,configure){
 const page=new JSDOM(fs.readFileSync(path.join(base,'index.html'),'utf8'),{url:'https://home.test/',runScripts:'outside-only'}),win=page.window;
 win.HTMLMediaElement.prototype.load=function(){};win.HTMLMediaElement.prototype.pause=function(){};win.HTMLMediaElement.prototype.play=function(){return Promise.resolve();};win.confirm=()=>true;
 if(configure)configure(win);
 if(saved)win.localStorage.setItem('home-tv-v1',JSON.stringify(saved));
 for(const file of ['core.js','catalog.js','resolver.js','app.js'])win.eval(fs.readFileSync(path.join(base,file),'utf8'));
 return page;
}
test('updated library receives all 194 channels with import status',()=>{
 const p=catalogPage();assert.equal(p.window.document.querySelectorAll('.card').length,60);
 const saved=JSON.parse(p.window.localStorage.getItem('home-tv-v1'));assert.equal(saved.items.length,194);assert.equal(saved.catalogVersion,p.window.HOME_TV_CATALOG.version);
 for(const item of saved.items){assert.ok(item.urls.length<=4);assert.ok(item.urls.every(u=>/^https?:/.test(u)));}
 p.window.close();
});
test('catalog upgrade preserves existing favorites, history and personal media',()=>{
 const prior={items:[{name:'CGTN 英语',kind:'live',group:'旧分组',urls:['https://english-livebkali.cgtn.com/live/encgtn_1.m3u8']},{name:'我的影片',kind:'vod',urls:['https://my.test/a.mp4']}],favorites:['live:CGTN 英语'],history:[{key:'live:CGTN 英语',time:0,date:100}]};
 const p=catalogPage(prior),saved=JSON.parse(p.window.localStorage.getItem('home-tv-v1'));
 assert.equal(saved.items.length,195);assert.deepEqual(saved.favorites,prior.favorites);assert.deepEqual(saved.history,prior.history);assert.equal(saved.items.find(x=>x.name==='CGTN 英语').urls.length,2);
 p.window.document.getElementById('loadTest').click();assert.equal(JSON.parse(p.window.localStorage.getItem('home-tv-v1')).items.length,195);p.window.close();
});
test('removed built-in channel stays removed after reload until explicitly restored',()=>{
 let p=catalogPage(),saved=JSON.parse(p.window.localStorage.getItem('home-tv-v1'));p.window.close();saved.items=saved.items.filter(x=>x.name!=='CGTN 纪录');
 p=catalogPage(saved);assert.ok(!JSON.parse(p.window.localStorage.getItem('home-tv-v1')).items.some(x=>x.name==='CGTN 纪录'));p.window.document.getElementById('loadTest').click();assert.ok(JSON.parse(p.window.localStorage.getItem('home-tv-v1')).items.some(x=>x.name==='CGTN 纪录'));p.window.close();
});
test('all 31 TXT URLs survive import unchanged and Jilin routes merge',()=>{
 const p=catalogPage(),saved=JSON.parse(p.window.localStorage.getItem('home-tv-v1')),report=JSON.parse(fs.readFileSync(path.join(base,'channels/import-report.json'),'utf8'));
 assert.equal(report.inputEntries.length,31);
 for(const entry of report.inputEntries){const matches=saved.items.filter(x=>x.name===entry.name);assert.equal(matches.length,1);assert.ok(matches[0].urls.includes(entry.url));}
 assert.equal(saved.items.find(x=>x.name==='吉林卫视').urls.length,4);
 assert.equal(saved.items.reduce((n,x)=>n+x.urls.length,0),563);
 assert.match(p.window.document.getElementById('cards').textContent,/待试播|尚未检测/);
 p.window.close();
});
test('notes remain plain text and survive localStorage reload',()=>{
 let saved={items:[{name:'个人频道',kind:'live',group:'个人',urls:['https://my.test/live'],note:'<img src=x onerror=alert(1)>'}],favorites:[],history:[]};
 let p=catalogPage(saved);assert.equal(p.window.document.querySelectorAll('.card img').length,0);saved=JSON.parse(p.window.localStorage.getItem('home-tv-v1'));p.window.close();p=catalogPage(saved);
 assert.match(p.window.document.getElementById('cards').textContent,/<img src=x onerror=alert\(1\)>/);p.window.close();
});
function fakeNetwork(win){
 const requests=[];win.XMLHttpRequest=function(){this.open=function(method,url){this.url=url;};this.send=function(){requests.push(this);};this.abort=function(){this.aborted=true;};this.respond=function(text,status=200){this.responseText=text;this.status=status;this.onload();};};return requests;
}
function selectBeijing(page){const doc=page.window.document;doc.getElementById('search').value='北京卫视';doc.getElementById('search').dispatchEvent(new page.window.Event('input'));doc.querySelector('.card button').click();}
test('text API is resolved before Safari receives media URL',()=>{
 let requests;const p=catalogPage(null,win=>{requests=fakeNetwork(win);});selectBeijing(p);
 const video=p.window.document.getElementById('video');assert.equal(requests.length,1);assert.equal(video.getAttribute('src'),null);
 requests[0].respond('  https://live-pc.xuexi.cn/merged/test.m3u8?auth_key=abc&yid=123  ');
 assert.equal(video.src,'https://live-pc.xuexi.cn/merged/test.m3u8?auth_key=abc&yid=123');
 const saved=JSON.parse(p.window.localStorage.getItem('home-tv-v1'));assert.equal(saved.items.find(x=>x.name==='北京卫视').urls[0],'https://live.yormb.cn/?id=bjws&format=m3u8');p.window.close();
});
test('stopping cancels pending resolution and ignores late responses',()=>{
 let requests;const p=catalogPage(null,win=>{requests=fakeNetwork(win);});selectBeijing(p);p.window.document.getElementById('stop').click();assert.equal(requests[0].aborted,true);requests[0].respond('https://media.test/late.m3u8');assert.equal(p.window.document.getElementById('video').getAttribute('src'),null);p.window.close();
});
test('API errors and HTML do not become video URLs; retry fetches again',()=>{
 let requests;const p=catalogPage(null,win=>{requests=fakeNetwork(win);});p.window.TVPlayer.items().find(x=>x.name==='北京卫视').urls.splice(1);selectBeijing(p);requests[0].respond('<html>error page</html>');assert.match(p.window.document.getElementById('status').textContent,/未返回有效/);assert.equal(p.window.document.getElementById('video').getAttribute('src'),null);p.window.document.getElementById('retry').click();assert.equal(requests.length,2);requests[1].ontimeout();assert.match(p.window.document.getElementById('status').textContent,/超时/);p.window.close();
});
console.log(count+' checks passed');
