const fs=require('fs'),path=require('path'),http=require('http'),assert=require('assert/strict'),{JSDOM}=require('jsdom');
(async()=>{let fail=false,searches=0,detail=0;const server=http.createServer((req,res)=>{
res.setHeader('Content-Type','application/json');if(req.url==='/api/status')return res.end(JSON.stringify({verified:true,passwordRequired:false}));
if(req.url==='/api/search'){let b='';req.on('data',x=>b+=x);req.on('end',()=>{searches++;assert.equal(JSON.parse(b).sources.length,1);if(fail)res.statusCode=503;res.end(JSON.stringify({list:[{vodId:'test',name:'测试片',typeName:'电视剧'}]}));});return;}
if(req.url.startsWith('/api/detail?')){detail++;return res.end(JSON.stringify({videoInfo:{desc:'测试资料'},episodes:['https://media.invalid/1.mp4','https://media.invalid/2.mp4']}));}res.statusCode=404;res.end('{}');});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port,root=path.join(__dirname,'..'),dom=new JSDOM(fs.readFileSync(path.join(root,'index.html'),'utf8'),{url:base,runScripts:'outside-only'}),w=dom.window,d=w.document;
try{w.HTMLMediaElement.prototype.play=()=>Promise.resolve();w.HTMLMediaElement.prototype.pause=w.HTMLMediaElement.prototype.load=()=>{};
for(const s of d.querySelectorAll('script[src]'))w.eval(fs.readFileSync(path.join(root,s.getAttribute('src').split('?')[0]),'utf8'));
const el=id=>d.getElementById(id);async function until(f){for(let i=0;i<100;i++){if(f())return;await new Promise(r=>setTimeout(r,20));}throw Error('Timed out');}
el('movie-enabled').checked=true;el('movie-base').value=base;el('movie-source').value='https://media.invalid/cms';el('movie-test').click();await until(()=>el('movie-connection').textContent.includes('成功'));
w.TVControl.run({action:'searchMovie',text:'测试'});await until(()=>el('movie-results').firstChild);el('movie-results').firstChild.click();await until(()=>!el('movie-detail').hidden);el('episode').selectedIndex=1;el('play-episode').click();assert.match(el('now').textContent,/第 2 集/);assert.equal(detail,1);
fail=true;w.TVControl.run({action:'searchMovie',text:'测试'});await until(()=>el('movie-status').textContent.includes('503'));assert.equal(searches,2);w.TVControl.run({action:'playChannelByNumber',number:13});assert.equal(w.TVPlayer.current().channelNumber,13);
el('learn').click();d.body.dispatchEvent(new w.KeyboardEvent('keydown',{code:'KeyZ',key:'z',bubbles:true}));assert.match(w.localStorage.getItem('tv-keys'),/KeyZ/);console.log('PASS actual loopback HTTP with fixture status/search/detail, select second episode, HTTP 503 then live tuning, HID learning');
}finally{w.close();server.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
