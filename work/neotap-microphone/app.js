(function () {
  'use strict';
  const C = window.NeoTapCore;
  const $ = id => document.getElementById(id);
  const nativeHandler = window.webkit?.messageHandlers?.neo || null;
  const nativeApp = !!nativeHandler;
  const sendNative = message => { if (nativeHandler) nativeHandler.postMessage(message); };
  const names = {tl:'Top left', tr:'Top right', bl:'Bottom left', br:'Bottom right', noise:'Other sounds'};
  const gestureNames={single:'Single tap',double:'Double tap',triple:'Triple tap',quadruple:'Quadruple tap'};
  const gestureDefaults={single:'playPause',double:'missionControl',triple:'volumeDown',quadruple:'volumeUp'};
  function actionSelects(){return [...document.querySelectorAll('[data-action-for]'),...document.querySelectorAll('[data-gesture-for]'),$('testAction')];}
  function applicationOptions(applications){
    for(const select of actionSelects()){
      const previous=select.value;
      for(const option of select.querySelectorAll('option[data-application]'))option.remove();
      for(const app of applications){
        const option=document.createElement('option');option.value='openApp:'+app.bundleIdentifier;
        option.dataset.application=app.bundleIdentifier;option.textContent='Open '+app.name;select.append(option);
      }
      select.value=previous;
    }
  }
  function bindActionSelect(select,scope,label){
    select.dataset.lastAction=select.value||'none';
    select.addEventListener('change',()=>{
      if(select.value==='chooseApp'){
        select.value=select.dataset.lastAction||'none';
        sendNative({type:'chooseApplication',scope,label});return;
      }
      select.dataset.lastAction=select.value;
      if(scope!=='test')saveNativeProfile();
    });
  }
  const state = {
    selected:'tl', samples:[], model:null, check:null, test:null, mode:'idle',controlMode:'corners',
    ready:false, pending:false, token:0, armAt:0, lastKey:0, lastPointer:-Infinity, detection:null, stream:null,
    context:null, source:null, filter:null, processor:null, silent:null, detector:null,
    armTimer:null, flashTimer:null, lastLevel:0, audioSettings:null, captureKind:null,
    nativeProfileReady:false, lastNativeMode:null, nativeActionCount:0, accessibility:false,
    gestureTimer:null,gestures:null,gestureCounts:{single:0,double:0,triple:0,quadruple:0},
    ignoredSounds:[],ignoreKind:'fan',noiseBank:new C.NonTapBank()
  };
  const ignoreNames={fan:'Fan / background',keyboard:'Keyboard / mouse',mouth:'Mouth pops / speech',other:'Other noises'};
  function refreshNoiseBank(){
    state.noiseBank=new C.NonTapBank([...state.ignoredSounds,...state.samples.filter(s=>s.label==='noise').map(s=>({kind:'other',x:s.x}))]);
    if(state.detector&&!nativeApp)state.detector.noiseBank=state.noiseBank;
  }
  const counts = () => Object.fromEntries(C.LABELS.map(k => [k,state.samples.filter(s => s.label === k).length]));
  const enough = () => C.LABELS.every(k => counts()[k] >= 8);
  const text = (id, value) => { $(id).textContent = value; };
  function clearTimers() { clearTimeout(state.armTimer); state.armTimer = null; }
  function resetGestures(){clearTimeout(state.gestureTimer);state.gestureTimer=null;state.gestures?.reset();}
  function showGesture(event){
    if(state.mode!=='live'||state.controlMode!=='anywhere'||!Object.hasOwn(gestureNames,event.kind))return;
    clearTimeout(state.gestureTimer);state.gestureTimer=null;
    state.gestureCounts[event.kind]++;
    text('liveResult',gestureNames[event.kind]);
    text('liveReason',nativeApp?'Recognized anywhere. Mac actions follow your settings.':'Recognized anywhere. This browser page provides feedback only.');
    clearTimeout(state.flashTimer);$('anywhereDot').classList.toggle('active',true);
    state.flashTimer=setTimeout(()=>$('anywhereDot').classList.remove('active'),700);
    updateSummary();
  }
  function gesturePending(event){
    if(state.mode!=='live'||state.controlMode!=='anywhere')return;
    text('liveResult',({1:'One tap…',2:'Two taps…',3:'Three taps…'})[event?.count]||'One tap…');
    text('liveReason','Waiting half a second for another tap. Four taps finish immediately.');
    if(nativeApp)return;
    clearTimeout(state.gestureTimer);
    state.gestureTimer=setTimeout(()=>{state.gestureTimer=null;state.gestures.flush(performance.now());},
      Math.max(0,state.gestures.deadline-performance.now())+1);
  }
  state.gestures=new C.TapGestures(showGesture,gesturePending);
  function modeUI(){
    const anywhere=state.controlMode==='anywhere';
    $('tapMode').value=state.controlMode;
    $('cornerTeachPanel').hidden=anywhere;$('cornerTestPanel').hidden=anywhere;
    $('anywhereHelp').hidden=!anywhere;$('cornerMappings').hidden=anywhere;
    $('anywhereMappings').hidden=!anywhere;$('cornerDoubleTapRow').hidden=anywhere;
    for(const dot of document.querySelectorAll('[data-dot]'))dot.hidden=anywhere;
    $('anywhereDot').hidden=!anywhere;
    $('screenCaption').style.top=anywhere?'18%':'45%';
    text('liveHeading',anywhere?'3. Try live feedback':'4. Try live feedback');
    text('actionsHelp',anywhere?'Choose separate actions for single, double, triple and quadruple taps anywhere. Desktop actions still need two Spaces.':'Choose an action for each corner. Desktop switching needs at least two Spaces and the standard Control + arrow shortcuts.');
    text('liveHelp',anywhere?'Tap anywhere 1–4 times, about 0.2–0.5 seconds apart. One, two or three taps finish after a half-second pause; four finish immediately. Each sequence produces one result.':'Shows accepted corner taps. Unfamiliar or ambiguous sounds are ignored.');
  }
  function controls() {
    modeUI();
    const n = counts();
    const capturing = state.mode === 'train' || state.mode === 'trial' || state.mode === 'ignore';
    const ignoredCount=state.ignoredSounds.filter(s=>s.kind===state.ignoreKind).length;
    $('ignoreKind').value=state.ignoreKind;
    text('ignoredCount',ignoredCount+' / '+C.MAX_IGNORED_PER_KIND+' different examples in this group · '+state.ignoredSounds.length+' saved overall');
    $('recordNonTap').disabled=!state.ready||capturing||ignoredCount>=C.MAX_IGNORED_PER_KIND;
    $('finishIgnoring').disabled=state.mode!=='ignore';
    $('clearIgnoredGroup').disabled=capturing||!ignoredCount;
    $('undoIgnored').disabled=!state.ignoredSounds.length||['train','trial','live'].includes(state.mode);
    $('startMic').disabled = !!state.stream || state.pending;
    $('stopMic').disabled = !state.stream && !state.pending;
    $('quietAgain').disabled = !state.ready || capturing;
    for (const button of document.querySelectorAll('[data-label]')) {
      button.disabled = !state.ready || capturing;
      button.setAttribute('aria-pressed', String(button.dataset.label === state.selected));
      const key = button.dataset.label;
      text('count-' + key, n[key] + ' / 8 saved examples');
    }
    text('record', 'Record ' + names[state.selected].toLowerCase());
    $('record').disabled = !state.ready || capturing || n[state.selected] >= 8;
    $('cancel').disabled = !capturing;
    $('resetLabel').disabled = !state.ready || capturing || !n[state.selected];
    $('clearAll').disabled = capturing || !state.samples.length;
    $('undoLast').disabled = !state.samples.length || state.mode==='trial' || state.mode==='live';
    $('buildModel').disabled = !enough() || capturing;
    $('startTest').disabled = !state.model || !state.ready || capturing;
    $('nextTrial').disabled = !state.test || state.test.index >= state.test.queue.length || !state.ready || capturing;
    $('live').disabled = (state.controlMode==='corners'&&!state.model) || !state.ready || capturing || state.mode === 'live';
    $('pauseLive').disabled = state.mode !== 'live';
    $('trainingProgress').style.width = Math.min(100,state.samples.length / 40 * 100) + '%';
    $('micBadge').classList.toggle('on', !!state.stream);
    text('micBadgeText', state.pending ? 'Waiting for permission' : state.stream ? 'Microphone on' : 'Microphone off');
    const expectedLabel=state.mode==='ignore'?'noise':state.mode==='trial'?state.test?.queue[state.test.index]:state.selected;
    const otherExample=state.mode==='ignore'||(['train','trial'].includes(state.mode) && expectedLabel==='noise');
    if (!nativeApp && state.detector) {
      if(state.detector.requireImpulse===otherExample)state.detector.pending=null;
      state.detector.requireImpulse=!otherExample;
      state.detector.captureSteadyNoise=state.mode==='ignore';
      state.detector.cooldownSeconds=state.controlMode==='anywhere'&&state.mode==='live' ? 0.12 : 0.52;
    }
    const nativeMode=state.mode+':'+expectedLabel;
    if (nativeApp && state.lastNativeMode !== nativeMode) {
      const mode = state.mode;
      state.lastNativeMode = nativeMode; sendNative({type:'mode',mode,label:expectedLabel||'tl'});
    }
  }
  function cancelCapture(message) {
    clearTimers();resetGestures(); state.mode = 'idle'; state.armAt = Infinity;
    if (message) text('trainingStatus',message);
    controls();
  }
  function invalidate() {
    state.model = null; state.check = null; state.test = null;
    $('testPrompt').hidden = true; $('testResults').replaceChildren();
    text('testStatus','Check your training to unlock this test.');
    text('testConclusion','A training score alone cannot show whether this works on your Mac.');
    text('practiceResult',enough() ? 'Ready for the training check.' : 'All four corners and Other sounds need eight examples each.');
    text('liveResult','Not trained'); text('liveReason','No sounds are being classified.');
    for (const dot of document.querySelectorAll('[data-dot]')) dot.classList.remove('active');
  }
  function onLevel(level, threshold, progress) {
    const now = performance.now();
    if (now - state.lastLevel < 90) return;
    state.lastLevel = now;
    $('levelFill').style.width = Math.min(100,Math.max(0,(level + 90) / 80 * 100)) + '%';
    $('thresholdMark').style.left = Math.min(100,Math.max(0,(threshold + 90) / 80 * 100)) + '%';
    text('levelLabel', Math.round(level) + ' dBFS · trigger ' + Math.round(threshold) + ' dBFS');
    if (state.detector?.calibrating) text('micStatus','Measuring room noise… ' + Math.min(3,Math.floor(progress * 3)) + ' / 3 seconds. Stay quiet.');
  }
  function onBaseline(base) {
    state.ready = true; state.armAt = performance.now() + 600;
    text('micStatus','Room measured. Ready for gentle taps.' + (base > -30 ? ' This room is fairly loud; a quieter room may help.' : ''));
    text('trainingStatus',state.samples.length ? 'Training is still here. Continue or redo a corner.' : 'Choose a corner, then click Record.');
    text('noiseStatus','Noise guard active. Background levels and their sound pattern keep adapting.');
    controls();
  }
  function suppressInputNoise() {
    const label=state.mode==='trial'?state.test?.queue[state.test.index]:state.selected;
    if(state.mode==='ignore'||(['train','trial'].includes(state.mode)&&label==='noise'))return null;
    if(performance.now()-state.lastKey<350)return 'Recent keyboard activity';
    if(performance.now()-state.lastPointer<220)return 'Recent mouse click';
    return null;
  }
  function onDetection(decision) {
    state.detection=decision;
    if(state.mode==='live'&&!decision.accepted&&(decision.matchedNonTap||['Recent keyboard activity','Recent mouse click'].includes(decision.lastReason))){
      resetGestures();text('liveResult','Ignored');text('liveReason',decision.lastReason);
    }
    text('noiseStatus',decision.accepted?(decision.lastReason==='Ordinary-sound training example'?'Ordinary sound captured for the ignore examples.':'A short impact passed the noise filter.'):'Ignored: '+decision.lastReason+'.');
  }
  function acceptSound(x) {
    const now = performance.now();
    if (!state.ready || now < state.armAt) return;
    const currentLabel = state.mode === 'trial' ? state.test?.queue[state.test.index] : state.selected;
    if (now - state.lastKey < 320 && state.mode!=='ignore' && !(state.mode === 'train' && currentLabel === 'noise') && !(state.mode === 'trial' && currentLabel === 'noise')) return;
    if(state.mode==='ignore'){saveIgnoredSound(x);return;}
    if (state.mode === 'train') {
      saveTrainingSound({label:state.selected,x:x.slice()});return;
    } else if (state.mode === 'trial') {
      const expected = currentLabel;
      const guess = state.noiseBank.match(x)?{label:'noise',reason:'Matched a saved non-tap'}:state.model.predict(x);
      const correct = expected === 'noise' ? (!guess.label || guess.label === 'noise') : guess.label === expected;
      state.test.trials.push({expected,predicted:guess.label,correct,reason:guess.reason});
      state.test.index++; state.mode = 'idle';
      text('testStatus',(correct ? 'Correct. ' : 'Miss. ') + 'Heard: ' + (guess.label ? names[guess.label] : 'uncertain / ignored') + '. ' + guess.reason + '.');
      renderTest(); controls();
    } else if (state.mode === 'live') {
      if(state.controlMode==='anywhere'){if(!nativeApp)state.gestures.tap(now);}
      else showGuess(state.model.predict(x));
    }
  }
  function saveIgnoredSound(x){
    if(!C.validIgnoredSound({kind:state.ignoreKind,x}))return;
    const match=state.noiseBank.match(x);
    state.armAt=performance.now()+900;
    if(match){text('ignoreStatus','Already known: '+ignoreNames[match.kind]+'. A similar example was not saved twice. Keep making the sounds you want ignored.');return;}
    if(state.ignoredSounds.filter(s=>s.kind===state.ignoreKind).length>=C.MAX_IGNORED_PER_KIND)return;
    state.ignoredSounds.push({kind:state.ignoreKind,x:x.slice()});refreshNoiseBank();
    text('ignoreStatus','Saved '+ignoreNames[state.ignoreKind]+'. Similar sounds will be rejected before taps are counted. Leave one second between examples.');
    if(state.ignoredSounds.filter(s=>s.kind===state.ignoreKind).length>=C.MAX_IGNORED_PER_KIND){
      cancelCapture();text('ignoreStatus','This group has 64 different examples. Choose another group or start live feedback.');
    }
    saveNativeProfile();controls();updateSummary();
  }
  function saveTrainingSound(sample) {
    if(state.mode!=='train' || !C.validSample(sample) || sample.label!==state.selected || counts()[sample.label]>=8)return;
    clearTimers();
    state.samples.push(sample);
    refreshNoiseBank();
    const n=counts()[sample.label]; state.armAt=performance.now()+900;
    text('trainingStatus',names[sample.label] + ': saved ' + n + ' / 8 automatically. Wait one second before the next sound.');
    if(n>=8) {
      clearTimers();state.mode='idle';const next=C.LABELS.find(k=>counts()[k]<8);
      if(next)state.selected=next;
      text('trainingStatus',names[sample.label] + ' complete. ' + (next?'Next: '+names[next]+'. Click Record when ready.':'All examples saved. Click Check my training.'));
    }
    saveNativeProfile(); controls();
  }
  function saveNativeProfile() {
    if(!nativeApp || !state.nativeProfileReady)return;
    const mapping={};for(const select of document.querySelectorAll('[data-action-for]'))mapping[select.dataset.actionFor]=select.value;
    const anywhereMapping={};for(const select of document.querySelectorAll('[data-gesture-for]'))anywhereMapping[select.dataset.gestureFor]=select.value;
    sendNative({type:'profile',profile:{version:1,samples:state.samples,trained:!!state.model,threshold:Number($('threshold').value),mapping,
      controlMode:state.controlMode,anywhereMapping,ignoredSounds:state.ignoredSounds,ignoreKind:state.ignoreKind,
      actionsEnabled:$('enableActions').checked,doubleTap:$('doubleTap').checked}});
  }
  function showGuess(guess) {
    clearTimeout(state.flashTimer);
    for (const dot of document.querySelectorAll('[data-dot]')) dot.classList.toggle('active',dot.dataset.dot === guess.label);
    text('liveResult',guess.label && guess.label !== 'noise' ? names[guess.label] : 'Ignored');
    text('liveReason',guess.reason + (nativeApp?'. Mac actions follow your action settings.':'. Feedback stays on this page.'));
    state.flashTimer = setTimeout(() => { for (const dot of document.querySelectorAll('[data-dot]')) dot.classList.remove('active'); },700);
  }
  function arm(mode) {
    clearTimers(); state.mode = mode; state.armAt = performance.now() + 1200;
    if (mode === 'train') text('trainingStatus','Get ready… recording starts after one second. Accepted sounds will count automatically, up to eight.');
    else text('testStatus','Get ready… make the requested sound after one second.');
    state.armTimer = setTimeout(() => {
      if (state.mode !== mode) return;
      if (mode === 'train') text('trainingStatus',state.selected === 'noise' ? 'Make eight ordinary sounds to ignore: type, talk briefly, or make a normal desk noise. Leave one second between sounds. Do not tap the display in this step.' : 'Gently tap the actual ' + names[state.selected].toLowerCase() + ' display corner eight times. Leave one second between taps. Filtered taps count automatically.');
      else text('testStatus','Listening for this trial. Make one ' + (state.test.queue[state.test.index] === 'noise' ? 'ordinary non-screen sound.' : 'gentle tap.'));
    },1200);
    controls();
  }
  function renderTest() {
    const test = state.test;
    if (!test) return;
    const done = test.index >= test.queue.length;
    $('testPrompt').hidden = done;
    if (!done) {
      const expected = test.queue[test.index];
      text('trialNumber','Trial ' + (test.index + 1) + ' / ' + test.queue.length);
      text('testCue',names[expected]);
      text('testInstruction',expected === 'noise' ? 'Click Record this trial, wait one second, then type a few keys, speak, or make an ordinary desk noise.' : 'Click Record this trial, wait one second, then gently tap this corner of the actual display.');
    }
    const container = $('testResults'); container.replaceChildren();
    for (const label of C.LABELS) {
      const trials = test.trials.filter(t => t.expected === label);
      const row = document.createElement('div'); row.className = 'result-row';
      const a = document.createElement('span'), b = document.createElement('span');
      a.textContent = names[label]; b.textContent = trials.filter(t => t.correct).length + ' / ' + trials.length + (label === 'noise' ? ' safely ignored' : ' recognized');
      row.append(a,b); container.append(row);
    }
    if (done) {
      const cornerTrials = test.trials.filter(t => t.expected !== 'noise');
      const right = cornerTrials.filter(t => t.correct).length;
      const unwanted = test.trials.filter(t => t.expected === 'noise' && !t.correct).length;
      const observed = right >= 14 && unwanted === 0;
      text('testConclusion',observed ? 'Promising on this test: ' + right + ' / 16 corners recognized, with all 4 other sounds ignored. Repeat in a new session before relying on it.' : 'Not reliable enough on this test: ' + right + ' / 16 corners recognized; ' + unwanted + ' / 4 other sounds mistaken for a corner. Try retraining, or treat microphone-only corner detection as unsuitable for this setup.');
    } else text('testConclusion','Fresh examples only. ' + test.trials.length + ' / 20 trials complete.');
    updateSummary();
  }
  function updateSummary() {
    const summary = {
      app:nativeApp?'NeoTap Mac 0.11.0':'NeoTap microphone experiment 0.11.0',
      controlMode:state.controlMode,anywhereGestures:state.gestureCounts,
      trainingAutoSave:true,
      ignoredSoundGroups:Object.fromEntries(C.IGNORE_KINDS.map(k=>[k,state.ignoredSounds.filter(s=>s.kind===k).length])),
      savedNonTapsAppliedInEveryMode:true,
      trainingConfirmation:'none; filtered sounds count only while Record is active, stopping at eight',
      noiseRejection:state.detector?.stats||state.detection,
      noiseFloorAdaptsContinuously:true,
      model:'sound features + conservative nearest-neighbor classifier',
      freshTestHasTrials:!!state.test?.trials.length,
      completeFreshTest:!!state.test && state.test.trials.length === 20,
      trainingExamples:counts(),
      heldOutTrainingCheck:state.check,
      freshTrials:state.test?.trials || [],
      roomNoiseDbFS:state.detector ? Math.round(state.detector.baseDb) : null,
      thresholdAboveNoiseDb:Number($('threshold').value),
      inputSampleRate:state.context?.sampleRate || state.audioSettings?.sampleRate || null,
      browserAudioProcessing:state.audioSettings ? {echoCancellation:state.audioSettings.echoCancellation,noiseSuppression:state.audioSettings.noiseSuppression,autoGainControl:state.audioSettings.autoGainControl} : null,
      controlsMacApps:nativeApp && state.nativeActionCount>0,
      nativeApp,
      macActionRequestsSent:state.nativeActionCount,
      audioSaved:false
    };
    $('summaryText').value = JSON.stringify(summary,null,2);
    return $('summaryText').value;
  }
  function errorMessage(error) {
    if (error?.name === 'NotAllowedError' || error?.name === 'PermissionDeniedError') return 'Microphone permission was not granted. Allow this page to use the microphone in your browser and try Start again. If Safari blocks this local file, open it in Chrome or serve the folder on localhost.';
    if (error?.name === 'NotFoundError') return 'No microphone was found. Select your laptop’s built-in microphone in system Sound settings.';
    if (error?.name === 'NotReadableError') return 'The browser could not open the microphone. Close another app using it, then try again.';
    return 'Could not start the microphone: ' + (error?.message || String(error));
  }
  async function stopMic(message) {
    resetGestures();
    state.token++; state.pending = false; state.ready = false; state.mode = 'idle'; clearTimers();
    const stream = state.stream; state.stream = null;
    if (nativeApp) sendNative({type:'stop'});
    if (stream && !stream.native) for (const track of stream.getTracks()) { track.onended = null; track.stop(); }
    if (state.processor?.port) { state.processor.port.onmessage = null; state.processor.port.close(); }
    if (state.processor) state.processor.onaudioprocess = null;
    for (const key of ['source','filter','processor','silent']) {
      try { state[key]?.disconnect(); } catch (_) { /* Already disconnected. */ }
      state[key] = null;
    }
    const context = state.context; state.context = null;
    if (context && context.state !== 'closed') { try { await context.close(); } catch (_) { /* Already closed. */ } }
    state.detector?.ring?.fill(0); state.detector?.partial?.fill(0);
    text('micStatus',message || 'Microphone stopped. Training remains in this tab.');
    text('liveReason','Microphone is off.');text('noiseStatus','Noise guard paused with the microphone.'); $('levelFill').style.width = '0%'; controls();
  }
  async function startMic() {
    if (state.pending || state.stream) return;
    if (nativeApp) {
      state.pending=true; controls(); text('micStatus','Waiting for macOS microphone permission…'); sendNative({type:'start'}); return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      text('micStatus','Microphone capture is unavailable here. Open this HTML file directly in a current desktop browser, or serve its folder from localhost. It cannot listen from a chat preview.'); return;
    }
    const token = ++state.token;
    state.pending = true; controls(); text('micStatus','Waiting for your browser’s microphone permission…');
    let context = null;
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) throw new Error('This browser does not support Web Audio.');
      context = new AudioContextClass(); state.context = context;
      await context.resume();
      const stream = await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false,channelCount:1},video:false});
      if (token !== state.token) { stream.getTracks().forEach(t => t.stop()); if (context.state !== 'closed') await context.close(); return; }
      state.stream = stream; state.pending = false; state.audioSettings = stream.getAudioTracks()[0].getSettings();
      stream.getAudioTracks()[0].onended = () => stopMic('Microphone access ended. Click Start to reconnect.');
      state.detector = new C.Detector(acceptSound,onLevel,onBaseline,onDetection);
      refreshNoiseBank();
      state.detector.suppressCandidate=suppressInputNoise;
      state.detection=null;text('noiseStatus','Learning the normal room and fan background…');
      state.detector.thresholdDb = Number($('threshold').value);
      state.source = context.createMediaStreamSource(stream);
      state.filter = context.createBiquadFilter(); state.filter.type = 'lowpass'; state.filter.frequency.value = 7000; state.filter.Q.value = 0.707;
      state.source.connect(state.filter);
      state.silent = context.createGain(); state.silent.gain.value = 0;
      if (context.audioWorklet && typeof window.AudioWorkletNode === 'function') {
        let url = null;
        try {
          const source = 'const RATE = ' + C.RATE + '; const Downsampler = ' + C.Downsampler.toString() + '; class NeoCapture extends AudioWorkletProcessor { constructor() { super(); this.down = new Downsampler(sampleRate, block => this.port.postMessage(block, [block.buffer])); } process(inputs) { const input = inputs[0]?.[0]; if (input) this.down.push(input); return true; } } registerProcessor("neo-capture", NeoCapture);';
          url = URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
          await context.audioWorklet.addModule(url);
          if (token !== state.token) return;
          state.processor = new AudioWorkletNode(context,'neo-capture',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1]});
          state.processor.port.onmessage = event => { if (state.stream && event.data instanceof Float32Array) state.detector.push(event.data); };
          state.captureKind = 'AudioWorklet';
        } catch (error) {
          if (token !== state.token) return;
          state.processor = null;
        } finally { if (url) URL.revokeObjectURL(url); }
      }
      if (token !== state.token) return;
      if (!state.processor) {
        if (typeof context.createScriptProcessor !== 'function') throw new Error('Audio capture is not supported by this browser.');
        const down = new C.Downsampler(context.sampleRate,block => state.detector.push(block));
        state.processor = context.createScriptProcessor(1024,1,1);
        state.processor.onaudioprocess = event => { if (state.stream) down.push(event.inputBuffer.getChannelData(0)); event.outputBuffer.getChannelData(0).fill(0); };
        state.captureKind = 'Compatible fallback';
      }
      state.filter.connect(state.processor); state.processor.connect(state.silent); state.silent.connect(context.destination);
      text('micStatus','Measuring room noise… stay quiet for three seconds.'); controls();
    } catch (error) {
      if (token !== state.token) return;
      await stopMic(errorMessage(error));
    }
  }

  $('startMic').addEventListener('click',startMic);
  $('tapMode').addEventListener('change',()=>{
    const next=$('tapMode').value;
    if(!['corners','anywhere'].includes(next))return;
    cancelCapture();state.controlMode=next;
    text('liveResult',next==='anywhere'?'Anywhere ready':state.model?'Corners ready':'Not trained');
    text('liveReason','Start live feedback when you are ready. Corner training is kept in this session.');
    saveNativeProfile();controls();updateSummary();
  });
  $('stopMic').addEventListener('click',() => stopMic());
  $('ignoreKind').addEventListener('change',()=>{
    const kind=$('ignoreKind').value;if(!C.IGNORE_KINDS.includes(kind))return;
    cancelCapture();state.ignoreKind=kind;
    text('ignoreStatus','Selected '+ignoreNames[kind]+'. Click Teach sounds, then make these noises.');controls();saveNativeProfile();
  });
  $('recordNonTap').addEventListener('click',()=>{
    if(!state.ready)return;
    cancelCapture();state.mode='ignore';state.armAt=performance.now()+1200;
    text('ignoreStatus','Get ready… after one second, make '+ignoreNames[state.ignoreKind]+' sounds. Do not tap the display during this teaching step.');
    controls();
  });
  $('finishIgnoring').addEventListener('click',()=>{
    cancelCapture();text('ignoreStatus','Teaching paused. Saved examples are active in both modes. Start live feedback to try them.');
  });
  $('clearIgnoredGroup').addEventListener('click',()=>{
    cancelCapture();state.ignoredSounds=state.ignoredSounds.filter(s=>s.kind!==state.ignoreKind);
    refreshNoiseBank();saveNativeProfile();controls();updateSummary();
    text('ignoreStatus','Cleared '+ignoreNames[state.ignoreKind]+'. Other groups and corner training are kept.');
  });
  $('undoIgnored').addEventListener('click',()=>{
    if(!state.ignoredSounds.length)return;
    cancelCapture();const removed=state.ignoredSounds.pop();state.ignoreKind=removed.kind;
    refreshNoiseBank();saveNativeProfile();controls();updateSummary();
    text('ignoreStatus','Removed the last '+ignoreNames[removed.kind]+' example. Teaching paused.');
  });
  $('quietAgain').addEventListener('click',() => {
    cancelCapture(); state.ready = false;
    state.detection=null;text('noiseStatus','Learning the normal room and fan background again…');
    if(nativeApp){state.detector.calibrating=true;sendNative({type:'quiet'});}else state.detector.reset();
    text('micStatus','Measuring the room again… stay quiet for three seconds.'); controls();
  });
  $('threshold').addEventListener('input',() => {
    const value = Number($('threshold').value);
    text('thresholdValue',value + ' dB above room noise');
    if (state.detector) state.detector.thresholdDb = value;
    saveNativeProfile();
  });
  $('zones').addEventListener('click',event => {
    const button = event.target.closest('[data-label]');
    if (!button || button.disabled) return;
    cancelCapture(); state.selected = button.dataset.label;
    text('trainingStatus','Selected ' + names[state.selected] + '. Click Record when ready.'); controls();
  });
  $('record').addEventListener('click',() => { if (state.ready && counts()[state.selected] < 8) { invalidate(); arm('train'); } });
  $('cancel').addEventListener('click',() => { cancelCapture('Recording canceled. Saved examples are still here.'); text('testStatus','Recording canceled. The current trial has not been scored.'); });
  $('undoLast').addEventListener('click',()=>{
    if(!state.samples.length)return;
    cancelCapture();
    const removed=state.samples.pop();state.selected=removed.label;
    refreshNoiseBank();
    invalidate();saveNativeProfile();
    text('trainingStatus','Undid the last '+names[removed.label].toLowerCase()+' example. Recording is paused; click Record to continue.');
    controls();
  });
  $('resetLabel').addEventListener('click',() => {
    state.samples = state.samples.filter(s => s.label !== state.selected);refreshNoiseBank(); invalidate(); saveNativeProfile(); cancelCapture('Selected sound cleared. Click Record to teach it again.');
  });
  $('clearAll').addEventListener('click',() => { state.samples = []; state.selected = 'tl';refreshNoiseBank(); invalidate(); saveNativeProfile(); cancelCapture('Corner training cleared. Saved non-tap groups are kept.'); });
  $('buildModel').addEventListener('click',() => {
    cancelCapture();
    try {
      state.model = new C.Model(state.samples); state.check = C.Model.check(state.samples);
      const corners = C.LABELS.filter(k => k !== 'noise').map(k => state.check[k]);
      const right = corners.reduce((a,x) => a+x.correct,0), total = corners.reduce((a,x) => a+x.total,0);
      const noise = state.check.noise;
      text('practiceResult','Training check: ' + right + ' / ' + total + ' corner taps recognized, ' + noise.correct + ' / ' + noise.total + ' other sounds ignored. Each example was predicted without training on that example. Use the fresh test next.');
      text('testStatus','Ready. Start a fresh test to find out whether new taps are recognizable.');
      text('liveResult','Ready to test'); saveNativeProfile(); updateSummary(); controls();
    } catch (error) { text('practiceResult',error.message); }
  });
  $('startTest').addEventListener('click',() => {
    cancelCapture();
    const queue = C.LABELS.flatMap(k => Array(4).fill(k));
    for (let i=queue.length-1;i>0;i--) { const j=Math.floor(Math.random()*(i+1)); [queue[i],queue[j]]=[queue[j],queue[i]]; }
    state.test = {queue,index:0,trials:[]};
    text('testStatus','Trial ready. Click Record this trial, then wait one second before making the sound.'); renderTest(); controls();
  });
  $('nextTrial').addEventListener('click',() => { if (state.test && state.test.index < state.test.queue.length && state.ready) arm('trial'); });
  $('live').addEventListener('click',() => {
    if ((state.controlMode==='corners'&&!state.model) || !state.ready) return;
    clearTimers();resetGestures(); state.mode='live'; state.armAt=performance.now()+1200;
    text('liveResult','Listening'); text('liveReason',nativeApp?'Try gentle taps. Enabled Mac actions run after a recognized gesture.':'After one second, try gentle taps. This only changes the dots on this page.'); controls();
  });
  $('pauseLive').addEventListener('click',() => { cancelCapture(); text('liveResult','Paused'); text('liveReason','Microphone remains on; click Stop microphone to release it.'); });
  $('copyResults').addEventListener('click',async () => {
    const result = updateSummary();
    try { await navigator.clipboard.writeText(result); text('copyStatus','Results copied. No audio is included.'); }
    catch (_) { $('summaryDetails').open=true; $('summaryText').focus(); $('summaryText').select(); text('copyStatus','Press ⌘C to copy the selected results.'); }
  });
  window.addEventListener('keydown',() => { state.lastKey=performance.now(); });
  window.addEventListener('pointerdown',event=>{if(!event.pointerType||event.pointerType==='mouse')state.lastPointer=performance.now();});
  document.addEventListener('visibilitychange',() => { if (!nativeApp && document.hidden && state.stream) stopMic('Microphone stopped because you switched away. Click Start when you return.'); });
  window.addEventListener('pagehide',() => { if (state.stream || state.pending) stopMic(); });
  if(nativeApp) {
    $('nativeActions').hidden=false;
    $('nativeStartup').hidden=false;
    $('nativeUpdates').hidden=false;
    $('checkUpdates').disabled=true;
    $('automaticUpdates').disabled=true;
    $('checkUpdates').addEventListener('click',()=>sendNative({type:'checkUpdates'}));
    $('automaticUpdates').addEventListener('change',()=>sendNative({type:'automaticUpdates',enabled:$('automaticUpdates').checked}));
    $('openUpdateBackups').addEventListener('click',()=>sendNative({type:'openUpdateBackups'}));
    $('testAction').value='missionControl';
    text('introText','Choose Corners or Anywhere, then map filtered taps to Mac actions. Corner training is kept when you switch modes. Listening continues from the menu bar when this window is hidden.');
    text('liveHelp','Enable Mac actions, then start live listening. Use the menu bar icon to pause or quit.');
    text('screenCaption','MAC ACTIONS WHEN ENABLED');
    text('privacyHelp','The Mac app can start its microphone automatically when it launches. Turn this off in Startup below. Audio is processed on this Mac; no audio files are saved or uploaded. Training measurements and action settings are saved locally. Pause or quit from the menu bar to stop listening.');
    text('footerHelp','Independent app, not an official LidTap release. Closing the window keeps live listening in the menu bar. Startup options control opening at login and automatic listening. Tap gently near the bezel; room noise can still resemble a tap.');
    for(const input of [$('enableActions'),$('doubleTap')])input.addEventListener('change',saveNativeProfile);
    for(const select of document.querySelectorAll('[data-action-for]'))bindActionSelect(select,'corner',select.dataset.actionFor);
    for(const select of document.querySelectorAll('[data-gesture-for]'))bindActionSelect(select,'gesture',select.dataset.gestureFor);
    bindActionSelect($('testAction'),'test','manual');
    $('allowMacControl').addEventListener('click',()=>sendNative({type:'accessibility'}));
    $('testMacAction').addEventListener('click',()=>sendNative({type:'testAction',action:$('testAction').value}));
    for(const name of ['launchAtLogin','listenOnLaunch'])$(name).addEventListener('change',()=>sendNative({type:'startupSetting',name,enabled:$(name).checked}));
    $('openLoginSettings').addEventListener('click',()=>sendNative({type:'loginSettings'}));
    window.NeoTapNativeReceive=event=>{
      if(!event||typeof event.type!=='string')return;
      switch(event.type) {
        case 'updateStatus':
          $('checkUpdates').disabled=event.canCheck!==true;
          $('automaticUpdates').disabled=event.connected!==true;
          $('automaticUpdates').checked=event.automatic===true;
          text('updateStatus',event.message||'Checking update status…');
          if(event.version)text('installedVersion','Installed version '+event.version);
          break;
        case 'profile': {
          const p=event.profile;
          if(!p||!Array.isArray(p.samples)||!p.samples.every(C.validSample))return;
          if(p.ignoredSounds!==undefined&&(!Array.isArray(p.ignoredSounds)||!p.ignoredSounds.every(C.validIgnoredSound)))return;
          state.samples=p.samples.map(s=>({label:s.label,x:s.x.slice()}));
          state.ignoredSounds=(p.ignoredSounds||[]).map(s=>({kind:s.kind,x:s.x.slice()}));
          state.ignoreKind=C.IGNORE_KINDS.includes(p.ignoreKind)?p.ignoreKind:'fan';refreshNoiseBank();
          applicationOptions(p.applications||[]);
          state.model=p.trained?new C.Model(state.samples):null;
          state.controlMode=p.controlMode==='anywhere'?'anywhere':'corners';resetGestures();
          $('threshold').value=String(p.threshold);text('thresholdValue',p.threshold+' dB above room noise');
          $('enableActions').checked=p.actionsEnabled===true;$('doubleTap').checked=p.doubleTap!==false;
          for(const select of document.querySelectorAll('[data-action-for]'))select.value=p.mapping[select.dataset.actionFor];
          for(const select of document.querySelectorAll('[data-gesture-for]'))select.value=p.anywhereMapping?.[select.dataset.gestureFor]||gestureDefaults[select.dataset.gestureFor];
          for(const select of actionSelects())select.dataset.lastAction=select.value||'none';
          state.nativeProfileReady=true;text('trainingStatus',state.samples.length?'Saved training loaded. Review or continue it here.':'Start the microphone to teach your taps.');
          if(state.model){text('practiceResult','Saved classifier loaded. You can run a fresh test or start live listening.');text('testStatus','Saved training is ready for a fresh test.');text('liveResult','Ready');}
          controls();sendNative({type:'profileReady'});break;
        }
        case 'startupSettings':
          $('launchAtLogin').checked=event.launchAtLogin===true;
          $('listenOnLaunch').checked=event.listenOnLaunch===true;
          text('startupStatus',event.message||'Check NeoTap in macOS Login Items settings.');
          $('openLoginSettings').hidden=event.loginState==='enabled' || event.loginState==='disabled';
          break;
        case 'applicationChosen':
          if(event.scope==='test'){$('testAction').value=event.action;$('testAction').dataset.lastAction=event.action;}
          text('nativeStatus','Selected '+event.name+'. Use Test selected action, or start listening again.');
          break;
        case 'applicationChoiceCancelled':
          text('nativeStatus','App selection cancelled. Your previous action is kept. Start listening again when ready.');
          break;
        case 'waiting':state.pending=true;controls();break;
        case 'started':
          resetGestures();
          state.pending=false;state.ready=false;state.detection=null;state.stream={native:true};state.detector={baseDb:-65,calibrating:true};state.audioSettings={sampleRate:event.sampleRate};
          text('noiseStatus','Learning the normal room and fan background…');
          state.mode=event.live?'live':'idle';text('micStatus','Measuring room noise… stay quiet for three seconds.');controls();break;
        case 'baseline':state.detector.baseDb=event.base;state.detector.calibrating=false;onBaseline(event.base);break;
        case 'level':if(state.detector&&Number.isFinite(event.noiseFloor))state.detector.baseDb=event.noiseFloor;onLevel(event.level,event.threshold,event.progress);break;
        case 'detection':onDetection(event);break;
        case 'features':if(Array.isArray(event.features))acceptSound(event.features);break;
        case 'stopped':resetGestures();state.pending=false;state.ready=false;state.stream=null;state.mode='idle';clearTimers();text('micStatus',event.message||'Microphone paused.');text('noiseStatus','Noise guard paused with the microphone.');controls();break;
        case 'accessibility':state.accessibility=event.allowed===true;text('macAccess',state.accessibility?'Mac control allowed':'Mac control needs Accessibility permission');break;
        case 'actionPending':text('nativeStatus','Recognized '+names[event.label]+'. Tap the same corner again within 1.5 seconds.');break;
        case 'gesturePending':gesturePending(event);break;
        case 'gesture':showGesture(event);break;
        case 'actionSent':state.nativeActionCount++;text('nativeStatus','Sent: '+(event.name||event.action));break;
        case 'actionBlocked':case 'error':text('nativeStatus',event.message||'Action was not sent.');break;
        case 'saved':text('profileStatus','Training and settings saved on this Mac.');break;
      }
    };
  }
  for(const select of document.querySelectorAll('[data-gesture-for]'))if(!select.value||select.value==='none')select.value=gestureDefaults[select.dataset.gestureFor];
  controls(); updateSummary();
  if(nativeApp)sendNative({type:'ready'});
})();
