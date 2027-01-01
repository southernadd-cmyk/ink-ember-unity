// Run only on the complete final Unity + browser-WASM Pages stage. The hashed
// Unity filenames and staged .NET resource hashes are never renamed or modified.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),site=path.resolve(process.argv[2]||'build/WebGL'),check=process.argv.includes('--check');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function walk(dir=''){
 return fs.readdirSync(path.join(site,dir),{withFileTypes:true}).flatMap(e=>{
  const f=path.posix.join(dir,e.name);if(e.isSymbolicLink())throw Error('Symlink in stage: '+f);
  if(e.isDirectory())return walk(f);assert.ok(e.isFile(),'Unexpected stage entry '+f);return [f];
 });
}
const runtimeVersion=JSON.parse(fs.readFileSync(path.join(site,'fallback/Browser2D.runtimeconfig.json'))).runtimeOptions.includedFrameworks.find(f=>f.name==='Microsoft.NETCore.App')?.version;
assert.equal(runtimeVersion,'10.0.16','Update Browser2D official runtime notices to match the published .NET runtime');
if(!check){fs.copyFileSync(path.join(root,'LICENSE'),path.join(site,'LICENSE'));for(const f of ['LICENSE.TXT','THIRD-PARTY-NOTICES.TXT','RUNTIME-NOTICES.md'])fs.copyFileSync(path.join(root,'Browser2D',f),path.join(site,'fallback',f));fs.copyFileSync(path.join(root,'offline-worker.js'),path.join(site,'offline-worker.js'));}
const excluded=new Set(['.nojekyll','fallback/.stamp','offline-manifest.json','offline-worker.js','cover.svg','cover.webp','ink-ember.png']);
const files=walk().filter(f=>!excluded.has(f)&&!/^fallback\/_framework\/[^/]+\.js\.map$/.test(f)).sort();
const entry=fs.readFileSync(path.join(site,'index.html'),'utf8');
for(const [key,ext] of [['dataUrl','data'],['frameworkUrl','framework.js'],['codeUrl','wasm'],['inkLoaderSrc','loader.js']]){
 const match=entry.match(new RegExp(key+'\\s*[:=]\\s*[\'"](Build/[a-f0-9]{32}\\.'+ext.replace('.','\\.')+')[\'"]'));
 assert.ok(match&&files.includes(match[1]),'Missing or unversioned Unity runtime '+key);
}
for(const f of ['hub.config.json','index.html','board-loader.js','speech.js','fallback/main.js','fallback/_framework/dotnet.js','fallback/_framework/dotnet.boot.js','StreamingAssets/art/paper.jpg','LICENSE','fallback/LICENSE.TXT','fallback/THIRD-PARTY-NOTICES.TXT','OFL-Astloch.txt','OFL-Kalam.txt','OFL-YujiSyuku.txt','art/CREDITS.txt'])assert.ok(files.includes(f),'Missing runtime '+f);
const boot=fs.readFileSync(path.join(site,'fallback/_framework/dotnet.boot.js'),'utf8').match(/\/\*json-start\*\/([\s\S]+?)\/\*json-end\*\//);
assert.ok(boot,'Unreadable browser-WASM boot manifest');const resources=JSON.parse(boot[1]).resources;
for(const group of Object.values(resources))if(Array.isArray(group))for(const item of group)if(item.name){const f='fallback/_framework/'+item.name;assert.ok(files.includes(f),'Missing browser-WASM boot asset '+f);if(item.hash?.startsWith('sha256-'))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(site,f))).digest('base64'),item.hash.slice(7),f+' boot integrity');}
if(!check)execFileSync(process.execPath,[path.join(__dirname,'generate-offline-manifest.cjs'),site,'ink-ember',...files],{stdio:'inherit'});
const m=JSON.parse(fs.readFileSync(path.join(site,'offline-manifest.json')));assert.equal(m.schemaVersion,1);assert.equal(m.gameId,'ink-ember');assert.equal(m.entry,'index.html');assert.deepEqual(m.files.map(f=>f.path),files);
let total=0;for(const f of m.files){const bytes=fs.readFileSync(path.join(site,f.path));assert.equal(f.bytes,bytes.length,f.path+' size');assert.equal(f.sha256,hash(bytes),f.path+' digest');assert.ok(f.bytes<=64*1024*1024,'Asset exceeds offline limit: '+f.path);total+=f.bytes;}
assert.equal(total,m.totalBytes);assert.ok(total<=256*1024*1024,'Offline release exceeds Hub storage limit');assert.equal(m.version,hash(JSON.stringify(m.files)));assert.deepEqual(fs.readFileSync(path.join(site,'offline-worker.js')),fs.readFileSync(path.join(root,'offline-worker.js')));
console.log('Verified final combined Ink & Ember release',m.files.length,m.totalBytes,m.version,'both engines + runtime notices');
