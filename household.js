(function(w,d){
'use strict';
var url='http://'+w.location.hostname+':8088',gen='',after=-1,phone=d.getElementById('household-phone'),timer,pending;
function request(path,data,done){
 var x=new XMLHttpRequest();x.open(data?'POST':'GET',url+path);x.timeout=17000;
 x.onloadend=function(){var obj={};try{obj=JSON.parse(x.responseText);}catch(ignore){}done(x.status,obj);};
 if(data){x.setRequestHeader('Content-Type','application/json');}x.send(data?JSON.stringify(data):null);return x;
}
function watch(){
 if(d.hidden||pending){return;}
 pending=request('/watch?gen='+encodeURIComponent(gen)+'&after='+after,null,function(code,r){
 pending=null;if(code===200){gen=r.gen;after=r.after;r.commands.forEach(function(cmd){w.TVControl.run(cmd);});}
 clearTimeout(timer);if(!d.hidden){timer=setTimeout(watch,code===200?20:5000);}
 });
}
if(phone){
 var msg=d.getElementById('household-status'),entry=d.getElementById('station');
 request('/status',null,function(code,r){msg.textContent=code!==200?'家庭遥控服务未连接':r.online?'电视在线，可以换台':'请在 iPad 打开电视主页';});
 phone.onclick=function(e){var action=e.target.getAttribute('data-action');if(!action){return;}var cmd={action:action};
 if(action==='choose'){var value=entry.value.trim();if(!value){msg.textContent='请输入频道编号或全名';return;}cmd=/^\d{1,4}$/.test(value)?{action:'playChannelByNumber',number:Number(value)}:{action:'playChannel',channelName:value};}
 request('/command',cmd,function(code){msg.textContent=code===200?'指令已发送':code===409?'请先在 iPad 打开电视主页':'发送失败，请检查家庭遥控服务';});};
}else if(w.TVControl&&w.location.protocol==='http:'&&w.location.port==='8080'&&w.location.hostname==='192.168.10.51'){
 d.addEventListener('visibilitychange',function(){clearTimeout(timer);if(d.hidden){if(pending){pending.abort();}gen='';after=-1;}else{watch();}});watch();
}
}(window,document));
