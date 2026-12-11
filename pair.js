(function(w,d){
'use strict';
var phone=!!d.getElementById('phone'),pc,channel,clock,linkTimer,round,accepting=false;
function el(id){return d.getElementById(id);}
function status(s){el('pair-status').textContent=s;}
function close(){clearTimeout(clock);clearTimeout(linkTimer);accepting=false;el('pair').disabled=false;if(!phone){el('accept').disabled=true;}el('signal-out').value='';if(channel){channel.close();channel=null;}if(pc){pc.close();pc=null;}status('已断开');}
function wire(ch){channel=ch;ch.onopen=function(){if(channel===ch){clearTimeout(linkTimer);status('手机遥控已连接');}};ch.onclose=function(){if(channel===ch){status('连接已关闭，可重新生成邀请');}};
 ch.onmessage=function(e){if(phone||typeof e.data!=='string'||e.data.length>512){return;}try{var a=JSON.parse(e.data);if(/^(digit|up|down|left|right|ok|goBack|nextChannel|previousChannel|togglePlay|toggleFullscreen|showChannelMenu|search|searchMovie|playChannel)$/.test(a.action)){w.TVControl.run(a);}}catch(ignore){}};
}
function fail(peer,reason){if(pc!==peer){return;}close();status(reason);}
function candidates(sdp){return (sdp.match(/^a=candidate:/gm)||[]).length;}
function monitor(peer){
 clearTimeout(linkTimer);
 if(channel&&channel.readyState==='open'){return;}
 linkTimer=setTimeout(function(){fail(peer,'连接超时。请确认两台设备在同一非访客 Wi-Fi，保持页面打开，再重新配对。');},25000);
}
function start(){
 close();var RTC=w.RTCPeerConnection||w.webkitRTCPeerConnection;if(!RTC){throw Error('浏览器未提供 WebRTC，请使用受信任 HTTPS 或实体遥控');}
 pc=new RTC({iceServers:[]});var peer=pc;el('signal-out').value='';
 pc.oniceconnectionstatechange=function(){if(peer!==pc){return;}if(peer.iceConnectionState==='failed'){fail(peer,'两台设备的网络路径未连通。请检查访客网络或无线设备隔离，再重新配对。');}else if(peer.iceConnectionState==='checking'&&phone){monitor(peer);}};pc.onicegatheringstatechange=function(){if(peer.iceGatheringState==='complete'){publish(peer);}};pc.onicecandidate=function(e){if(!e.candidate&&pc===peer){publish(peer);}};pc.ondatachannel=function(e){if(pc===peer){wire(e.channel);}};return peer;
}
function publish(peer){
 if(peer!==pc||!peer.localDescription||el('signal-out').value){return;}
 var local=peer.localDescription;
 clearTimeout(clock);
 if(!candidates(local.sdp)){fail(peer,'浏览器没有提供可用的网络地址。请用 Safari 打开；若当前使用 HTTP，请改用受信任的 HTTPS 站点后重试。');return;}
 el('signal-out').value=JSON.stringify({type:local.type,sdp:local.sdp,round:round});
 if(!phone){el('accept').disabled=false;}
 status(phone?'请把这段回复发回 iPad':'请把这段邀请发给手机');
}
function desc(type){
 var s=el('signal-in').value,obj;
 try{if(s.length>65536){throw Error();}obj=JSON.parse(s);}catch(ignore){throw Error('请完整粘贴本次配对文字');}
 if(!obj||obj.type!==type||typeof obj.sdp!=='string'||!obj.sdp){throw Error(type==='offer'?'手机需要粘贴 iPad 的邀请':'iPad 需要粘贴手机的回复');}
 if(typeof obj.round!=='string'||!obj.round){throw Error('请刷新两端网页，再用新版生成邀请和回复');}
 if(!candidates(obj.sdp)){throw Error('对方的配对文字缺少网络地址，请刷新两端并重新生成');}
 return obj;
}
function session(obj){return {type:obj.type,sdp:obj.sdp};}
el('pair').onclick=function(){
 var peer,operation,offer;
 try{
  if(phone){offer=desc('offer');}
  peer=start();round=phone?offer.round:Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
  el('pair').disabled=true;
  if(phone){operation=peer.setRemoteDescription(session(offer)).then(function(){return peer.createAnswer();});}
  else{el('signal-in').value='';wire(peer.createDataChannel('Home TV'));operation=peer.createOffer();}
  operation.then(function(s){if(pc===peer){return peer.setLocalDescription(s);}}).then(function(){
   if(pc===peer&&!el('signal-out').value){
    if(peer.iceGatheringState==='complete'){publish(peer);}
    else{status('正在收集本机网络地址…');clock=setTimeout(function(){fail(peer,'网络地址收集超时。请保持浏览器在前台并重新生成。');},15000);}
   }
  }).catch(function(){if(pc===peer){close();status('生成失败，请重新配对');}});
 }catch(e){if(peer){close();}status(e.message);}
};
if(!phone){
 el('accept').disabled=true;
 el('accept').onclick=function(){
  if(!pc||accepting||pc.signalingState!=='have-local-offer'){return;}
  var peer=pc,answer;
  try{answer=desc('answer');if(answer.round!==round){throw Error('回复来自另一轮邀请，请在手机粘贴当前邀请并生成新回复');}}
  catch(e){status(e.message);return;}
  accepting=true;el('accept').disabled=true;status('已收到回复，正在连接手机…');
  monitor(peer);peer.setRemoteDescription(session(answer)).catch(function(){
   if(pc===peer){clearTimeout(linkTimer);accepting=false;el('accept').disabled=false;status('回复未能应用，请断开两端后重新配对');}
  });
 };
}
el('disconnect').onclick=close;
if(phone){function send(a){if(channel&&channel.readyState==='open'){channel.send(JSON.stringify(a));}else{status('请先配对');}}
 var pad=el('pad');'1234567890'.split('').forEach(function(n){button(n,{action:'digit',number:n});});
 function button(label,a){var b=d.createElement('button');b.textContent=label;b.onclick=function(){send(a);};pad.appendChild(b);}
 [['↑','up'],['↓','down'],['←','left'],['→','right'],['确认','ok'],['返回','goBack'],['菜单','showChannelMenu'],['上一台','previousChannel'],['下一台','nextChannel'],['播放/暂停','togglePlay'],['电视模式','toggleFullscreen']].forEach(function(x){button(x[0],{action:x[1]});});
 el('search-channel').onclick=function(){send({action:'search',text:el('query').value});};el('choose').onclick=function(){send({action:'playChannel',channelName:el('query').value});};el('movies').onclick=function(){send({action:'searchMovie',text:el('query').value});};
}
}(window,document));
