const assert=require('assert/strict'),fs=require('fs'),{JSDOM}=require('jsdom');
const dom=new JSDOM(fs.readFileSync('index.html','utf8'),{runScripts:'outside-only'}),w=dom.window,el=id=>w.document.getElementById(id);
let calls=0,rtc,empty=false,watch;const timer=w.setTimeout.bind(w);w.setTimeout=(fn,ms)=>ms===25000?(watch=fn,12345):timer(fn,ms);
w.RTCPeerConnection=class{
 constructor(){rtc=this;} createDataChannel(){return {close(){}};} close(){}
 async createOffer(){return {type:'offer',sdp:empty?'v=0':'v=0\r\na=candidate:fixture'};}
 async setLocalDescription(s){this.localDescription=s;this.signalingState='have-local-offer';this.onicecandidate({candidate:null});}
 async setRemoteDescription(){calls++;this.signalingState='stable';}
};
(async()=>{try{
w.eval(fs.readFileSync('pair.js','utf8'));el('pair').click();await new Promise(r=>setImmediate(r));
const offer=JSON.parse(el('signal-out').value);
el('signal-in').value=JSON.stringify({type:'answer',sdp:'test',round:'old'});el('accept').click();assert.equal(calls,0);
el('signal-in').value=JSON.stringify({...offer,type:'answer'});el('accept').click();el('accept').click();assert.equal(calls,1);assert(el('pair').disabled);
watch();assert.match(el('pair-status').textContent,/超时/);el('pair').click();await new Promise(r=>setImmediate(r));assert.notEqual(JSON.parse(el('signal-out').value).round,offer.round);rtc.iceConnectionState='failed';rtc.oniceconnectionstatechange();assert.match(el('pair-status').textContent,/未连通/);empty=true;el('pair').click();await new Promise(r=>setImmediate(r));assert.match(el('pair-status').textContent,/没有提供/);assert(!el('signal-out').value);console.log('PASS stale answer, duplicate accept, timeout recovery, ICE failure, missing candidates');
}finally{w.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
