'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const C=require('./core.js');
const {fixture}=require('./test-app.cjs');
const source=fs.readFileSync(path.join(__dirname,'mac/native-engine.js'),'utf8');
const frequency={tl:420,tr:1050,bl:2100,br:3800,noise:6000};
function wave(f,variation=0) {
  return Float32Array.from({length:2048},(_,i)=>{
    const t=(i-256)/16000;if(t<0)return 0;
    return 0.2*Math.exp(-t*68)*(Math.sin(2*Math.PI*f*(1+variation*0.002)*t)+0.2*Math.sin(2*Math.PI*f*1.8*t));
  });
}
const samples=C.LABELS.flatMap(label=>Array.from({length:8},(_,i)=>({label,x:C.features(wave(frequency[label],i-3.5))})));
function profile(overrides={}) {return {samples,trained:true,threshold:16,actionsEnabled:false,doubleTap:true,mapping:{tl:'desktopLeft',tr:'desktopRight',bl:'playPause',br:'missionControl'},...overrides};}
function engine(p=profile()) {
  let now=10000;const events=[];
  const context={NeoTapCore:C,neoEmit:json=>events.push(JSON.parse(json)),Date:{now:()=>now},console};
  vm.createContext(context);vm.runInContext(source,context);
  context.neoConfigure(p);context.neoStart(16000);context.neoMode('live');
  function feed(a){for(let i=0;i<a.length;i+=128){now+=8;context.neoFeed(a.subarray(i,i+128));}}
  const silence=seconds=>feed(new Float32Array(Math.round(seconds*16000)));
  function tap(label,rest=0.35){feed(wave(frequency[label],0.4));silence(rest);}
  silence(3.3);
  return {context,events,tap,silence,feed,requests:()=>events.filter(e=>e.type==='actionRequest')};
}
let checks=0;
async function check(name,fn){await fn();checks++;console.log('PASS '+name);}
if(require.main===module)(async()=>{
  await check('Mac actions default to disabled even for recognized matching taps',()=>{
    const e=engine();e.tap('tl');e.tap('tl');assert.equal(e.requests().length,0);
  });
  await check('two matching taps request only the mapped Mac action',()=>{
    const e=engine(profile({actionsEnabled:true}));e.tap('tl');assert.equal(e.requests().length,0);
    e.tap('tl');assert.equal(e.requests().length,1);assert.equal(e.requests()[0].action,'desktopLeft');
  });
  await check('different corners and recognized negative sounds do not complete a double tap',()=>{
    const e=engine(profile({actionsEnabled:true}));e.tap('tl');e.tap('tr');e.tap('noise');assert.equal(e.requests().length,0);
  });
  await check('training modes and stopped audio cannot request Mac actions',()=>{
    const e=engine(profile({actionsEnabled:true,doubleTap:false}));e.context.neoMode('train');e.tap('tl');e.tap('tl');assert.equal(e.requests().length,0);
    e.context.neoStop();const before=e.events.length;e.tap('tl');assert.equal(e.events.length,before);
  });
  await check('sustained sound is rejected by live impulse/decay filtering',()=>{
    const e=engine(profile({actionsEnabled:true,doubleTap:false}));
    const sound=Float32Array.from({length:16000},(_,i)=>0.1*Math.sin(2*Math.PI*800*i/16000));
    e.feed(sound);e.silence(1);assert.equal(e.requests().length,0);
    assert.equal(e.events.filter(x=>x.type==='features').length,0);
  });
  await check('single-tap mode works only when explicitly selected and respects cooldown',()=>{
    const e=engine(profile({actionsEnabled:true,doubleTap:false}));e.tap('br',0.15);assert.equal(e.requests().length,1);
    e.tap('br',0.15);assert.equal(e.requests().length,1);
    e.silence(1);e.tap('br');assert.equal(e.requests().length,2);
    assert.equal(e.requests()[0].action,'missionControl');
  });
  await check('unlisted action names and malformed saved data are refused',()=>{
    assert.throws(()=>engine(profile({mapping:{tl:'runShellCommand'}})),/Unknown action/);
    assert.throws(()=>engine(profile({threshold:NaN})),/Invalid threshold/);
    assert.throws(()=>engine(profile({samples:[{label:'tl',x:[NaN]}]})),/Invalid saved/);
  });
  await check('native window delegates capture to the app and keeps live capture when hidden',async()=>{
    const f=fixture({native:true});
    f.emitNative({type:'profile',profile:profile()});
    await f.click('startMic');assert.ok(f.nativeMessages.some(x=>x.type==='start'));assert.equal(f.streamCount(),0);
    f.emitNative({type:'started',sampleRate:48000,live:true});f.emitNative({type:'baseline',base:-70});
    const before=f.nativeMessages.filter(x=>x.type==='stop').length;
    f.document.hidden=true;f.documentEvents.get('visibilitychange')();
    assert.equal(f.nativeMessages.filter(x=>x.type==='stop').length,before);
    await f.click('stopMic');assert.equal(f.nativeMessages.filter(x=>x.type==='stop').length,before+1);
  });
  await check('native startup acknowledges a restored profile before listening state can be restored',()=>{
    const f=fixture({native:true});assert.equal(f.nativeMessages.at(-1).type,'ready');
    assert.ok(!f.nativeMessages.some(x=>x.type==='profileReady'||x.type==='start'));
    f.emitNative({type:'profile',profile:profile({controlMode:'anywhere'})});
    assert.equal(f.nativeMessages.at(-1).type,'profileReady');
    assert.equal(f.elements.get('tapMode').value,'anywhere');
    f.emitNative({type:'started',sampleRate:48000,live:true});
    f.emitNative({type:'baseline',base:-70});
    assert.equal(f.elements.get('micBadgeText').textContent,'Microphone on');
    assert.equal(f.elements.get('pauseLive').disabled,false);
    assert.equal(f.elements.get('live').disabled,true);
    f.emitNative({type:'gesture',kind:'triple',count:3});
    assert.equal(f.elements.get('liveResult').textContent,'Triple tap');
    assert.equal(f.streamCount(),0,'The settings page must never open a second microphone');
  });
  await check('startup settings show pending macOS approval and the normal Login Items route',async()=>{
    const f=fixture({native:true});assert.equal(f.elements.get('nativeStartup').hidden,false);
    f.emitNative({type:'startupSettings',launchAtLogin:true,listenOnLaunch:true,loginState:'requiresApproval',message:'macOS needs your approval in Login Items.'});
    assert.equal(f.elements.get('launchAtLogin').checked,true);
    assert.equal(f.elements.get('listenOnLaunch').checked,true);
    assert.match(f.elements.get('startupStatus').textContent,/needs your approval/);
    assert.equal(f.elements.get('openLoginSettings').hidden,false);
    await f.click('openLoginSettings');assert.equal(f.nativeMessages.at(-1).type,'loginSettings');
    f.emitNative({type:'startupSettings',launchAtLogin:true,listenOnLaunch:true,loginState:'enabled',message:'NeoTap is enabled in macOS Login Items.'});
    assert.equal(f.elements.get('openLoginSettings').hidden,true);
    f.emitNative({type:'startupSettings',launchAtLogin:false,listenOnLaunch:true,loginState:'error',message:'Could not update Open at login. Check Login Items settings.'});
    assert.equal(f.elements.get('launchAtLogin').checked,false);
    assert.equal(f.elements.get('openLoginSettings').hidden,false);
    assert.match(f.elements.get('startupStatus').textContent,/Could not update/);
  });
  await check('turning off startup choices sends explicit booleans without changing gesture profiles',async()=>{
    const f=fixture({native:true});
    f.emitNative({type:'profile',profile:profile({controlMode:'anywhere'})});
    for(const name of ['launchAtLogin','listenOnLaunch']){
      const field=f.elements.get(name);field.checked=false;await field.listeners.change();
      assert.deepEqual(f.nativeMessages.at(-1),{type:'startupSetting',name,enabled:false});
    }
    assert.equal(f.nativeMessages.filter(x=>x.type==='profile').length,0);
    f.emitNative({type:'startupSettings',launchAtLogin:false,listenOnLaunch:false,loginState:'disabled',message:'Open at login is off.'});
    assert.equal(f.elements.get('launchAtLogin').checked,false);
    assert.equal(f.elements.get('listenOnLaunch').checked,false);
  });
  await check('automatic listening still exposes Stop and respects a paused microphone',async()=>{
    const f=fixture({native:true});f.emitNative({type:'profile',profile:profile({controlMode:'anywhere'})});
    f.emitNative({type:'started',sampleRate:48000,live:true});f.emitNative({type:'baseline',base:-70});
    await f.click('stopMic');assert.equal(f.nativeMessages.filter(x=>x.type==='stop').length,1);
    f.emitNative({type:'stopped',message:'Microphone paused.'});
    assert.equal(f.elements.get('micBadgeText').textContent,'Microphone off');
    assert.equal(f.elements.get('startMic').disabled,false);
    assert.equal(f.elements.get('pauseLive').disabled,true);
    assert.equal(f.nativeMessages.filter(x=>x.type==='start').length,0);
    const browser=fixture();assert.equal(browser.elements.get('nativeStartup').hidden,true);
  });
  await check('native training autosaves filtered numeric examples without Keep and supports Undo',async()=>{
    const f=fixture({native:true});f.emitNative({type:'profile',profile:profile({samples:[],trained:false})});
    f.emitNative({type:'started',sampleRate:48000,live:false});f.emitNative({type:'baseline',base:-70});f.tick(1000);
    await f.click('record');f.tick(1300);f.emitNative({type:'features',features:samples[0].x});
    assert.match(f.elements.get('count-tl').textContent,/1 \/ 8/);
    f.emitNative({type:'features',features:samples[0].x});
    assert.match(f.elements.get('count-tl').textContent,/1 \/ 8/,'Immediate duplicate callbacks must not save twice');
    f.tick(1000);f.emitNative({type:'features',features:samples[0].x});
    assert.match(f.elements.get('count-tl').textContent,/2 \/ 8/);
    await f.click('undoLast');assert.match(f.elements.get('count-tl').textContent,/1 \/ 8/);
    assert.equal(f.elements.has('keepSound'),false);
    const saved=f.nativeMessages.filter(x=>x.type==='profile').at(-1).profile;
    assert.equal(saved.samples.length,1);assert.equal(saved.samples[0].x.length,15);assert.equal(saved.trained,false);
  });
  await check('manual action testing sends a named request without starting a microphone',async()=>{
    const f=fixture({native:true});await f.click('testMacAction');
    assert.ok(f.nativeMessages.some(x=>x.type==='testAction'&&x.action==='missionControl'));
    assert.equal(f.streamCount(),0);assert.ok(!f.nativeMessages.some(x=>x.type==='start'));
  });
  await check('native corner training uses the same room-noise rejection as live detection',()=>{
    const {fixture:noiseFixture}=require('./test-noise.cjs');
    const e=engine();e.context.neoMode('train','tl');
    e.feed(noiseFixture('fan-puffs').subarray(Math.round(3.3*C.RATE)));
    assert.equal(e.events.filter(x=>x.type==='features').length,0);
    assert.ok(e.events.some(x=>x.type==='detection'&&!x.accepted));
  });
  await check('native negative training still captures ordinary sounds intentionally',()=>{
    const e=engine();e.context.neoMode('train','noise');
    e.feed(Float32Array.from({length:8000},(_,i)=>.08*Math.sin(2*Math.PI*300*i/16000)));e.silence(.2);
    assert.ok(e.events.some(x=>x.type==='features'));
    assert.equal(e.requests().length,0);
  });
  await check('recent keyboard activity blocks native candidates, not just outgoing actions',()=>{
    const e=engine(profile({actionsEnabled:true,doubleTap:false}));
    const original=e.context.neoFeed;
    e.context.neoFeed=values=>original(values,{key:.1,pointer:10});
    e.tap('tl');assert.equal(e.requests().length,0);
    assert.equal(e.events.filter(x=>x.type==='features').length,0);
    assert.ok(e.events.some(x=>x.type==='detection'&&x.lastReason==='Recent keyboard activity'));
  });
  await check('Anywhere single taps request their action with no corner calibration',()=>{
    const e=engine(profile({samples:[],trained:false,controlMode:'anywhere',actionsEnabled:true}));
    e.tap('tl',.1);assert.equal(e.requests().length,0);e.silence(.7);
    assert.equal(e.requests().length,1);assert.equal(e.requests()[0].label,'single');
    assert.equal(e.requests()[0].action,'playPause');
  });
  await check('Anywhere double taps can sound different and request only the double action',()=>{
    const e=engine(profile({samples:[],trained:false,controlMode:'anywhere',actionsEnabled:true}));
    e.tap('tl',.12);e.tap('br',.7);e.silence(.7);
    assert.deepEqual(e.requests().map(x=>x.label),['double']);
    assert.equal(e.requests()[0].action,'missionControl');
    assert.equal(e.events.filter(x=>x.type==='gesture'&&x.kind==='single').length,0);
  });
  await check('Anywhere triple taps wait for silence and request only their mapped action',()=>{
    const e=engine(profile({samples:[],trained:false,controlMode:'anywhere',actionsEnabled:true}));
    for(const label of ['tl','tr','bl'])e.tap(label,.12);
    assert.equal(e.requests().length,0);
    assert.equal(e.events.filter(x=>x.type==='gesturePending').at(-1).count,3);
    e.silence(.7);
    assert.deepEqual(e.requests().map(x=>[x.label,x.action]),[['triple','volumeDown']]);
    assert.deepEqual(e.events.filter(x=>x.type==='gesture').map(x=>x.kind),['triple']);
  });
  await check('Anywhere quadruple taps request one action before any quiet timeout',()=>{
    const e=engine(profile({samples:[],trained:false,controlMode:'anywhere',actionsEnabled:true}));
    for(const label of ['tl','tr','bl'])e.tap(label,.12);
    assert.equal(e.requests().length,0);e.tap('br',.1);
    assert.deepEqual(e.requests().map(x=>[x.label,x.action]),[['quadruple','volumeUp']]);
    e.silence(1);assert.deepEqual(e.events.filter(x=>x.type==='gesture').map(x=>x.kind),['quadruple']);
  });
  await check('longer gestures respect disabled Mac actions and individual Do nothing mappings',()=>{
    for(const count of [3,4])for(const disabled of [true,false]){
      const e=engine(profile({samples:[],trained:false,controlMode:'anywhere',actionsEnabled:!disabled,
        anywhereMapping:disabled?{}:{triple:'none',quadruple:'none'}}));
      for(let i=0;i<count;i++)e.tap('tl',.12);e.silence(.7);
      assert.equal(e.events.filter(x=>x.type==='gesture').length,1);assert.equal(e.requests().length,0);
    }
  });
  await check('native settings preserve old mappings and save new gesture choices without losing corners',async()=>{
    const f=fixture({native:true});
    f.emitNative({type:'profile',profile:profile({controlMode:'anywhere',anywhereMapping:{single:'mute',double:'none'}})});
    const fields=Object.fromEntries(f.gestureMappings.map(e=>[e.dataset.gestureFor,e]));
    assert.equal(fields.single.value,'mute');assert.equal(fields.double.value,'none');
    assert.equal(fields.triple.value,'volumeDown');assert.equal(fields.quadruple.value,'volumeUp');
    fields.triple.value='desktopLeft';await fields.triple.listeners.change();
    fields.quadruple.value='mute';await fields.quadruple.listeners.change();
    const saved=f.nativeMessages.filter(x=>x.type==='profile').at(-1).profile;
    assert.deepEqual(saved.anywhereMapping,{single:'mute',double:'none',triple:'desktopLeft',quadruple:'mute'});
    assert.deepEqual(saved.samples,samples);assert.equal(saved.trained,true);
  });
  await check('stopping native audio cancels every unfinished anywhere action',()=>{
    for(const count of [1,2,3]){
      const e=engine(profile({samples:[],trained:false,controlMode:'anywhere',actionsEnabled:true}));
      for(let i=0;i<count;i++)e.tap('tl',.12);
      e.context.neoStop();e.silence(1);assert.equal(e.requests().length,0);
    }
  });
  await check('Anywhere mode refuses unknown actions and retains the fan-noise filter',()=>{
    assert.throws(()=>engine(profile({controlMode:'anywhere',anywhereMapping:{single:'runShell'}})),/Unknown gesture action/);
    const {fixture:noiseFixture}=require('./test-noise.cjs');
    const e=engine(profile({samples:[],trained:false,controlMode:'anywhere',actionsEnabled:true}));
    e.feed(noiseFixture('fan-puffs'));e.silence(1);assert.equal(e.requests().length,0);
  });
  await check('chosen apps appear in every action menu and restore without duplicate options',()=>{
    const f=fixture({native:true}),applications=[{bundleIdentifier:'com.apple.Safari',name:'Safari'}];
    const p=profile({applications,mapping:{tl:'openApp:com.apple.Safari',tr:'desktopRight',bl:'playPause',br:'missionControl'},
      anywhereMapping:{single:'openApp:com.apple.Safari'}});
    f.emitNative({type:'profile',profile:p});f.emitNative({type:'profile',profile:p});
    for(const field of [...f.mappings,...f.gestureMappings,f.elements.get('testAction')]){
      const options=field.children.filter(x=>x.dataset.application);
      assert.equal(options.length,1);assert.equal(options[0].textContent,'Open Safari');
      assert.equal(options[0].value,'openApp:com.apple.Safari');
    }
    assert.equal(f.mappings[0].value,'openApp:com.apple.Safari');
    assert.equal(f.gestureMappings[0].value,'openApp:com.apple.Safari');
  });
  await check('app picker requests identify their binding and cancellation preserves the old action',async()=>{
    const f=fixture({native:true});f.emitNative({type:'profile',profile:profile()});
    for(const [field,scope,label] of [[f.mappings[0],'corner','tl'],[f.gestureMappings[2],'gesture','triple'],[f.elements.get('testAction'),'test','manual']]){
      const previous=field.value;field.value='chooseApp';await field.listeners.change();
      assert.equal(field.value,previous);
      assert.deepEqual(f.nativeMessages.at(-1),{type:'chooseApplication',scope,label});
      f.emitNative({type:'applicationChoiceCancelled'});assert.equal(field.value,previous);
    }
    assert.equal(f.nativeMessages.filter(x=>x.type==='profile').length,0);
  });
  await check('picked app can be tested explicitly and saved as a gesture action',async()=>{
    const f=fixture({native:true}),action='openApp:com.apple.Notes';
    const applications=[{bundleIdentifier:'com.apple.Notes',name:'Notes'}];
    f.emitNative({type:'profile',profile:profile({applications,anywhereMapping:{triple:action}})});
    f.emitNative({type:'applicationChosen',scope:'test',label:'manual',action,name:'Notes'});
    await f.click('testMacAction');assert.deepEqual(f.nativeMessages.at(-1),{type:'testAction',action});
    const single=f.gestureMappings[0];single.value=action;await single.listeners.change();
    const saved=f.nativeMessages.filter(x=>x.type==='profile').at(-1).profile;
    assert.equal(saved.anywhereMapping.single,action);assert.equal(saved.anywhereMapping.triple,action);
    assert.equal(saved.samples.length,samples.length);
  });
  await check('each Anywhere gesture can request only a selected app, once per sequence',()=>{
    for(const count of [1,2,3,4]){
      const kind=['single','double','triple','quadruple'][count-1],action='openApp:com.apple.Safari';
      const e=engine(profile({samples:[],trained:false,controlMode:'anywhere',actionsEnabled:true,
        applications:[{bundleIdentifier:'com.apple.Safari',name:'Safari'}],anywhereMapping:{[kind]:action}}));
      for(let i=0;i<count;i++)e.tap('tr',.12);e.silence(.7);
      assert.deepEqual(e.requests().map(x=>[x.label,x.action]),[[kind,action]]);
    }
  });
  await check('corner app actions retain matching-tap and actions-enabled requirements',()=>{
    for(const armed of [true,false]){
      const action='openApp:com.apple.Notes';
      const e=engine(profile({actionsEnabled:armed,applications:[{bundleIdentifier:'com.apple.Notes',name:'Notes'}],mapping:{tl:action}}));
      e.tap('tl');assert.equal(e.requests().length,0);e.tap('tl');
      assert.equal(e.requests().length,armed?1:0);
      if(armed)assert.equal(e.requests()[0].action,action);
    }
  });
  await check('unselected apps, picker placeholders, URLs and malformed saved apps are rejected',()=>{
    for(const action of ['openApp:com.example.unselected','openApp:https://example.com','chooseApp'])
      assert.throws(()=>engine(profile({anywhereMapping:{single:action}})),/Unknown gesture action/);
    for(const applications of [[{bundleIdentifier:'https://example.com',name:'Bad'}],
      [{bundleIdentifier:'com.example.bad\n',name:'Bad'}],
      [{bundleIdentifier:'com.example.a',name:'A'},{bundleIdentifier:'com.example.a',name:'A'}]])
      assert.throws(()=>engine(profile({applications})),/Invalid saved application/);
  });
  console.log(JSON.stringify({nativeProtocolChecks:checks,macOSBinaryCompiled:false,realMacActionDeliveryTested:false}));
})().catch(error=>{console.error(error);process.exitCode=1;});
module.exports={engine,profile,wave,samples};
