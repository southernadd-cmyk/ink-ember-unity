'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createSpeech,HELP_CALL}=require('../Assets/WebGLTemplates/InkAccessible/speech.js');
const cloud={name:'Cloud',lang:'en-GB',localService:false},device={name:'Device',lang:'en-GB',localService:true};
function fixture({pinned=true,online=true,voices=[cloud,device],enabled=true}={}){
 const calls=[],read=[],prefs={enabled,voiceName:'Cloud',voiceIndex:0,rate:1,pitch:1,volume:1};
 const win={location:{origin:'https://example.test',search:pinned?'?hubOffline=1':''},navigator:{onLine:online},addEventListener(){}};
 win.parent={location:{origin:win.location.origin},SwitchHubSpeech:{version:1,speak(_w,t,done){calls.push(['hub',t]);queueMicrotask(done);return true},cancel(){}}};
 const speech=createSpeech(prefs,{win,announce(t,o){if(o?.readerFallback)read.push(t)},setTimer:setTimeout,clearTimer:clearTimeout,Utterance:class{constructor(text){this.text=text}},synth:{getVoices:()=>voices,cancel(){},speak(u){calls.push(['native',u.text,u.voice?.name]);u.onstart();u.onend()}}});
 return {speech,prefs,calls,read};
}
test('explicit offline prefers a known local voice; does not borrow enhanced speech or change saved name',async()=>{const f=fixture();let n=0;f.speech.speak('A1',()=>n++);f.speech.help(()=>n++);assert.equal(n,2);assert.deepEqual(f.calls,[['native','A1','Device'],['native',HELP_CALL,'Device']]);assert.equal(f.prefs.voiceName,'Cloud');assert.deepEqual(f.read,[])});
test('offline without a known local voice immediately releases Wait for Speech and provides reader text, including forced Help',()=>{for(const opt of [{voices:[cloud]},{pinned:false,online:false,voices:[cloud]}]){const f=fixture(opt);let n=0;f.speech.speak('A1',()=>n++);f.speech.help(()=>n++);assert.equal(n,2);assert.deepEqual(f.calls,[]);assert.deepEqual(f.read,['A1',HELP_CALL]);assert.equal(f.prefs.voiceName,'Cloud')}});
test('ordinary online launch retains the shared Hub voice and explicit native communication',async()=>{const f=fixture({pinned:false});await new Promise(r=>f.speech.speak('A1',r));f.speech.help();assert.deepEqual(f.calls,[['hub','A1'],['native',HELP_CALL,'Cloud']]);assert.deepEqual(f.read,[])});
