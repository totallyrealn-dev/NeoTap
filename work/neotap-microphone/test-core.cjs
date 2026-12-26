'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const C = require('./core.js');
let checks = 0;
function check(name, fn) { fn(); checks++; console.log('PASS ' + name); }
function rng(seed) { let s=seed>>>0; return () => { s=(Math.imul(s,1664525)+1013904223)>>>0; return s/4294967296; }; }
function tap(frequency,seed=1,scale=0.3) {
  const random=rng(seed);
  return Float32Array.from({length:C.WINDOW},(_,i) => {
    const t=(i-256)/C.RATE;
    if(t<0) return (random()-0.5)*1e-5;
    const decay=Math.exp(-t*68);
    return scale*decay*(Math.sin(2*Math.PI*frequency*t)+0.2*Math.sin(2*Math.PI*frequency*1.8*t)+(random()-0.5)*0.08);
  });
}
check('both assembled scripts parse and have no remaining placeholders',() => {
  const page=fs.readFileSync(path.resolve(__dirname,'../../outputs/NeoTap/NeoTap.html'),'utf8');
  const scripts=Array.from(page.matchAll(/<script>([\s\S]*?)<\/script>/g),m=>m[1]);
  assert.equal(scripts.length,2);
  scripts.forEach(script => new vm.Script(script));
  assert.ok(!page.includes('/* APP_CODE */') && !page.includes('/* CORE_CODE */'));
  assert.ok(page.includes("connect-src 'none'"));
  for(const id of Array.from(fs.readFileSync(path.join(__dirname,'app.js'),'utf8').matchAll(/\$\('([^']+)'\)/g),m=>m[1])) {
    if(id==='count-') continue;
    assert.ok(page.includes('id="'+id+'"'),'Missing DOM id '+id);
  }
});
check('FFT identifies the frequency of a known signal',() => {
  const tone=Float32Array.from({length:2048},(_,i)=>Math.sin(2*Math.PI*1000*i/C.RATE));
  const spectrum=C.powerSpectrum(tone);
  let peak=0; for(let i=1;i<spectrum.length;i++) if(spectrum[i]>spectrum[peak]) peak=i;
  assert.equal(peak,128);
});
check('features are finite, fixed-size, and insensitive to tap loudness',() => {
  const sound=tap(900,5,0.3);
  const a=C.features(sound),b=C.features(Float32Array.from(sound,v=>v*0.25));
  assert.equal(a.length,15);
  assert.ok(a.every(Number.isFinite));
  assert.ok(a.every((v,i)=>Math.abs(v-b[i])<1e-5));
});
check('silence and invalid measurements are not classified as taps',() => {
  assert.equal(C.features(new Float32Array(C.WINDOW)),null);
  assert.equal(C.features(new Float32Array(100)),null);
  const bad=tap(900); bad[22]=NaN;
  assert.equal(C.features(bad),null);
});
const frequencies={tl:420,tr:1050,bl:2100,br:3800,noise:6000};
const samples=C.LABELS.flatMap((label,j)=>Array.from({length:8},(_,i)=>({label,x:C.features(tap(frequencies[label]*(1+(i-3.5)*0.003),100+j*32+i,0.07+0.015*i))})));
check('model distinguishes independent synthetic acoustic classes',() => {
  const model=new C.Model(samples);
  for(const label of C.LABELS) {
    const predicted=model.predict(C.features(tap(frequencies[label],999,0.18)));
    assert.equal(predicted.label,label,JSON.stringify(predicted));
  }
});
check('training check withholds each example and never mutates training',() => {
  const before=JSON.stringify(samples);
  const result=C.Model.check(samples);
  assert.equal(JSON.stringify(samples),before);
  for(const label of C.LABELS) { assert.equal(result[label].total,8); assert.ok(result[label].correct>=7); }
});
check('identical-sounding corners are rejected rather than assigned fake accuracy',() => {
  const x=C.features(tap(900));
  const identical=C.LABELS.flatMap(label=>Array.from({length:8},()=>({label,x:x.slice()})));
  const model=new C.Model(identical);
  assert.equal(model.predict(x).label,null);
  const result=C.Model.check(identical);
  for(const label of ['tl','tr','bl','br']) assert.equal(result[label].correct,0);
});
check('invalid or incomplete training is refused',() => {
  assert.throws(()=>new C.Model(samples.filter(s=>s.label!=='noise')));
  assert.throws(()=>new C.Model([{label:'tl',x:[NaN]}]));
  assert.throws(()=>new C.Model([{label:'unknown',x:Array(15).fill(0)}]));
  assert.equal(new C.Model(samples).predict(Array(15).fill(Infinity)).label,null);
});
function detectorRun(fragmentSize) {
  const random=rng(44), events=[];
  const detector=new C.Detector(x=>events.push(x));
  const audio=new Float32Array(C.RATE*6);
  for(let i=0;i<audio.length;i++) audio[i]=(random()-0.5)*0.00008;
  for(const position of [C.RATE*3.6,C.RATE*4.6]) {
    const waveform=tap(1200,3,0.15);
    for(let j=0;j<waveform.length;j++) audio[Math.round(position)+j]+=waveform[j];
  }
  for(let i=0;i<audio.length;i+=fragmentSize) detector.push(audio.subarray(i,i+fragmentSize));
  return {events,detector};
}
check('quiet baseline ignores noise and detects two separated tap impulses',() => {
  const result=detectorRun(512);
  assert.equal(result.events.length,2);
  assert.equal(result.detector.calibrating,false);
});
check('arbitrary incoming chunk boundaries preserve all audio frames',() => {
  const a=detectorRun(512),b=detectorRun(173);
  assert.equal(a.detector.total,b.detector.total);
  assert.deepEqual(a.events,b.events);
});
check('resampling keeps the right duration across 44.1, 48, and 96 kHz',() => {
  for(const rate of [44100,48000,96000]) {
    const blocks=[];
    const down=new C.Downsampler(rate,b=>blocks.push(b));
    const input=Float32Array.from({length:rate},(_,i)=>Math.sin(2*Math.PI*300*i/rate));
    for(let i=0;i<input.length;i+=277) down.push(input.subarray(i,i+277));
    assert.equal(down.outputCount,16000);
    assert.equal(blocks.length*512+down.used,16000);
    assert.ok(blocks.every(b=>b.length===512 && b.every(Number.isFinite)));
  }
});
check('model refuses an unfamiliar low-frequency tone',() => {
  const guess=new C.Model(samples).predict(C.features(tap(110,45,0.1)));
  assert.equal(guess.label,null);
});
check('varied negative examples cannot widen the acceptance radius of a tightly learned corner',()=>{
  const corners=['tl','tr','bl','br'].flatMap((label,j)=>Array.from({length:8},(_,i)=>({label,x:Array(15).fill(j*5+(i-3.5)*.001)})));
  const negatives=Array.from({length:8},(_,i)=>({label:'noise',x:Array(15).fill(40+i*5)}));
  const model=new C.Model([...corners,...negatives]);
  assert.equal(model.predict(Array(15).fill(.001)).label,'tl');
  assert.equal(model.predict(Array(15).fill(1.5)).label,null);
});
check('a matched ordinary-sound example is rejected before any corner vote',()=>{
  const model=new C.Model(samples);
  assert.equal(model.predict(samples.find(x=>x.label==='noise').x).label,'noise');
});
check('the same impact is recognized across different audio-block onset positions',()=>{
  const model=new C.Model(samples);
  for(const offset of [3,29,61,97,123]){
    const audio=new Float32Array(C.RATE*5),wave=tap(420,999,.18),position=Math.round(C.RATE*3.5)+offset;
    audio.set(wave,position);
    const guesses=[],detector=new C.Detector(x=>guesses.push(model.predict(x)));
    for(let i=0;i<audio.length;i+=173)detector.push(audio.subarray(i,i+173));
    assert.equal(guesses.length,1,'Exactly one impact, offset '+offset);
    assert.equal(guesses[0].label,'tl','Timing must not change the recognized corner: '+offset);
  }
});
console.log(JSON.stringify({hardwareFreeChecks:checks,realNeoMicrophoneTest:false}));
