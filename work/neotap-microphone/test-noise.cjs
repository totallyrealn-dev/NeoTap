'use strict';
const assert=require('node:assert/strict');
const C=require('./core.js');
function rng(seed){let s=seed>>>0;return()=>{s=(Math.imul(s,1664525)+1013904223)>>>0;return s/4294967296;};}
function fixture(kind,seed=17){
  const random=rng(seed), length=C.RATE*9, out=new Float32Array(length);
  for(let i=0;i<length;i++){
    const t=i/C.RATE, n=(random()-.5)*.0001;
    let value=n;
    if(t>3.3){
      const u=t-3.3;
      if(kind==='fan-rise'){
        const hz=112+seed%31, ramp=Math.min(1,u/1.4), wobble=1+.4*Math.sin(2*Math.PI*(6+seed%7*.3)*u);
        value+=ramp*wobble*(.012*Math.sin(2*Math.PI*hz*t)+.003*Math.sin(2*Math.PI*hz*2*t)+(random()-.5)*.003);
      }else if(kind==='fan-puffs'){
        const p=u%(.9+seed%7*.025), e=p<.09?Math.sin(Math.PI*p/.09)**2:0;
        value+=e*(.007*Math.sin(2*Math.PI*(160+seed%41)*t)+(random()-.5)*.02);
      }else if(kind==='speech-like'){
        const p=u%.75, e=p<.28?Math.sin(Math.PI*p/.28)**2:0;
        const f=130+18*Math.sin(2*Math.PI*2*t);
        value+=e*.015*(Math.sin(2*Math.PI*f*t)+.35*Math.sin(4*Math.PI*f*t)+.2*Math.sin(6*Math.PI*f*t)+(random()-.5)*.4);
      }else if(kind==='noise-bursts'){
        const p=u%.83; value+=(p<.06?(random()-.5)*.035:0);
      }else if(kind==='hum-on'){
        value+=.018*Math.sin(2*Math.PI*300*t);
      }
    }
    out[i]=value;
  }
  return out;
}
function run(audio,options={},core=C){
  const events=[],decisions=[];
  const detector=new core.Detector((x,info)=>events.push({x,info}),null,null,d=>decisions.push(d));
  detector.thresholdDb=16; Object.assign(detector,options);
  for(let i=0;i<audio.length;i+=173)detector.push(audio.subarray(i,i+173));
  return {events,decisions,detector};
}
function evaluate(core=C){
  const result={};
  for(const kind of ['fan-rise','fan-puffs','speech-like','noise-bursts','hum-on']){
    result[kind]={falseCandidates:run(fixture(kind),{},core).events.length};
  }
  return result;
}
if(require.main===module){
  const results=evaluate(); console.log(JSON.stringify(results,null,2));
  for(const [name,r]of Object.entries(results))assert.equal(r.falseCandidates,0,name+' must not be treated as a screen tap');
  const raised=run(fixture('fan-rise'));
  assert.ok(raised.detector.baseDb>-55,'Noise floor must follow the persistent new fan level');
  // A real impact may ring. Strong synthetic damped resonances remain detectable
  // over a running fan, at several frequencies and loudnesses.
  for(const frequency of [420,1050,2100,3800]){
    const audio=fixture('fan-rise',41);
    for(const when of [6.0,7.3]){
      for(let i=0;i<2048;i++){
        const t=i/C.RATE;
        audio[Math.round(when*C.RATE)+i]+=.16*Math.exp(-t*68)*(Math.sin(2*Math.PI*frequency*t)+.2*Math.sin(2*Math.PI*frequency*1.8*t));
      }
    }
    assert.equal(run(audio).events.length,2,'Two impacts must still be detected over fan noise: '+frequency);
  }
  // A second, independent collection uses different random streams and PWM rates.
  for(const seed of [83,271,1193])for(const kind of ['fan-rise','fan-puffs','speech-like','noise-bursts','hum-on']){
    assert.equal(run(fixture(kind,seed)).events.length,0,'Held-out '+kind+' seed '+seed);
  }
  const motor=Float32Array.from({length:C.RATE*6},(_,i)=>.001*Math.sin(2*Math.PI*1000*i/C.RATE));
  for(let i=0;i<2048;i++){const t=i/C.RATE;motor[C.RATE*4+i]+=.008*Math.exp(-t*68)*Math.sin(2*Math.PI*1000*t);}
  const similar=run(motor,{thresholdDb:6});
  assert.equal(similar.events.length,0,'An impulse too similar to the learned motor spectrum is uncertain');
  assert.ok(similar.decisions.some(d=>d.lastReason==='Matches the learned room-noise spectrum'));
  console.log('PASS 5 development noise cases, 15 held-out noise cases, adaptive floor, 8 impacts over a fan, and learned motor-spectrum rejection.');
  console.log(JSON.stringify({noiseChecks:26,syntheticAudioOnly:true,realLaptopRecordingTested:false}));
}
module.exports={fixture,run,evaluate};
