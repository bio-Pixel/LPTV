const fs=require('fs'),assert=require('node:assert/strict'),{JSDOM}=require('jsdom');
const dom=new JSDOM(fs.readFileSync('index.html','utf8'),{url:'http://home.test',runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window,d=w.document,v=d.querySelector('video');
let now=0,id=0,paused=true,frames=1,t=0,queue=new Map(),loads=0;
w.Date.now=()=>now;w.setTimeout=(fn,ms)=>{queue.set(++id,{fn,at:now+ms});return id};w.clearTimeout=k=>queue.delete(k);
function tick(ms){let end=now+ms;while(true){let next=[...queue].sort((a,b)=>a[1].at-b[1].at)[0];if(!next||next[1].at>end)break;queue.delete(next[0]);now=next[1].at;next[1].fn();}now=end;}
Object.defineProperties(v,{paused:{get:()=>paused},currentTime:{get:()=>t},webkitDecodedFrameCount:{get:()=>frames},videoWidth:{value:720}});
v.pause=()=>{paused=true;v.dispatchEvent(new w.Event('pause'));};v.load=()=>{loads++};v.play=()=>{paused=false;return Promise.resolve()};
for(let f of ['core.js','app.js'])w.eval(fs.readFileSync(f,'utf8'));
const item={kind:'live',name:'测试台',urls:['https://home.test/1','https://home.test/2']};
function playing(){v.dispatchEvent(new w.Event('playing'));}
w.TVPlayer.play(item);playing();for(let i=0;i<12;i++){t+=3;frames+=50;tick(3000);}assert.equal(w.TVPlayer.line(),0);
for(let i=0;i<6;i++){t+=3;v.dispatchEvent(new w.Event('waiting'));tick(3000);}assert.equal(w.TVPlayer.line(),1);
playing();let n=loads;tick(18000);assert.equal(loads,n+1);playing();tick(18000);assert.equal(loads,n+1);assert.match(d.querySelector('#status').textContent,/VLC/);
w.TVPlayer.play(item);playing();v.pause();tick(60000);assert.equal(w.TVPlayer.line(),0);
v.play();playing();d.querySelector('#stop').click();tick(60000);assert.equal(w.TVPlayer.current(),null);
dom.window.close();console.log('PASS moving stream, frozen video with advancing clock, repeated waiting, bounded reconnect, pause and stop');
