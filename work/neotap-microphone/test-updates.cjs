'use strict';
const assert=require('node:assert/strict');
const {fixture}=require('./test-app.cjs');
const {profile}=require('./test-native.cjs');
let checks=0;
async function check(name,run){await run();checks++;console.log('PASS '+name);}
const status=(overrides={})=>({type:'updateStatus',connected:true,canCheck:true,automatic:true,version:'0.11.0',message:'Updates connected.',...overrides});
const saved=()=>profile({
  actionsEnabled:true,controlMode:'anywhere',doubleTap:false,
  applications:[{bundleIdentifier:'com.apple.Safari',name:'Safari'}],
  mapping:{tl:'openApp:com.apple.Safari',tr:'desktopRight',bl:'playPause',br:'missionControl'},
  anywhereMapping:{single:'playPause',double:'missionControl',triple:'openApp:com.apple.Safari',quadruple:'none'},
  ignoredSounds:[{kind:'mouth',x:Array(15).fill(-0.5)}],ignoreKind:'mouth'});
(async()=>{
  await check('browser version keeps native update controls hidden',()=>{
    const f=fixture();assert.equal(f.elements.get('nativeUpdates').hidden,true);
    assert.equal(f.nativeMessages.length,0);
  });
  await check('native update actions wait for the native configuration',()=>{
    const f=fixture({native:true});assert.equal(f.elements.get('nativeUpdates').hidden,false);
    assert.equal(f.elements.get('checkUpdates').disabled,true);
    assert.equal(f.elements.get('automaticUpdates').disabled,true);
  });
  await check('missing host is reported without pretending the app is up to date',()=>{
    const f=fixture({native:true});f.emitNative(status({connected:false,canCheck:false,automatic:false,message:'Update downloads are not connected yet.'}));
    assert.equal(f.elements.get('checkUpdates').disabled,true);
    assert.equal(f.elements.get('automaticUpdates').disabled,true);
    assert.match(f.elements.get('updateStatus').textContent,/not connected/);
  });
  await check('connected updater displays the actual automatic preference',()=>{
    const f=fixture({native:true});f.emitNative(status({automatic:false}));
    assert.equal(f.elements.get('checkUpdates').disabled,false);
    assert.equal(f.elements.get('automaticUpdates').disabled,false);
    assert.equal(f.elements.get('automaticUpdates').checked,false);
    assert.equal(f.elements.get('installedVersion').textContent,'Installed version 0.11.0');
  });
  await check('a running check disables duplicate checks',()=>{
    const f=fixture({native:true});f.emitNative(status({canCheck:false}));
    assert.equal(f.elements.get('checkUpdates').disabled,true);
    assert.equal(f.elements.get('automaticUpdates').disabled,false);
  });
  await check('Check for Updates sends no profile overwrite or action changes',async()=>{
    const f=fixture({native:true});f.emitNative({type:'profile',profile:saved()});f.emitNative(status());
    const before=f.nativeMessages.length;await f.click('checkUpdates');
    assert.deepEqual(f.nativeMessages.slice(before),[{type:'checkUpdates'}]);
    assert.equal(f.mappings[0].value,'openApp:com.apple.Safari');
    assert.equal(f.gestureMappings[2].value,'openApp:com.apple.Safari');
    assert.equal(f.elements.get('enableActions').checked,true);
    assert.equal(f.elements.get('doubleTap').checked,false);
  });
  await check('turning automatic downloads off does not reset startup or app settings',async()=>{
    const f=fixture({native:true});f.emitNative({type:'profile',profile:saved()});f.emitNative(status());
    f.emitNative({type:'startupSettings',launchAtLogin:false,listenOnLaunch:true,loginState:'disabled'});
    const before=f.nativeMessages.length;f.elements.get('automaticUpdates').checked=false;
    await f.elements.get('automaticUpdates').listeners.change();
    assert.deepEqual(f.nativeMessages.slice(before),[{type:'automaticUpdates',enabled:false}]);
    assert.equal(f.elements.get('launchAtLogin').checked,false);
    assert.equal(f.elements.get('listenOnLaunch').checked,true);
    assert.equal(f.gestureMappings[2].value,'openApp:com.apple.Safari');
  });
  await check('opening backups sends only an explicit native folder request',async()=>{
    const f=fixture({native:true});const before=f.nativeMessages.length;await f.click('openUpdateBackups');
    assert.deepEqual(f.nativeMessages.slice(before),[{type:'openUpdateBackups'}]);
  });
  await check('failed update checks leave chosen app actions intact',()=>{
    const f=fixture({native:true});f.emitNative({type:'profile',profile:saved()});
    f.emitNative(status({message:'Could not complete the update check: offline'}));
    assert.match(f.elements.get('updateStatus').textContent,/offline/);
    assert.equal(f.gestureMappings[2].value,'openApp:com.apple.Safari');
    assert.equal(f.elements.get('enableActions').checked,true);
  });
  await check('profile settings still save after receiving updater messages',async()=>{
    const f=fixture({native:true});const p=saved();f.emitNative({type:'profile',profile:p});
    f.emitNative(status());const before=f.nativeMessages.length;
    await f.elements.get('enableActions').listeners.change();
    const stored=f.nativeMessages.slice(before).find(e=>e.type==='profile').profile;
    assert.deepEqual(stored.mapping,p.mapping);assert.deepEqual(stored.anywhereMapping,p.anywhereMapping);
    assert.deepEqual(stored.ignoredSounds,p.ignoredSounds);
    assert.ok(f.gestureMappings[2].children.some(option=>option.value==='openApp:com.apple.Safari'));
    assert.equal(stored.controlMode,'anywhere');assert.equal(stored.samples.length,p.samples.length);
  });
  console.log(JSON.stringify({updateUIProtocolChecks:checks,actualMacUpdateInstallTested:false}));
})().catch(error=>{console.error(error);process.exitCode=1;});
