'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const core=require('./core.js');
const script=fs.readFileSync(path.join(__dirname,'app.js'),'utf8');
const html=fs.readFileSync(path.join(__dirname,'index.template.html'),'utf8');

function fixture({worklet=false,permission='allow',native=false}={}) {
  let now=10000,id=0,streamCount=0;
  const timers=new Map(),urls=new Map(),elements=new Map(),windowEvents=new Map(),documentEvents=new Map();
  class Element {
    constructor(key) { this.id=key; this.disabled=false; this.checked=false; this.dataset={}; this.style={}; this.attrs={}; this.listeners={}; this.children=[]; this.textContent=''; this.value=''; this.hidden=false; this.classes=new Set(); this.classList={toggle:(k,v)=>v?this.classes.add(k):this.classes.delete(k),remove:k=>this.classes.delete(k)}; }
    addEventListener(k,fn) { this.listeners[k]=fn; }
    setAttribute(k,v) { this.attrs[k]=v; }
    replaceChildren(...values) { this.children=values; }
    append(...values) { for(const child of values){child.parentElement=this;this.children.push(child);} }
    querySelectorAll(selector) { return selector==='option[data-application]'?this.children.filter(e=>e.dataset.application):[]; }
    remove() { if(this.parentElement)this.parentElement.children=this.parentElement.children.filter(e=>e!==this); }
    closest() { return this.dataset.label?this:null; }
    focus() {} select() {}
  }
  for(const m of html.matchAll(/id="([^"]+)"/g)) elements.set(m[1],new Element(m[1]));
  for(const m of html.matchAll(/<[^/!>][^>]*\bid="([^"]+)"[^>]*>/g)) {
    elements.get(m[1]).hidden=/\shidden(?:\s|>|=)/.test(m[0]);
  }
  for(const m of html.matchAll(/<input\b[^>]*>/g)) {
    const id=m[0].match(/\bid="([^"]+)"/)?.[1], e=elements.get(id);
    if(!e)continue;
    e.checked=/\schecked(?:\s|>|=)/.test(m[0]);
    e.value=m[0].match(/\bvalue="([^"]*)"/)?.[1]||'';
  }
  const labels=core.LABELS.map(k=>{const e=new Element('label-'+k);e.dataset.label=k;return e;});
  const dots=['tl','tr','bl','br'].map(k=>{const e=new Element('dot-'+k);e.dataset.dot=k;return e;});
  const mappings=['tl','tr','bl','br'].map(k=>{const e=new Element('action-'+k);e.dataset.actionFor=k;e.value='none';return e;});
  const gestureMappings=['single','double','triple','quadruple'].map(k=>{const e=new Element('gesture-'+k);e.dataset.gestureFor=k;e.value='none';return e;});
  const document={hidden:false,getElementById:key=>elements.get(key),createElement:key=>new Element(key),querySelectorAll:selector=>selector==='[data-label]'?labels:selector==='[data-dot]'?dots:selector==='[data-action-for]'?mappings:selector==='[data-gesture-for]'?gestureMappings:[],addEventListener:(k,fn)=>documentEvents.set(k,fn)};
  const streams=[];
  function makeStream() {
    const track={stopped:false,onended:null,stop(){this.stopped=true;},getSettings(){return {sampleRate:16000,echoCancellation:false,noiseSuppression:false,autoGainControl:false};}};
    const stream={track,getTracks:()=>[track],getAudioTracks:()=>[track]}; streams.push(stream); streamCount++; return stream;
  }
  class AudioNode {connect(){return this;} disconnect(){this.disconnected=true;}}
  const contexts=[];
  class FakeContext {
    constructor(){this.sampleRate=16000;this.state='running';this.destination=new AudioNode();contexts.push(this); if(worklet)this.audioWorklet={addModule:async url=>{
      const source=urls.get(url).source;
      const capture={ctor:null};
      vm.runInNewContext(source,{sampleRate:this.sampleRate,Float32Array,Number,Error,AudioWorkletProcessor:class {constructor(){this.port={postMessage:()=>{}};}},registerProcessor:(_name,ctor)=>{capture.ctor=ctor;}});
      this.workletCtor=capture.ctor;
    }};}
    resume(){return Promise.resolve();}
    close(){this.state='closed';return Promise.resolve();}
    createMediaStreamSource(){return new AudioNode();}
    createBiquadFilter(){const n=new AudioNode();n.frequency={value:0};n.Q={value:0};return n;}
    createGain(){const n=new AudioNode();n.gain={value:1};return n;}
    createScriptProcessor(){this.capture=new AudioNode();return this.capture;}
  }
  class FakeWorkletNode extends AudioNode {
    constructor(context){super();context.capture=this;this.processor=new context.workletCtor();this.port={onmessage:null,close(){}};this.processor.port.postMessage=data=>this.port.onmessage?.({data:Float32Array.from(data)});}
  }
  let resolvePermission;
  const permissionPromise=permission==='pending'?new Promise(resolve=>{resolvePermission=resolve;}):null;
  const navigator={mediaDevices:{getUserMedia:async()=>{
    if(permission==='deny')throw Object.assign(new Error('Denied'),{name:'NotAllowedError'});
    if(permissionPromise)await permissionPromise;
    return makeStream();
  }},clipboard:{writeText:async value=>{navigator.copied=value;}}};
  const window={NeoTapCore:core,AudioContext:FakeContext,AudioWorkletNode:worklet?FakeWorkletNode:undefined,addEventListener:(k,fn)=>windowEvents.set(k,fn)};
  const nativeMessages=[];
  if(native)window.webkit={messageHandlers:{neo:{postMessage:message=>nativeMessages.push(JSON.parse(JSON.stringify(message)))}}};
  const sandbox={window,document,navigator,performance:{now:()=>now},AudioWorkletNode:worklet?FakeWorkletNode:undefined,Float32Array,Array,Object,Set,Math,Number,Infinity,JSON,Error,console,
    setTimeout:(fn,delay)=>{const key=++id;timers.set(key,{fn,at:now+delay});return key;},clearTimeout:key=>timers.delete(key),
    Blob:class{constructor(parts){this.source=parts.join('');}},URL:{createObjectURL:blob=>{const key='blob:'+ ++id;urls.set(key,blob);return key;},revokeObjectURL:key=>urls.delete(key)}};
  vm.runInNewContext(script,sandbox,{filename:'app.js'});
  const tick=ms=>{now+=ms;for(const [key,timer]of Array.from(timers)){if(timer.at<=now){timers.delete(key);timer.fn();}}};
  const click=async key=>{const e=elements.get(key);assert.ok(e&&!e.disabled,'Button should be enabled: '+key);return await e.listeners.click({target:e});};
  function feed(audio) {
    const context=contexts.at(-1),capture=context.capture;
    for(let i=0;i<audio.length;i+=128) {
      const block=new Float32Array(128);block.set(audio.subarray(i,i+128));tick(8);
      if(worklet)capture.processor.process([[block]]);
      else if(capture.onaudioprocess)capture.onaudioprocess({inputBuffer:{getChannelData:()=>block},outputBuffer:{getChannelData:()=>new Float32Array(128)}});
    }
  }
  const silence=seconds=>feed(new Float32Array(Math.round(seconds*16000)));
  function sound(frequency,variation=0,rest=.85) {
    const a=new Float32Array(4096);
    for(let i=256;i<2048;i++){const t=(i-256)/16000;a[i]=0.2*Math.exp(-t*68)*(Math.sin(2*Math.PI*frequency*(1+variation*0.002)*t)+0.2*Math.sin(2*Math.PI*frequency*1.8*t));}
    feed(a);silence(rest);
  }
  return {elements,labels,mappings,gestureMappings,click,tick,feed,silence,sound,contexts,streams,navigator,documentEvents,document,nativeMessages,
    setMode:async value=>{elements.get('tapMode').value=value;await elements.get('tapMode').listeners.change();},
    keyActivity:()=>windowEvents.get('keydown')?.({}),pointerActivity:()=>windowEvents.get('pointerdown')?.({pointerType:'mouse'}),
    emitNative:event=>window.NeoTapNativeReceive(event),resolvePermission:()=>resolvePermission?.(),streamCount:()=>streamCount,
    select:async label=>{const e=labels.find(b=>b.dataset.label===label);await elements.get('zones').listeners.click({target:e});}};
}
let checks=0;
async function check(name,fn){await fn();checks++;console.log('PASS '+name);}
if(require.main===module)(async()=>{
  await check('opening the page never requests microphone access',async()=>{
    const f=fixture();assert.equal(f.streamCount(),0);assert.equal(f.elements.get('record').disabled,true);
    assert.equal(f.elements.get('micBadgeText').textContent,'Microphone off');
  });
  await check('permission denial stays off and offers a normal retry',async()=>{
    const f=fixture({permission:'deny'});await f.click('startMic');
    assert.equal(f.streamCount(),0);assert.equal(f.elements.get('startMic').disabled,false);
    assert.match(f.elements.get('micStatus').textContent,/permission was not granted/);
    assert.ok(f.contexts.every(c=>c.state==='closed'));
  });
  await check('canceling a pending permission request stops any stream granted later',async()=>{
    const f=fixture({permission:'pending'});const starting=f.click('startMic');await Promise.resolve();
    await f.click('stopMic');f.resolvePermission();await starting;
    assert.equal(f.streamCount(),1);assert.equal(f.streams[0].track.stopped,true);
    assert.ok(f.contexts.every(c=>c.state==='closed'));
    assert.equal(f.elements.get('micBadgeText').textContent,'Microphone off');
  });
  await check('a filtered impact saves without Keep, cancel stops recording, and Undo removes the last example',async()=>{
    const f=fixture();await f.click('startMic');f.silence(3.3);await f.click('record');f.tick(1300);f.sound(900);
    assert.match(f.elements.get('count-tl').textContent,/1 \/ 8/);
    assert.equal(f.elements.has('keepSound'),false);
    await f.click('cancel');f.tick(1300);f.sound(900);
    assert.match(f.elements.get('count-tl').textContent,/1 \/ 8/);
    await f.click('undoLast');assert.match(f.elements.get('count-tl').textContent,/0 \/ 8/);
    assert.equal(f.elements.get('record').disabled,false);
    await f.click('stopMic');
  });
  for(const worklet of [false,true]) {
    await check((worklet?'AudioWorklet':'capture fallback')+' automatically records eight filtered impacts and stops before the next corner',async()=>{
      const f=fixture({worklet});
      await f.click('startMic');f.silence(3.3);await f.click('record');f.tick(1300);
      for(let i=0;i<8;i++){f.tick(1300);f.sound(900+i*30);}
      assert.match(f.elements.get('count-tl').textContent,/8 \/ 8/);
      for(let i=0;i<3;i++){f.tick(1300);f.sound(1050);}
      assert.match(f.elements.get('count-tl').textContent,/8 \/ 8/);
      assert.match(f.elements.get('count-tr').textContent,/0 \/ 8/,'The next corner requires an explicit Record click');
      assert.equal(f.elements.get('record').disabled,false);
      assert.equal(f.elements.get('cancel').disabled,true);
      await f.click('stopMic');
    });
  }
  await check('fan-like sound does not save any examples during automatic calibration',async()=>{
    const {fixture:noiseFixture}=require('./test-noise.cjs');
    const f=fixture();await f.click('startMic');f.silence(3.3);await f.click('record');f.tick(1300);
    f.feed(noiseFixture('fan-puffs').subarray(Math.round(3.3*core.RATE)));
    assert.match(f.elements.get('count-tl').textContent,/0 \/ 8/);
    assert.match(f.elements.get('noiseStatus').textContent,/Ignored:/);
    await f.click('stopMic');
  });
  await check('known keyboard and mouse activity cannot save examples during corner calibration',async()=>{
    for(const input of ['keyActivity','pointerActivity']){
      const f=fixture();await f.click('startMic');f.silence(3.3);await f.click('record');f.tick(1300);
      f[input]();f.sound(1050);
      assert.match(f.elements.get('count-tl').textContent,/0 \/ 8/);
      assert.match(f.elements.get('noiseStatus').textContent,/Ignored:/);
      await f.click('stopMic');
    }
  });
  for(const worklet of [false,true]) {
    await check((worklet?'AudioWorklet':'capture fallback')+' handles a complete training and fresh-test flow',async()=>{
      const f=fixture({worklet});await f.click('startMic');f.silence(3.3);
      assert.equal(f.elements.get('record').disabled,false);
      const frequency={tl:420,tr:1050,bl:2100,br:3800,noise:6000};
      for(const label of core.LABELS) {
        await f.select(label);await f.click('record');f.tick(1300);
        for(let i=0;i<8;i++){f.tick(1300);f.sound(frequency[label],i-3.5);}
        assert.match(f.elements.get('count-'+label).textContent,/8 \/ 8/);
      }
      await f.click('buildModel');assert.match(f.elements.get('practiceResult').textContent,/32 \/ 32/);
      await f.click('startTest');
      const inverse=Object.fromEntries(Object.entries({tl:'Top left',tr:'Top right',bl:'Bottom left',br:'Bottom right',noise:'Other sounds'}).map(([k,v])=>[v,k]));
      for(let i=0;i<20;i++) {
        const label=inverse[f.elements.get('testCue').textContent];assert.ok(label);
        await f.click('nextTrial');f.tick(1300);f.sound(frequency[label],0.25);
      }
      assert.match(f.elements.get('testConclusion').textContent,/16 \/ 16/);
      const summary=JSON.parse(f.elements.get('summaryText').value);
      assert.equal(summary.completeFreshTest,true);assert.equal(summary.freshTrials.length,20);
      assert.ok(Object.values(summary.trainingExamples).every(n=>n===8),'Fresh trials must not leak into training');
      await f.setMode('anywhere');assert.equal(f.elements.get('cornerTeachPanel').hidden,true);
      await f.setMode('corners');assert.equal(f.elements.get('cornerTeachPanel').hidden,false);
      assert.equal(f.elements.get('live').disabled,false,'Switching modes must preserve the corner model');
      assert.ok(Object.values(JSON.parse(f.elements.get('summaryText').value).trainingExamples).every(n=>n===8));
      await f.click('live');f.tick(1300);f.sound(frequency.tr,0.3);
      assert.equal(f.elements.get('liveResult').textContent,'Top right');
      await f.click('copyResults');assert.ok(f.navigator.copied.includes('"controlsMacApps": false'));
      f.document.hidden=true;f.documentEvents.get('visibilitychange')();await Promise.resolve();
      assert.equal(f.streams[0].track.stopped,true);assert.equal(f.contexts[0].state,'closed');
    });
  }
  await check('Anywhere recognizes single taps without needing any corner training',async()=>{
    const f=fixture();await f.setMode('anywhere');await f.click('startMic');f.silence(3.3);
    assert.equal(f.elements.get('live').disabled,false);
    await f.click('live');f.tick(1300);f.sound(1050);
    assert.equal(f.elements.get('liveResult').textContent,'Single tap');
    const result=JSON.parse(f.elements.get('summaryText').value);
    assert.equal(result.anywhereGestures.single,1);assert.equal(result.anywhereGestures.double,0);
    assert.ok(Object.values(result.trainingExamples).every(n=>n===0));
    await f.click('stopMic');
  });
  await check('Anywhere combines two different-sounding impacts into one double tap, never a single',async()=>{
    const f=fixture();await f.setMode('anywhere');await f.click('startMic');f.silence(3.3);
    await f.click('live');f.tick(1300);f.sound(420,0,.10);f.sound(3800,0,.70);
    assert.equal(f.elements.get('liveResult').textContent,'Double tap');
    const result=JSON.parse(f.elements.get('summaryText').value);
    assert.equal(result.anywhereGestures.double,1);assert.equal(result.anywhereGestures.single,0);
    await f.click('stopMic');
  });
  await check('Anywhere recognizes triple taps after a pause with no shorter results',async()=>{
    const f=fixture();await f.setMode('anywhere');await f.click('startMic');f.silence(3.3);
    await f.click('live');f.tick(1300);
    for(const hz of [420,1050,2100])f.sound(hz,0,.10);
    assert.equal(f.elements.get('liveResult').textContent,'Three taps…');
    f.silence(.70);assert.equal(f.elements.get('liveResult').textContent,'Triple tap');
    assert.deepEqual(JSON.parse(f.elements.get('summaryText').value).anywhereGestures,{single:0,double:0,triple:1,quadruple:0});
    await f.click('stopMic');
  });
  await check('the worklet recognizes four impacts as only a quadruple, immediately',async()=>{
    const f=fixture({worklet:true});await f.setMode('anywhere');await f.click('startMic');f.silence(3.3);
    await f.click('live');f.tick(1300);
    for(const hz of [420,1050,2100])f.sound(hz,0,.10);
    f.sound(3800,0,0);assert.equal(f.elements.get('liveResult').textContent,'Quadruple tap');
    f.silence(1);
    assert.deepEqual(JSON.parse(f.elements.get('summaryText').value).anywhereGestures,{single:0,double:0,triple:0,quadruple:1});
    await f.click('stopMic');
  });
  await check('switching back to Corners cancels every unfinished anywhere gesture',async()=>{
    for(const count of [1,2,3]){
      const f=fixture();await f.setMode('anywhere');await f.click('startMic');f.silence(3.3);
      await f.click('live');f.tick(1300);for(let i=0;i<count;i++)f.sound(1050,0,.10);
      await f.setMode('corners');f.tick(1000);await f.click('copyResults');
      const result=JSON.parse(f.navigator.copied);
      assert.equal(result.controlMode,'corners');assert.ok(Object.values(result.anywhereGestures).every(n=>n===0));
      assert.equal(f.elements.get('live').disabled,true);
      await f.click('stopMic');
    }
  });
  console.log(JSON.stringify({browserFlowChecks:checks,realNeoMicrophoneTest:false,realBrowserRenderingTest:false}));
})().catch(error=>{console.error(error);process.exitCode=1;});
module.exports={fixture};
