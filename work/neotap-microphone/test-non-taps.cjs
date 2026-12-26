'use strict';
const assert=require('node:assert/strict');
const C=require('./core.js'),{fixture}=require('./test-app.cjs');
const {engine,profile,wave,samples}=require('./test-native.cjs');
let checks=0;
async function check(name,fn){await fn();checks++;console.log('PASS '+name);}
function rng(seed){let n=seed;return()=>{n=(Math.imul(n,1664525)+1013904223)>>>0;return n/4294967296;};}
function pop(variation=0,gain=1){
  return Float32Array.from({length:C.WINDOW},(_,i)=>{
    const t=(i-256)/C.RATE;if(t<0)return 0;
    return gain*.25*(Math.sin(2*Math.PI*175*(1+variation*.005)*t)*Math.exp(-t*150)+.25*Math.sin(2*Math.PI*1700*t)*Math.exp(-t*100));
  });
}
function keyboard(seed=1,gain=1){
  const random=rng(seed);
  return Float32Array.from({length:C.WINDOW},(_,i)=>{
    const t=(i-256)/C.RATE;if(t<0)return 0;
    return gain*.3*Math.exp(-t*100)*((random()-.5)+.35*Math.sin(2*Math.PI*5200*t));
  });
}
const ignored=[{kind:'mouth',x:C.features(pop())},{kind:'keyboard',x:C.features(keyboard(1))}];
const app='openApp:com.apple.AppStore';
const liveProfile=(extra={})=>profile({samples:[],trained:false,controlMode:'anywhere',actionsEnabled:true,ignoredSounds:ignored,
  applications:[{bundleIdentifier:'com.apple.AppStore',name:'App Store'}],
  anywhereMapping:{single:'none',double:'none',triple:app,quadruple:'none'},...extra});
function play(e,a,rest=.12){e.feed(a);e.silence(rest);}
async function startNativeTeaching(kind='mouth',p=profile({samples:[],trained:false,controlMode:'anywhere'})){
  const f=fixture({native:true});f.emitNative({type:'profile',profile:p});
  f.emitNative({type:'started',sampleRate:16000,live:false});f.emitNative({type:'baseline',base:-80});
  f.elements.get('ignoreKind').value=kind;await f.elements.get('ignoreKind').listeners.change();
  await f.click('recordNonTap');f.tick(1300);return f;
}
function capture(f,x){f.emitNative({type:'features',features:x});f.tick(1300);}
(async()=>{
  await check('mouth pops match at different loudnesses and slightly different resonance',()=>{
    const bank=new C.NonTapBank([ignored[0]]);
    for(const gain of [.3,.7,1.4])for(const variation of [-2,1,3])
      assert.equal(bank.match(C.features(pop(variation,gain)))?.kind,'mouth');
  });
  await check('independent keyboard bursts match a learned acoustic example',()=>{
    const bank=new C.NonTapBank([ignored[1]]);
    for(const seed of [2,3,19,271])assert.equal(bank.match(C.features(keyboard(seed,.6)))?.kind,'keyboard');
  });
  await check('a steady sound does not blacklist a sharp impact solely for sharing its pitch',()=>{
    const steady=C.features(Float32Array.from({length:C.WINDOW},(_,i)=>.02*Math.sin(2*Math.PI*1050*i/C.RATE)));
    const bank=new C.NonTapBank([{kind:'fan',x:steady}]);
    assert.ok(bank.match(steady));assert.equal(bank.match(C.features(wave(1050))),null);
  });
  await check('three similar mouth pops cannot launch the mapped triple-tap app',()=>{
    const e=engine(liveProfile());for(const v of [1,-2,2])play(e,pop(v,.8));e.silence(.8);
    assert.equal(e.requests().length,0);
    assert.ok(e.events.filter(x=>x.type==='detection'&&x.matchedNonTap==='mouth').length>=3);
    assert.equal(e.events.filter(x=>x.type==='gesture').length,0);
  });
  await check('three keyboard impacts are rejected without relying on OS keyboard-idle events',()=>{
    const e=engine(liveProfile());for(const seed of [2,3,19])play(e,keyboard(seed));e.silence(.8);
    assert.equal(e.requests().length,0);
    assert.ok(e.events.filter(x=>x.type==='detection'&&x.matchedNonTap==='keyboard').length>=3);
  });
  await check('saved legacy Other sounds are now applied in Anywhere as well',()=>{
    const e=engine(liveProfile({samples,trained:true,ignoredSounds:[]}));
    for(let i=0;i<3;i++)e.tap('noise',.12);e.silence(.8);
    assert.equal(e.requests().length,0);
    assert.ok(e.events.some(x=>x.type==='detection'&&x.matchedNonTap==='other'));
  });
  await check('three distinct screen-like impacts still launch the mapped app exactly once',()=>{
    const e=engine(liveProfile());for(let i=0;i<3;i++)e.tap('tl',.12);e.silence(.8);
    assert.deepEqual(e.requests().map(x=>x.action),[app]);
    assert.deepEqual(e.events.filter(x=>x.type==='gesture').map(x=>x.kind),['triple']);
  });
  await check('a saved non-tap cancels a pending sequence rather than joining taps across the noise',()=>{
    const e=engine(liveProfile({anywhereMapping:{single:'playPause',double:app}}));
    e.tap('tl',.12);play(e,pop(1));e.tap('tl',.8);
    assert.deepEqual(e.requests().map(x=>x.label),['single']);
    assert.ok(!e.requests().some(x=>x.action===app));
  });
  await check('steady fan examples can be collected during explicit teaching',()=>{
    const events=[],detector=new C.Detector(x=>events.push(x));
    detector.push(new Float32Array(C.RATE*3.3));
    detector.requireImpulse=false;detector.captureSteadyNoise=true;
    detector.push(Float32Array.from({length:C.RATE*3},(_,i)=>.01*Math.sin(2*Math.PI*180*i/C.RATE)));
    assert.ok(events.length>=2);assert.ok(events.every(x=>x.every(Number.isFinite)));
  });
  await check('native teaching accepts keyboard input intentionally while live input suppression stays separate',()=>{
    const e=engine(liveProfile());e.context.neoMode('ignore','noise');
    const feed=e.context.neoFeed;e.context.neoFeed=values=>feed(values,{key:.05,pointer:10});
    play(e,keyboard(2),1);
    assert.ok(e.events.some(x=>x.type==='features'));assert.equal(e.requests().length,0);
  });
  await check('non-tap teaching stays visible in both tap modes',async()=>{
    const f=fixture();
    for(const mode of ['anywhere','corners']){await f.setMode(mode);assert.equal(f.elements.get('nonTapPanel').hidden,false);}
  });
  await check('a repeating fan-like example cannot fill the teaching counter repeatedly',async()=>{
    const f=await startNativeTeaching('fan');
    for(let i=0;i<12;i++)capture(f,C.features(wave(180)));
    assert.match(f.elements.get('ignoredCount').textContent,/1 \/ 64/);
    assert.match(f.elements.get('ignoreStatus').textContent,/Already known/);
    assert.equal(f.elements.get('finishIgnoring').disabled,false);
  });
  await check('a fan already present during room measurement is teachable without filling the bank',async()=>{
    const f=fixture(),fan=seconds=>Float32Array.from({length:Math.round(C.RATE*seconds)},(_,i)=>.01*Math.sin(2*Math.PI*180*i/C.RATE));
    await f.setMode('anywhere');await f.click('startMic');f.feed(fan(3.3));
    await f.click('recordNonTap');f.tick(1300);f.feed(fan(12));
    assert.match(f.elements.get('ignoredCount').textContent,/1 \/ 64/);
    assert.match(f.elements.get('ignoreStatus').textContent,/Already known/);
    assert.equal(f.elements.get('finishIgnoring').disabled,false);
    await f.click('stopMic');
  });
  await check('more than eight different examples can be saved without ending teaching',async()=>{
    const f=await startNativeTeaching('other');
    for(const hz of [110,260,480,800,1400,2100,2900,3900,5100,6900])capture(f,C.features(wave(hz)));
    assert.match(f.elements.get('ignoredCount').textContent,/10 \/ 64/);
    assert.equal(f.elements.get('finishIgnoring').disabled,false);
    const saved=f.nativeMessages.filter(x=>x.type==='profile').at(-1).profile;
    assert.equal(saved.ignoredSounds.length,10);
  });
  await check('a full fan group leaves independent capacity for keyboard and mouth examples',async()=>{
    const fan={kind:'fan',x:C.features(wave(110))},f=fixture({native:true});
    f.emitNative({type:'profile',profile:profile({samples:[],trained:false,controlMode:'anywhere',ignoredSounds:Array.from({length:64},()=>fan)})});
    f.emitNative({type:'started',sampleRate:16000,live:false});f.emitNative({type:'baseline',base:-80});
    assert.equal(f.elements.get('recordNonTap').disabled,true);
    f.elements.get('ignoreKind').value='keyboard';await f.elements.get('ignoreKind').listeners.change();
    assert.equal(f.elements.get('recordNonTap').disabled,false);
    await f.click('recordNonTap');f.tick(1300);capture(f,C.features(keyboard(1)));
    const saved=f.nativeMessages.filter(x=>x.type==='profile').at(-1).profile;
    assert.equal(saved.ignoredSounds.length,65);
    assert.equal(saved.ignoredSounds.filter(x=>x.kind==='keyboard').length,1);
  });
  await check('ignored examples restore, clear and undo without erasing corners or app actions',async()=>{
    const f=fixture({native:true}),p=profile({ignoredSounds:ignored,ignoreKind:'mouth',anywhereMapping:{triple:app},
      applications:[{bundleIdentifier:'com.apple.AppStore',name:'App Store'}]});
    f.emitNative({type:'profile',profile:p});assert.match(f.elements.get('ignoredCount').textContent,/1 \/ 64/);
    await f.click('clearIgnoredGroup');
    let saved=f.nativeMessages.filter(x=>x.type==='profile').at(-1).profile;
    assert.equal(saved.ignoredSounds.length,1);assert.equal(saved.ignoredSounds[0].kind,'keyboard');
    assert.deepEqual(saved.samples,samples);assert.equal(saved.anywhereMapping.triple,app);
    await f.click('undoIgnored');saved=f.nativeMessages.filter(x=>x.type==='profile').at(-1).profile;
    assert.equal(saved.ignoredSounds.length,0);assert.equal(saved.samples.length,samples.length);
  });
  await check('keyboard activity can be taught through the settings UI',async()=>{
    const f=await startNativeTeaching('keyboard');f.keyActivity();capture(f,C.features(keyboard(1)));
    assert.match(f.elements.get('ignoredCount').textContent,/1 \/ 64/);
    assert.ok(f.nativeMessages.some(x=>x.type==='mode'&&x.mode==='ignore'&&x.label==='noise'));
  });
  await check('browser capture learns a non-tap and rejects its later variations during live recognition',async()=>{
    const f=fixture();await f.setMode('anywhere');await f.click('startMic');f.silence(3.3);
    await f.click('recordNonTap');f.tick(1300);f.sound(6000,0,1.2);
    assert.match(f.elements.get('ignoredCount').textContent,/1 \/ 64/);
    await f.click('finishIgnoring');await f.click('live');f.tick(1300);
    for(let i=0;i<3;i++)f.sound(6000,i*.3,.10);f.silence(1);
    const result=JSON.parse((await f.click('copyResults'),f.navigator.copied));
    assert.ok(Object.values(result.anywhereGestures).every(n=>n===0));
    f.sound(420,0,1);assert.equal(f.elements.get('liveResult').textContent,'Single tap');
    await f.click('stopMic');
  });
  await check('invalid or overfull ignored-sound data cannot silently replace the learned bank',()=>{
    for(const ignoredSounds of [[{kind:'unknown',x:Array(15).fill(0)}],[{kind:'fan',x:[NaN]}],
      Array.from({length:65},()=>({kind:'fan',x:Array(15).fill(0)}))])
      assert.throws(()=>engine(liveProfile({ignoredSounds})),/Invalid non-tap training/);
  });
  console.log(JSON.stringify({learnedNonTapChecks:checks,realMacRecordingTested:false,syntheticAudioAndProtocolTestsOnly:true}));
})().catch(error=>{console.error(error);process.exitCode=1;});
