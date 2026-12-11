const assert=require('assert/strict'),fs=require('fs'),path=require('path'),{JSDOM}=require('jsdom'),acorn=require('acorn');
const dir=path.resolve(__dirname,'..'),dom=new JSDOM(fs.readFileSync(path.join(dir,'index.html'),'utf8'),{url:'http://localhost',runScripts:'outside-only'}),w=dom.window,d=w.document;
w.HTMLMediaElement.prototype.play=function(){return Promise.resolve()};w.HTMLMediaElement.prototype.pause=w.HTMLMediaElement.prototype.load=function(){};
for(const script of d.querySelectorAll('script[src]')){let js=fs.readFileSync(path.join(dir,script.getAttribute('src').split('?')[0]),'utf8');acorn.parse(js,{ecmaVersion:5});w.eval(js);}
const p=w.TVPlayer,c=w.TVControl,rows=p.items();assert.equal(new Set(rows.map(x=>x.channelNumber)).size,194);
c.run({action:'showChannelMenu'});assert(!d.querySelector('#tv-menu').hidden);assert.equal(d.querySelectorAll('#tv-list button').length,10);
c.run({action:'playChannelByNumber',number:13});assert.equal(p.current().channelNumber,13);assert(d.querySelector('#tv-menu').hidden);
d.querySelector('#tv-number').value=999;d.querySelector('#tv-renumber').click();assert.equal(p.current().channelNumber,999);
c.run({action:'playChannelByNumber',number:9999});assert.equal(p.current().channelNumber,999);
for(let i=0;i<50;i++)c.run({action:'nextChannel'});assert.equal(d.querySelectorAll('video').length,1);
console.log('PASS ES5, migration, menu pagination, tuning, renumber, unknown number, 50 switches');
if(w.tvKeys){const ev=new w.KeyboardEvent('keydown',{key:'m',bubbles:true});d.body.dispatchEvent(ev);assert(!d.querySelector('#tv-menu').hidden);console.log('PASS keyboard menu');}
if(w.MovieAdapter){assert.equal(w.MovieAdapter.parse({list:[{vod_id:1,vod_name:'测试',vod_play_url:'上集$https://example.org/1.mp4#下集$https://example.org/2.mp4'}]})[0].episodes.length,2);console.log('PASS episode adapter');}
w.close();
