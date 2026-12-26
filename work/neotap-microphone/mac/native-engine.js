/* Runs in a native JavaScriptCore context, independent of the settings window. */
(function (root) {
  'use strict';
  const C = root.NeoTapCore;
  const ACTIONS = ['none','desktopLeft','desktopRight','missionControl','playPause','volumeUp','volumeDown','mute'];
  const defaults = {tl:'desktopLeft',tr:'desktopRight',bl:'playPause',br:'missionControl'};
  const anywhereDefaults={single:'playPause',double:'missionControl',triple:'volumeDown',quadruple:'volumeUp'};
  let model = null, down = null, ticks = 0, mode = 'idle',modeLabel='tl',recentInput=null;
  let armed = false, doubleTap = true, pending = null, lastAction = -Infinity;
  let mapping = {...defaults};
  let appActions = new Set();
  const knownAction = action => ACTIONS.includes(action) || appActions.has(action);
  let controlMode='corners',anywhereMapping={...anywhereDefaults},clock=Date.now(),liveReadyAt=0,lastGestureAction=-Infinity;
  const emit = event => root.neoEmit(JSON.stringify(event));
  const gestures=new C.TapGestures(event=>{
    if(mode!=='live'||controlMode!=='anywhere'||clock<liveReadyAt)return;
    emit({type:'gesture',...event});
    const action=anywhereMapping[event.kind];
    if(!armed||action==='none'||!knownAction(action)||clock-lastGestureAction<250)return;
    lastGestureAction=clock;emit({type:'actionRequest',label:event.kind,action});
  },event=>{if(mode==='live'&&controlMode==='anywhere')emit({type:'gesturePending',...event});});
  const detector = new C.Detector(features => {
    const guess = model ? model.predict(features) : {label:null,reason:'Not trained'};
    emit({type:'features',features,guess});
    if(mode==='live'&&controlMode==='anywhere'){
      if(clock>=liveReadyAt)gestures.tap(clock);
      return;
    }
    if (mode !== 'live' || !armed || !guess.label || guess.label === 'noise') { pending = null; return; }
    const now = Date.now();
    if (now - lastAction < 900) return;
    if (doubleTap) {
      if (!pending || pending.label !== guess.label || now - pending.at > 1500) { pending={label:guess.label,at:now}; emit({type:'actionPending',label:guess.label}); return; }
      if (now - pending.at < 180) return;
    }
    pending = null;
    const action = mapping[guess.label];
    if (!knownAction(action) || action === 'none') return;
    lastAction = now;
    emit({type:'actionRequest',label:guess.label,action});
  },(level,threshold,progress) => {
    if (++ticks % 16 === 0) emit({type:'level',level,threshold,progress,noiseFloor:detector.baseDb});
  },base => emit({type:'baseline',base}),decision=>{
    if(!decision.accepted&&(decision.matchedNonTap||['Recent keyboard activity','Recent mouse click'].includes(decision.lastReason))){
      gestures.reset();pending=null;
    }
    emit({type:'detection',...decision});
  });
  detector.suppressCandidate=()=>{
    if(mode==='ignore'||(['train','trial'].includes(mode)&&modeLabel==='noise'))return null;
    if(recentInput?.key>=0&&recentInput.key<.35)return 'Recent keyboard activity';
    if(recentInput?.pointer>=0&&recentInput.pointer<.22)return 'Recent mouse click';
    return null;
  };

  root.neoConfigure = profile => {
    if (!profile || !Array.isArray(profile.samples) || profile.samples.length > 80 || !profile.samples.every(C.validSample)) throw new Error('Invalid saved training.');
    if (C.LABELS.some(k => profile.samples.filter(s => s.label === k).length > 16)) throw new Error('Too many examples.');
    const ignored=profile.ignoredSounds??[];
    if(!Array.isArray(ignored)||ignored.length>C.IGNORE_KINDS.length*C.MAX_IGNORED_PER_KIND||!ignored.every(C.validIgnoredSound)||
      C.IGNORE_KINDS.some(k=>ignored.filter(s=>s.kind===k).length>C.MAX_IGNORED_PER_KIND))throw new Error('Invalid non-tap training.');
    const value = Number(profile.threshold);
    if (!Number.isFinite(value) || value < 6 || value > 24) throw new Error('Invalid threshold.');
    const nextMode=profile.controlMode??'corners';
    const applications=profile.applications??[];
    if(!Array.isArray(applications)||applications.length>32)throw new Error('Invalid saved applications.');
    const nextAppActions=new Set();
    for(const app of applications){
      if(!app||typeof app.bundleIdentifier!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/.test(app.bundleIdentifier)||/[\u0000-\u0020\u007f]/.test(app.bundleIdentifier)||
        typeof app.name!=='string'||!app.name.length||app.name.length>120||/[\u0000-\u001f\u007f]/.test(app.name)||
        nextAppActions.has('openApp:'+app.bundleIdentifier))throw new Error('Invalid saved application.');
      nextAppActions.add('openApp:'+app.bundleIdentifier);
    }
    const nextKnownAction = action => ACTIONS.includes(action) || nextAppActions.has(action);
    if(!['corners','anywhere'].includes(nextMode))throw new Error('Unknown control mode.');
    const nextAnywhere={...anywhereDefaults};
    for(const kind of Object.keys(anywhereDefaults)){
      const action=profile.anywhereMapping?.[kind]??anywhereDefaults[kind];
      if(!nextKnownAction(action))throw new Error('Unknown gesture action.');
      nextAnywhere[kind]=action;
    }
    const next = {...defaults};
    for (const label of Object.keys(defaults)) {
      const choice = profile.mapping?.[label] ?? defaults[label];
      if (!nextKnownAction(choice)) throw new Error('Unknown action.');
      next[label] = choice;
    }
    model = profile.trained ? new C.Model(profile.samples) : null;
    mapping = next; appActions = nextAppActions; armed = profile.actionsEnabled === true;
    root.neoActions = [...ACTIONS,...appActions];
    controlMode=nextMode;anywhereMapping=nextAnywhere;gestures.reset();
    doubleTap = profile.doubleTap !== false;
    detector.thresholdDb = value; pending = null;
    detector.noiseBank=new C.NonTapBank([...ignored,...profile.samples.filter(s=>s.label==='noise').map(s=>({kind:'other',x:s.x}))]);
    return controlMode==='anywhere'||!!model;
  };
  root.neoMode = (next,label='tl') => {
    if (!['idle','train','trial','live','ignore'].includes(next)) throw new Error('Unknown listening mode.');
    if(!C.LABELS.includes(label))throw new Error('Unknown training sound.');
    mode = next;modeLabel=label; pending = null;detector.pending=null;
    gestures.reset();if(next==='live')liveReadyAt=clock+1200;
    // Training "Other sounds" needs speech/typing as negative examples.
    detector.requireImpulse = !(next==='ignore'||(['train','trial'].includes(next)&&label==='noise'));
    detector.captureSteadyNoise = next==='ignore';
    detector.cooldownSeconds = next === 'live' ? (controlMode==='anywhere' ? .12 : .20) : .52;
  };
  root.neoStart = (rate,timeMs) => {
    detector.reset(); pending = null; lastAction = -Infinity;
    clock=Number.isFinite(timeMs)?timeMs:Date.now();gestures.reset();lastGestureAction=-Infinity;
    mode='idle';modeLabel='tl';recentInput=null;detector.requireImpulse=true;detector.captureSteadyNoise=false;
    down = new C.Downsampler(rate,values => detector.push(values));
  };
  root.neoFeed = (values,activity) => {
    recentInput=activity||null;clock=Number.isFinite(activity?.timeMs)?activity.timeMs:Date.now();
    if(down){down.push(values);if(mode==='live'&&controlMode==='anywhere')gestures.flush(clock);}
  };
  root.neoQuiet = () => { detector.reset(); pending = null;gestures.reset(); };
  root.neoStop = () => {
    down = null; pending = null; mode = 'idle';gestures.reset();
    detector.ring.fill(0); detector.partial.fill(0); detector.pending = null;
  };
  root.neoActions = ACTIONS.slice();
})(globalThis);
