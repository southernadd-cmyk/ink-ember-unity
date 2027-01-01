'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', "Assets/WebGLTemplates/InkAccessible/board-loader.js"), 'utf8');
const start = source.indexOf('function cacheUnityWasm(');
const helper = source.slice(start, source.indexOf('\n}\n', start)+2);
const base = 'https://example.test/game/';
const response = (url, type='application/wasm') => ({
  url, status:200, headers:{get:name=>name==='content-type'?type:null},
  clone(){return this;}
});
function setup({denied=false, type='application/wasm'}={}) {
  let calls=0;
  const entries = new Map();
  const cache = {
    async match(k){return entries.get(k);},
    async put(k,value){entries.set(k,value);},
    async keys(){return [...entries.keys()].map(url=>({url}));},
    async delete(k){return entries.delete(typeof k==='string'?k:k.url);}
  };
  const caches={async open(){if(denied)throw Error('denied');return cache;}};
  const original=async input=>{calls++;return response(new URL(input,base).href,type);};
  const window={fetch:original, caches, isSecureContext:true};
  const fn=vm.runInNewContext(helper+'\ncacheUnityWasm',{window,caches,URL,document:{baseURI:base},location:{origin:new URL(base).origin}});
  return {window,original,entries,get calls(){return calls;},begin:url=>fn(url,'test-wasm',url=>/\/Build\/[0-9a-f]{32}\.wasm$/.test(url.pathname)&&!url.search)};
}
const settle=()=>new Promise(resolve=>setImmediate(resolve));
test('successful versioned build is reused, new version downloads and old version retires',async()=>{
  const x=setup(), first='Build/0123456789abcdef0123456789abcdef.wasm', second='Build/fedcba9876543210fedcba9876543210.wasm';
  let end=x.begin(first); assert.equal((await x.window.fetch(first,{credentials:'same-origin'})).status,200); end(true); await settle();
  assert.equal(x.window.fetch,x.original); assert.equal(x.calls,1); assert.equal(x.entries.size,1);
  end=x.begin(first); await x.window.fetch(first,{credentials:'same-origin'}); end(true); assert.equal(x.calls,1);
  end=x.begin(second); await x.window.fetch(second,{credentials:'same-origin'}); end(true); await settle();
  assert.equal(x.calls,2); assert.deepEqual([...x.entries.keys()],[new URL(second,base).href]);
});
test('do not intercept other requests, unversioned builds or other origins',async()=>{
  const x=setup(), first='Build/0123456789abcdef0123456789abcdef.wasm';
  let end=x.begin(first);
  await x.window.fetch('save.json'); await x.window.fetch(first,{method:'POST'}); await x.window.fetch(first,{credentials:'include'});
  end(true); assert.equal(x.calls,3); assert.equal(x.entries.size,0);
  end=x.begin('Build/current.wasm'); assert.equal(x.window.fetch,x.original); end(true);
  end=x.begin('https://elsewhere.test/game/'+first); assert.equal(x.window.fetch,x.original); end(true);
});
test('storage denial and wrong MIME still use ordinary fetch; failed startup evicts its own code',async()=>{
  const a=setup({denied:true}); let end=a.begin('Build/0123456789abcdef0123456789abcdef.wasm'); await a.window.fetch('Build/0123456789abcdef0123456789abcdef.wasm'); end(true);
  assert.equal(a.calls,1); assert.equal(a.entries.size,0);
  const b=setup({type:'text/html'}); end=b.begin('Build/0123456789abcdef0123456789abcdef.wasm'); await b.window.fetch('Build/0123456789abcdef0123456789abcdef.wasm'); end(true); await settle(); assert.equal(b.entries.size,0);
  const c=setup(); end=c.begin('Build/0123456789abcdef0123456789abcdef.wasm'); await c.window.fetch('Build/0123456789abcdef0123456789abcdef.wasm'); end(false); await settle();
  assert.equal(c.entries.size,0); assert.equal(c.window.fetch,c.original);
});

test('pinned offline startup bypasses both Unity performance caches',async()=>{
 const base='https://example.test/game/', wasm='Build/0123456789abcdef0123456789abcdef.wasm';
 const original=()=>{},settings={codeUrl:wasm};let startup,config,fetchAtStart;
 const window={fetch:original,inkBuildConfig:settings,inkLoaderSrc:'Build/test.loader.js',inkUnityReady(){},inkUnityProgress(){},inkFallbackLoading(){},inkUnityFailed(){},isSecureContext:true,addEventListener(_event,f){startup=f}};
 const context={window,location:{origin:new URL(base).origin,search:'?hubOffline=1'},URL,URLSearchParams,document:{baseURI:base,createElement:kind=>kind==='canvas'?{getContext:()=>({getExtension(){}})}:{},querySelector:()=>({}),body:{appendChild(loader){loader.onload()}}},createUnityInstance(_canvas,cfg){config=cfg;fetchAtStart=window.fetch;return Promise.resolve({})},setTimeout:()=>0,clearTimeout(){}};
 vm.runInNewContext(source,context);startup();await Promise.resolve();assert.equal(config.cacheControl('Build/abc.data'),'no-store');assert.equal(fetchAtStart,original);assert.equal(window.fetch,original);assert.equal(settings.cacheControl,undefined,'do not change the ordinary build config');
});
