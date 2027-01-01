/* Real browser and actual compiled game engines. With no INK_OFFLINE_STAGE,
 * the PR job builds the genuine browser-WASM fallback and tests that renderer
 * through a disposable protocol fixture. The main publish gate runs the full
 * final Unity + fallback artifact, and optional INK_HUB_SITE uses the actual Hub. */
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFile,writeFile,readdir,cp,mkdir,mkdtemp,rm} from 'node:fs/promises';
import {resolve,extname,join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
const full=!!process.env.INK_OFFLINE_STAGE,hub=process.env.INK_HUB_SITE&&resolve(process.env.INK_HUB_SITE);
const stage=full?resolve(process.env.INK_OFFLINE_STAGE):await mkdtemp(join(tmpdir(),'ink-offline-fallback-'));
if(!full){
 await cp('Assets/WebGLTemplates/InkAccessible',stage,{recursive:true});
 await cp('Assets/StreamingAssets',stage+'/StreamingAssets',{recursive:true});
 await cp(process.env.INK_FALLBACK_BUNDLE||'Browser2D/bin/Release/net10.0/browser-wasm/AppBundle',stage+'/fallback',{recursive:true});
 await cp('offline-worker.js',stage+'/offline-worker.js');
 const walk=async(dir='')=>(await Promise.all((await readdir(join(stage,dir),{withFileTypes:true})).map(async e=>e.isDirectory()?walk(dir+e.name+'/'):dir+e.name))).flat();
 const runtime=(await walk()).filter(f=>!f.endsWith('.map')&&f!=='offline-worker.js'&&f!=='fallback/.stamp');
 execFileSync(process.execPath,['scripts/generate-offline-manifest.cjs',stage,'ink-ember',...runtime],{stdio:'inherit'});
 console.log('PR fixture only: genuine compiled 2D game, no Unity WebGL artifact.');
}
const manifest=JSON.parse(await readFile(stage+'/offline-manifest.json')),scope='/ink-ember-unity/',profile='1'.repeat(32),META='switch-hub-offline-meta-v1',hits=[];
const snapshot=hub?JSON.parse(await readFile(hub+'/catalogue-snapshot.json')):null,known=new Map(snapshot?.manifests.map(m=>[m.manifest,m])||[]);
const type={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.json':'application/json','.wasm':'application/wasm','.ttf':'font/ttf','.md':'text/plain','.txt':'text/plain','.webp':'image/webp'};
const fixture=`<!doctype html><html><button id="launch">Launch Ink & Ember</button><div id="holder"></div><script>
let settings=JSON.parse(localStorage.getItem('narbe-scan-settings')||'{}');window.bridgeLog=[];
window.SwitchHubSpeech={version:1,speak(w,t,done){bridgeLog.push(t);queueMicrotask(done);return true},cancel(){}};
window.launch=(offline=true,version='${manifest.version}')=>{const f=document.createElement('iframe');f.id='game';f.style='width:100%;height:95vh;border:0';f.src='${scope}index.html?hubProfile=${profile}'+(offline?'&hubOffline=1&hubOfflineVersion='+version:'');holder.replaceChildren(f)};
addEventListener('message',e=>{const f=holder.querySelector('iframe');if(e.source!==f?.contentWindow||e.origin!==location.origin)return;if(e.data?.type==='narbe-scan-settings-request')f.contentWindow.postMessage({type:'narbe-scan-settings-changed',settings},location.origin);if(e.data?.action==='focusBackButton'){holder.replaceChildren();document.querySelector('button').focus()}});
</script></html>`;
const fixtureWorker="self.addEventListener('install',e=>e.waitUntil((async()=>{await(await caches.open('ink-fixture-hub')).add('/switch/');await self.skipWaiting()})()));self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));self.addEventListener('fetch',e=>{if(e.request.mode==='navigate')e.respondWith(caches.match('/switch/'))})";
let disconnect=false;
const server=createServer(async(req,res)=>{
 const p=decodeURIComponent(new URL(req.url,'http://localhost').pathname);if(disconnect){req.socket.destroy();return}hits.push(p);
 const send=(code,t,b)=>{res.writeHead(code,{'Content-Type':t,'Cache-Control':'no-store'});res.end(b)};
 try{
  if(!hub&&p==='/switch/')return send(200,'text/html',fixture);
  if(!hub&&p==='/switch/worker.js')return send(200,'text/javascript',fixtureWorker);
  if(p.startsWith(scope)){const f=resolve(stage,p.slice(scope.length)||'index.html');if(!f.startsWith(stage+'/'))throw Error('scope');return send(200,type[extname(f)]||'application/octet-stream',await readFile(f))}
  if(hub&&known.has(p)){const m=known.get(p);return send(m.status,'application/json',JSON.stringify(m.raw??{}))}
  if(hub&&p.startsWith('/switch/')){const f=resolve(hub,p.slice(8)||'index.html');if(!f.startsWith(hub+'/'))throw Error('scope');return send(200,type[extname(f)]||'application/octet-stream',await readFile(f))}
 }catch{}send(404,'text/plain','Not found');
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function journey(browser,auto){
 disconnect=false;const context=await browser.newContext({viewport:auto?{width:390,height:844}:{width:1366,height:768},reducedMotion:'reduce'});
 const errors=[],external=[],responses=[];let offline=false;
 context.on('response',r=>{if(offline&&r.url().includes(scope))responses.push({url:r.url(),worker:r.fromServiceWorker(),status:r.status()})});
 context.on('request',r=>{if(offline&&/^https?:/.test(r.url())&&!r.url().startsWith(origin+'/'))external.push(r.url())});
 await context.addInitScript(({auto})=>{
  if(location.pathname==='/switch/'){
   if(!localStorage.getItem('switch-hub-v1'))localStorage.setItem('switch-hub-v1',JSON.stringify({autoScan:auto,ttsEnabled:true,voiceName:'Cloud',scanInterval:1000,waitForSpeech:true,parking:'off',enhancedSpeech:false,inputSensitivity:50}));
   if(!localStorage.getItem('narbe-scan-settings'))localStorage.setItem('narbe-scan-settings',JSON.stringify({autoScan:auto,scanSpeedIndex:0,inputSensitivityIndex:0,waitForSpeech:true,parking:'off'}));
   if(!localStorage.getItem('narbe-voice-settings'))localStorage.setItem('narbe-voice-settings',JSON.stringify({ttsEnabled:true,voiceName:'Cloud',voiceIndex:0}));
   localStorage.setItem('switch-hub-welcome-dismissed-v1','true');
  }
  window.__spoken=[];const cloud={name:'Cloud',lang:'en-GB',localService:false},device={name:'Device',lang:'en-GB',localService:true};
  Object.defineProperty(window,'SpeechSynthesisUtterance',{configurable:true,value:class{constructor(text){this.text=text}}});
  Object.defineProperty(window,'speechSynthesis',{configurable:true,value:{getVoices:()=>auto?[cloud]:[cloud,device],addEventListener(){},removeEventListener(){},cancel(){},speak(u){window.__spoken.push({text:u.text,voice:u.voice?.name});u.onstart?.();queueMicrotask(()=>u.onend?.())}}});
 },{auto});
 let page=await context.newPage();const observe=p=>{p.on('pageerror',e=>{errors.push(e.message);if(process.env.INK_OFFLINE_DEBUG)console.log('PAGE ERROR',e.message)});if(process.env.INK_OFFLINE_DEBUG)p.on('console',m=>{if(['error','warning'].includes(m.type()))console.log(m.type(),m.text().slice(0,500))})};observe(page);
 const goHub=()=>page.goto(origin+'/switch/?view=library',{waitUntil:'domcontentloaded',timeout:60000});await goHub();
 const pointer=()=>page.evaluate(async ({origin,META})=>{const r=await caches.match(origin+'/ink-ember-unity/offline-installed.json',{cacheName:META});return r?await r.json():null},{origin,META});
 async function chooseHub(label){const target=page.getByRole('button',{name:label,exact:true});await target.waitFor({timeout:60000});
  if(auto)await page.waitForFunction(label=>[...document.querySelectorAll('button.scanned')].some(e=>e.querySelector('strong')?.textContent===label),label,{timeout:60000});
  else for(let n=0;n<40&&!await target.evaluate(e=>e.classList.contains('scanned'));n++){await page.keyboard.press('Space');await sleep(110)}
  assert.ok(await target.evaluate(e=>e.classList.contains('scanned')),label);await page.keyboard.press('Enter');await sleep(150);
 }
 async function card(installed=false){const target=page.locator('#menu [data-game=ink-ember]');if(installed)await target.waitFor({state:'visible',timeout:60000});else{await page.locator('#menu [data-game]').first().waitFor({timeout:60000});for(let n=0;n<18&&!await target.isVisible();n++)await page.locator('.comic-more').click()}await target.click()}
 assert.equal(await pointer(),null);
 await page.evaluate(()=>{localStorage.setItem('ink-ember-match','{"sentinel":"standalone"}');localStorage.setItem('switch-hub-save-v1:'+'2'.repeat(32)+':ink-ember:match','{"sentinel":"other"}')});
 if(hub){await page.waitForFunction(()=>navigator.serviceWorker.controller?.scriptURL.includes('/switch/offline-worker.js'));await card();await chooseHub('Offline options');await chooseHub('Download for offline play');await page.getByRole('button',{name:'Confirm download',exact:true}).waitFor();assert.match(await page.locator('#offline-text').innerText(),new RegExp(manifest.totalBytes.toLocaleString('en-US')));await chooseHub('Confirm download');await page.getByRole('button',{name:'Play offline',exact:true}).waitFor({timeout:180000});}
 else await page.evaluate(async({scope,manifest,META})=>{
  const base=new URL(scope,location.origin),digest=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),x=>x.toString(16).padStart(2,'0')).join('');
  if(await digest(new TextEncoder().encode(JSON.stringify(manifest.files)))!==manifest.version)throw Error('Manifest version');
  const cacheName='switch-hub-offline-v1:'+manifest.gameId+':'+manifest.version,cache=await caches.open(cacheName);let n=0;
  await Promise.all(Array.from({length:4},async()=>{while(n<manifest.files.length){const f=manifest.files[n++],u=new URL(f.path,base),r=await fetch(u,{cache:'no-store'}),b=await r.clone().arrayBuffer();if(!r.ok||b.byteLength!==f.bytes||await digest(b)!==f.sha256)throw Error('Asset '+f.path);await cache.put(u,r)}}));
  const game=await(await cache.match(new URL('hub.config.json',base))).json();await(await caches.open(META)).put(new URL('offline-installed.json',base),new Response(JSON.stringify({...manifest,cacheName,game:{...game,path:base.pathname}}),{headers:{'Content-Type':'application/json'}}));
  const reg=await navigator.serviceWorker.register(new URL('offline-worker.js',base),{scope:base.pathname});while(reg.active?.state!=='activated')await new Promise(r=>setTimeout(r,100));await navigator.serviceWorker.register('/switch/worker.js',{scope:'/switch/'});await navigator.serviceWorker.ready;
 },{scope,manifest,META});
 const installed=await pointer();assert.equal(installed.version,manifest.version);assert.deepEqual(installed.files,manifest.files);assert.equal(await page.evaluate(async name=>(await(await caches.open(name)).keys()).length,installed.cacheName),manifest.files.length);console.log(`${auto?'one':'two'} switch: installed all ${manifest.files.length} exact files before any launch (${manifest.totalBytes} bytes)`);
 // A previous online performance cache can contain invalid code. Pinned play must ignore it,
 // even if the URL matches. This is only an isolated test sentinel, not a user's cache.
 const wasm=manifest.files.find(f=>/^Build\/[a-f0-9]+\.wasm$/.test(f.path))?.path;
 if(wasm)await page.evaluate(async ({scope,wasm})=>(await caches.open('ink-ember-versioned-wasm-v1')).put(new URL(scope+wasm,location.origin),new Response('test sentinel not wasm',{headers:{'Content-Type':'application/wasm'}})),{scope,wasm});
 const before=hits.length;offline=true;disconnect=true;await context.setOffline(true);let frame;
 async function launch(offlineLaunch=true){if(hub)await chooseHub(offlineLaunch?'Play offline':'Play '+await page.locator('#info-title').innerText());else await page.evaluate(offlineLaunch=>launch(offlineLaunch),offlineLaunch);
  await page.frameLocator('#game').locator('#screen-title').waitFor({timeout:60000});frame=page.frames().find(f=>f.url().includes(scope));assert.ok(frame);const url=new URL(frame.url());assert.equal(url.searchParams.has('hubOffline'),offlineLaunch);if(offlineLaunch){assert.equal(url.searchParams.get('hubOfflineVersion'),manifest.version);assert.match(await frame.evaluate(()=>navigator.serviceWorker.controller?.scriptURL),/\/ink-ember-unity\/offline-worker\.js$/)}
  await frame.getByRole('button',{name:/^Play vs\. Tea Room Staff$/}).waitFor({timeout:150000});assert.equal(await frame.getByRole('button',{name:/^Play vs\. Tea Room Staff$/}).isEnabled(),true,'actual selected engine is ready');if(hub)await page.waitForFunction(()=>/^Playing /i.test(document.querySelector('#status').textContent),null,{timeout:60000});await frame.locator('#screen-title').click();return url.searchParams.get('hubProfile');
 }
 const chosenProfile=await launch(),prefix='switch-hub-save-v1:'+chosenProfile+':ink-ember:',get=k=>page.evaluate(k=>localStorage.getItem(k),prefix+k),title=t=>frame.waitForFunction(t=>document.querySelector('#screen-title').textContent===t,t,{timeout:60000});
 assert.match(chosenProfile,/^[a-f0-9]{32}$/);assert.equal(await get('match'),null);assert.equal(await get('puzzle-runs'),null);
 const fallback=await frame.locator('#app').evaluate(e=>e.classList.contains('fallback'));
 if(auto||!full)assert.equal(fallback,true,'genuine 2D engine');else {assert.equal(fallback,false,'actual combined release started its real Unity renderer');assert.ok(await frame.locator('#unity-canvas').isVisible())}
 assert.match(await frame.locator('#body').textContent(),auto?/Offline device speech unavailable/:/Offline: using a device voice/);
 assert.equal(await frame.evaluate(()=>fetch('not-in-release.txt').then(r=>r.status)),503);
 async function choose(pattern){if(process.env.INK_OFFLINE_DEBUG)console.log('choose',pattern,await frame.locator('#screen-title').innerText());
  const target=frame.locator('#choices button, #hand button').filter({hasText:pattern}).first();await target.waitFor({timeout:60000});const active=frame.locator('#choices .scan-hi, #hand .scan-hi').filter({hasText:pattern});
  if(auto)await active.first().waitFor({timeout:60000});else for(let n=0;n<40&&!await active.count();n++){await page.keyboard.press('Space');await sleep(110)}
  assert.ok(await active.count(),'Reachable highlight '+pattern);await page.keyboard.press('Enter');await sleep(160);
 }
 // Normal match, then an authored puzzle; neither is a mock or injected save.
 await choose(/^Play vs\. Tea Room Staff$/);await choose(/^The Gardener/);await choose(/^The flat board/);await sleep(800);await choose(/^You start$/);
 if(await frame.getByRole('heading',{name:'Your two chips',exact:true}).isVisible()){await sleep(800);await choose(/^Play$/)}
 await title('Your turn');const openingMatch=await get('match');await sleep(850);await choose(/^Column 1/);await page.waitForFunction(({k,openingMatch})=>{const raw=localStorage.getItem(k);return raw!==openingMatch&&JSON.parse(raw||'null')?.save?.startsWith('regular~v')},{k:prefix+'match',openingMatch},{timeout:60000});await title('Your turn');const match=await get('match');assert.ok(match&&match!==openingMatch,'actual regular move was saved');
 await choose(/^Menu$/);await choose(/^Main menu$/);await choose(/^Puzzles/);await choose(/^4\. Two at once/);await title('Your turn');await sleep(850);await choose(/^Row B/);await choose(/^B2/);await page.waitForFunction(k=>JSON.parse(localStorage.getItem(k)||'{}').p4?.left===1,prefix+'puzzle-runs',{timeout:60000});await title('Your turn');
 const stable=await get('puzzle-runs');assert.match(JSON.parse(stable).p4.save,/^puzzle~p4~1~v2\|/);assert.equal(await get('match'),match);await choose(/^Describe board$/);assert.ok((await frame.locator('#readout').textContent()).length>20);
 if(auto){assert.ok((await frame.locator('#announcer').textContent()).length>0,'external reader receives offline unavailable speech');assert.deepEqual(await frame.evaluate(()=>window.__spoken.filter(u=>u.voice).map(u=>u.voice)),[])}
 else assert.deepEqual(await frame.evaluate(()=>[...new Set(window.__spoken.map(u=>u.voice).filter(Boolean))]),['Device']);
 assert.equal(JSON.parse(await get('prefs')).voice.voiceName,'Cloud','saved preference unchanged');
 if(wasm){assert.equal(await page.evaluate(async ({scope,wasm})=>(await(await caches.open('ink-ember-versioned-wasm-v1')).match(new URL(scope+wasm,location.origin))).text(),{scope,wasm}),'test sentinel not wasm');if(!fallback)assert.ok(responses.some(r=>r.worker&&r.url.endsWith(wasm)),'Unity code came from pinned cache, unlike the independent performance cache')}
 if(fallback)assert.ok(responses.some(r=>r.worker&&r.url.endsWith('/fallback/_framework/Browser2D.wasm')),'actual 2D C# assembly from snapshot');
 await choose(/^Menu$/);await choose(/^Exit game$/);if(hub)await page.locator('#player').waitFor({state:'hidden'});else await page.locator('#game').waitFor({state:'detached'});assert.equal(await get('puzzle-runs'),stable);
 const cdp=await context.newCDPSession(page);await cdp.send('ServiceWorker.enable');await cdp.send('ServiceWorker.stopAllWorkers');await cdp.detach();await page.close();page=await context.newPage();observe(page);await goHub();if(hub)await card(true);assert.equal(await launch(),chosenProfile);await choose(/^Puzzles/);await choose(/^4\. Two at once.*saved/);await choose(/^Start puzzle again/);await choose(/^Keep saved puzzle/);assert.equal(await get('puzzle-runs'),stable);await choose(/^Resume puzzle/);await title('Your turn');assert.equal(await get('puzzle-runs'),stable);assert.equal(await get('match'),match);await choose(/^Lines to watch$/);
 const winning=(await frame.locator('#readout').textContent()).match(/You can make a line now at ([A-D][1-4])/);assert.ok(winning,'forced win in actual restored game');await choose(new RegExp('^Row '+winning[1][0]));await choose(new RegExp('^'+winning[1]));await title('Solved!');assert.equal(JSON.parse(await get('puzzle-runs')).p4,undefined);assert.equal(await get('match'),match);assert.ok(JSON.parse(await get('puzzles')).p4);
 await choose(/^Main menu$/);await choose(/^Continue game$/);await title('Your turn');assert.equal(await get('match'),match);await choose(/^Menu$/);await choose(/^Exit game$/);if(hub)await page.locator('#menu [data-game=ink-ember].scanned').waitFor();else await page.locator('#game').waitFor({state:'detached'});
 assert.equal(await page.evaluate(()=>localStorage.getItem('ink-ember-match')),'{"sentinel":"standalone"}');assert.equal(await page.evaluate(()=>localStorage.getItem('switch-hub-save-v1:'+'2'.repeat(32)+':ink-ember:match')),'{"sentinel":"other"}');assert.ok(responses.length>0);assert.ok(responses.every(x=>x.worker||x.url.endsWith('/offline-worker.js')),JSON.stringify(responses.filter(x=>!x.worker)));assert.deepEqual(external,[]);assert.deepEqual(hits.slice(before),[]);assert.deepEqual(errors,[]);
 console.log(`${auto?'one':'two'} switch ${fallback?'real browser-WASM 2D':'real Unity WebGL'}: normal match saved, P4 stable save, cold offline reopen+worker restart, cancel restart, resume+solve, exact regular save/profile isolation and return; ${responses.length} responses all scoped cache`);
 offline=false;disconnect=false;await context.setOffline(false);if(wasm)await page.evaluate(async ({scope,wasm})=>(await caches.open('ink-ember-versioned-wasm-v1')).delete(new URL(scope+wasm,location.origin)),{scope,wasm});await page.reload();if(hub)await card();await launch(false);await choose(/^Continue game$/);await title('Your turn');assert.equal(await get('match'),match);await choose(/^Menu$/);await choose(/^Exit game$/);console.log(`${auto?'one':'two'} switch: ordinary online launch same saved match`);await context.close();
}
try{const modes=process.env.INK_OFFLINE_MODE==='one'?[true]:process.env.INK_OFFLINE_MODE==='two'?[false]:full?[false,true]:[true];for(const auto of modes){const b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox','--disable-background-timer-throttling',...(auto||!full?['--disable-webgl','--disable-gpu']:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])]});try{await journey(b,auto)}finally{await b.close()}}}finally{disconnect=false;server.closeAllConnections();server.close();if(!full)await rm(stage,{recursive:true,force:true})}
