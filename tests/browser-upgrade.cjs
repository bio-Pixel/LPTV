const {chromium}=require('playwright'),assert=require('assert/strict');
(async()=>{
 const b=await chromium.launch({headless:true});try{
 const ctx=await b.newContext(),tv=await ctx.newPage(),phone=await ctx.newPage(),errors=[];
 tv.on('pageerror',e=>errors.push(e.message));
 const base=process.env.TV_TEST_URL||'http://127.0.0.1:8080';
 await tv.goto(base);await phone.goto(base+'/remote.html');
 await tv.locator('#manage').click();await tv.locator('#remote-settings summary').click();
 await tv.locator('#key-action').selectOption('toggleFullscreen');await tv.locator('#learn').click();await tv.keyboard.press('z');assert.match(await tv.evaluate(()=>localStorage.getItem('tv-keys')),/KeyZ/);
 await tv.waitForTimeout(160);await tv.keyboard.press('z');assert(await tv.locator('body.tv-mode').count());await tv.click('#tv-exit');
 await tv.click('#pair');await tv.waitForFunction(()=>document.querySelector('#signal-out').value.includes('candidate'));
 await phone.fill('#signal-in',await tv.inputValue('#signal-out'));await phone.click('#pair');await phone.waitForFunction(()=>document.querySelector('#signal-out').value.includes('candidate'));
 await tv.fill('#signal-in',await phone.inputValue('#signal-out'));await tv.click('#accept');await phone.waitForFunction(()=>document.querySelector('#pair-status').textContent.indexOf('已连接')>=0);
 await phone.fill('#query','吉林');await phone.click('#search-channel');await tv.waitForFunction(()=>document.querySelector('#search').value==='吉林');
 await tv.evaluate(()=>{localStorage.setItem('tv-film-service',JSON.stringify({on:true,base:location.origin,source:'https://media.example.org/api'}));});await tv.reload();
 await tv.route('**/api/search',r=>r.fulfill({json:{list:[{vodId:'7',name:'测试剧',typeName:'电视剧',year:'2026'}]}}));
 await tv.route('**/api/detail?*',r=>r.fulfill({json:{videoInfo:{desc:'本地接口样本'},episodes:['https://media.example.org/1.mp4','https://media.example.org/2.mp4']}}));
 await tv.route('https://media.example.org/**',r=>r.abort());
 await tv.click('[data-tab=vod]');await tv.fill('#movie-query','测试');await tv.click('#movie-search button');await tv.click('#movie-results button');await tv.selectOption('#episode',{index:1});await tv.click('#play-episode');assert.match(await tv.textContent('#now'),/第 2 集/);
 await tv.unroute('**/api/search');await tv.route('**/api/search',r=>r.abort());await tv.click('#movie-search button');await tv.waitForFunction(()=>document.querySelector('#movie-status').textContent.includes('无响应'));await tv.click('[data-tab=live]');assert(await tv.locator('.card').count()>0);
 assert.deepEqual(errors,[]);console.log('PASS desktop Chromium HID learning, two-page WebRTC pairing and channel search, fixture VOD search/detail/episode, network failure isolation');
 }finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
