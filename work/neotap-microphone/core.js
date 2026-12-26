/* NeoTap: microphone experiment. Independent implementation, MIT licensed. */
(function (root) {
  'use strict';
  const RATE = 16000;
  const FRAME = 128;
  const WINDOW = 2048;
  const PRE = 256;
  const LABELS = ['tl', 'tr', 'bl', 'br', 'noise'];
  const IGNORE_KINDS = ['fan','keyboard','mouth','other'];
  const MAX_IGNORED_PER_KIND = 64;
  const BANDS = [100, 220, 400, 700, 1100, 1600, 2300, 3200, 4400, 5800, 7600];
  const mean = a => a.reduce((s, x) => s + x, 0) / Math.max(a.length, 1);
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const db = x => 20 * Math.log10(Math.max(x, 1e-8));
  const rms = a => { let e=0; for(let i=0;i<a.length;i++)e+=a[i]*a[i]; return Math.sqrt(e/Math.max(a.length,1)); };
  const percentile = (a,p) => { const s=a.slice().sort((x,y)=>x-y);return s[Math.floor((s.length-1)*p)]; };
  const HP = Math.exp(-2*Math.PI*120/RATE);

  function powerSpectrum(samples) {
    const n = samples.length;
    if (n < 2 || (n & (n - 1))) throw new Error('FFT size must be a power of two.');
    const re = Float64Array.from(samples, (x, i) => x * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1))));
    const im = new Float64Array(n);
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { const v = re[i]; re[i] = re[j]; re[j] = v; }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const angle = -2 * Math.PI / size;
      const wr0 = Math.cos(angle), wi0 = Math.sin(angle);
      for (let start = 0; start < n; start += size) {
        let wr = 1, wi = 0;
        for (let k = 0; k < size / 2; k++) {
          const a = start + k, b = a + size / 2;
          const vr = re[b] * wr - im[b] * wi;
          const vi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - vr; im[b] = im[a] - vi;
          re[a] += vr; im[a] += vi;
          const nextWr = wr * wr0 - wi * wi0;
          wi = wr * wi0 + wi * wr0; wr = nextWr;
        }
      }
    }
    return Float64Array.from(re.subarray(0, n / 2), (v, i) => v * v + im[i] * im[i]);
  }

  function features(samples) {
    if (samples.length !== WINDOW || Array.from(samples).some(x => !Number.isFinite(x))) return null;
    const offset = mean(Array.from(samples));
    const centered = Float64Array.from(samples, x => x - offset);
    const energy = rms(centered);
    if (energy < 1e-5) return null;
    const peak = centered.reduce((a, x) => Math.max(a, Math.abs(x)), 0);
    const normalized = Float64Array.from(centered, x => x / peak);
    const spectrum = powerSpectrum(normalized);
    const bands = [];
    for (let j = 0; j < BANDS.length - 1; j++) {
      let e = 0;
      const first = Math.ceil(BANDS[j] * WINDOW / RATE);
      const last = Math.min(spectrum.length, Math.ceil(BANDS[j + 1] * WINDOW / RATE));
      for (let k = first; k < last; k++) e += spectrum[k];
      bands.push(e);
    }
    const total = bands.reduce((a, x) => a + x, 0) + 1e-12;
    const result = bands.map(e => Math.log10(e / total + 1e-6));
    let crossings = 0;
    for (let i = 1; i < normalized.length; i++) if ((normalized[i] >= 0) !== (normalized[i - 1] >= 0)) crossings++;
    result.push(crossings / WINDOW * 4);
    result.push(Math.log10(peak / energy));
    const parts = [rms(centered.subarray(PRE, PRE + 256)), rms(centered.subarray(PRE + 256, PRE + 768)), rms(centered.subarray(PRE + 768))];
    const all = parts.reduce((a, x) => a + x, 0) + 1e-10;
    result.push(...parts.map(e => Math.log10(e / all + 1e-5)));
    return result.every(Number.isFinite) ? result : null;
  }

  function validSample(s) {
    return s && LABELS.includes(s.label) && Array.isArray(s.x) && s.x.length === 15 && s.x.every(x => Number.isFinite(x) && Math.abs(x) < 100);
  }
  function validIgnoredSound(s) {
    return s && IGNORE_KINDS.includes(s.kind) && validSample({label:'noise',x:s.x});
  }
  class NonTapBank {
    constructor(examples=[]) {
      if(!Array.isArray(examples)||!examples.every(validIgnoredSound))throw new Error('Invalid non-tap examples.');
      this.examples=examples.map(s=>({kind:s.kind,x:s.x.slice()}));
    }
    match(x) {
      if(!validSample({label:'noise',x}))return null;
      let best=null;
      for(const sample of this.examples){
        let dot=0,a=0,b=0,spectral=0,envelope=0;
        for(let i=0;i<10;i++){
          const p=Math.pow(10,clamp(x[i],-12,0)),q=Math.pow(10,clamp(sample.x[i],-12,0));
          dot+=p*q;a+=p*p;b+=q*q;spectral+=(x[i]-sample.x[i])**2;
        }
        const similarity=dot/Math.sqrt(Math.max(a*b,1e-24));
        spectral=Math.sqrt(spectral/10);
        for(let i=12;i<15;i++)envelope+=(x[i]-sample.x[i])**2;
        envelope=Math.sqrt(envelope/3);
        // Whole-window zero crossings are unstable in a quiet/noisy tail.
        // Compare the normalized spectrum and decay pattern instead.
        if(similarity<.96||spectral>.55||envelope>.30)continue;
        const distance=spectral+envelope;
        if(!best||distance<best.distance)best={kind:sample.kind,distance,similarity};
      }
      return best;
    }
  }

  function impulseDecision(samples, backgroundDb, rawNoiseDb=backgroundDb) {
    if(samples.length!==WINDOW)return {accepted:false,reason:'Incomplete audio window'};
    const band=new Float32Array(samples.length);
    let previous=samples[0],value=0;
    for(let i=0;i<samples.length;i++){
      value=HP*(value+samples[i]-previous);previous=samples[i];band[i]=value;
    }
    const pre=rms(band.subarray(0,PRE));
    const body=rms(band.subarray(PRE,PRE+512));
    const floor=Math.max(1e-7,Math.pow(10,backgroundDb/20),pre);
    let peak=0,peakIndex=0,early=0,whole=0,clipped=0;
    for(let i=PRE;i<PRE+1280;i++){
      const power=band[i]*band[i];whole+=power;if(i<PRE+384)early+=power;
      if(Math.abs(band[i])>peak){peak=Math.abs(band[i]);peakIndex=i-PRE;}
      if(Math.abs(samples[i])>=.985)clipped++;
    }
    const metrics={
      signalAboveNoiseDb:db(body/floor),peakMs:peakIndex/RATE*1000,
      crest:peak/Math.max(body,1e-8),earlyEnergy:early/Math.max(whole,1e-12),
      tailRatio:rms(band.subarray(PRE+1024))/Math.max(body,1e-8)
    };
    const reject=reason=>({accepted:false,reason,metrics});
    if(clipped>25)return reject('Clipped microphone input');
    if(body<.00025 || metrics.signalAboveNoiseDb<7)return reject('Too close to the room-noise floor');
    if(metrics.peakMs>14)return reject('Slow sound onset');
    if(metrics.crest<2.7)return reject('Sustained sound, without a sharp impact');
    if(metrics.earlyEnergy<.60)return reject('Sound lasts too long for a tap');
    if(rms(band.subarray(PRE+1024))>Math.max(body*.35,floor*1.8))return reject('Sound does not decay like a tap');
    const rawBody=rms(samples.subarray(PRE,PRE+512));
    if(rms(samples.subarray(PRE+1024))>Math.max(rawBody*.45,Math.pow(10,rawNoiseDb/20)*1.8))return reject('Continuing rumble or background sound');
    return {accepted:true,reason:'Short, sharp, decaying impact',metrics};
  }
  function tapShape(samples, backgroundDb) { return impulseDecision(samples,backgroundDb).accepted; }

  function makeMetric(samples) {
    const dims = samples[0].x.length;
    const centers = Array.from({length: dims}, (_, i) => mean(samples.map(s => s.x[i])));
    const scales = centers.map((c, i) => Math.max(0.15, Math.sqrt(mean(samples.map(s => (s.x[i] - c) ** 2)))));
    return {distance(a, b) { return Math.sqrt(mean(a.map((v, i) => ((v - b[i]) / scales[i]) ** 2))); }};
  }

  class Model {
    constructor(samples) {
      if (!Array.isArray(samples) || !samples.every(validSample)) throw new Error('Invalid training measurements.');
      if (!LABELS.every(k => samples.filter(s => s.label === k).length >= 4)) throw new Error('Every corner and Other sounds need at least four examples.');
      this.samples = samples.map(s => ({label: s.label, x: s.x.slice()}));
      this.metric = makeMetric(this.samples.filter(s=>s.label!=='noise'));
      this.radii={};
      for(const label of LABELS.filter(k=>k!=='noise')){
        const group=this.samples.filter(s=>s.label===label);
        const distances=group.map((s,i)=>Math.min(...group.filter((_,j)=>j!==i).map(t=>this.metric.distance(s.x,t.x))));
        this.radii[label]=Math.max(.16,percentile(distances,.9)*2);
      }
    }
    predict(x) {
      if (!validSample({label: 'tl', x})) return {label: null, reason: 'Invalid measurement'};
      const neighbors = this.samples.map(s => ({label: s.label, distance: this.metric.distance(x, s.x)})).sort((a, b) => a.distance - b.distance);
      const nearest = neighbors[0];
      if(nearest.label==='noise')return {label:'noise',reason:'Matched an ordinary-sound example'};
      if (nearest.distance > this.radii[nearest.label]) return {label: null, reason: 'Outside the learned tap pattern'};
      const perLabel = LABELS.map(label => ({label, distance: neighbors.find(n => n.label === label).distance})).sort((a, b) => a.distance - b.distance);
      if (perLabel[1].distance <= perLabel[0].distance * 1.18 + 0.04) return {label: null, reason: 'Corners sound too similar'};
      const votes = Object.fromEntries(LABELS.map(k => [k, 0]));
      for (const n of neighbors.slice(0, 3)) votes[n.label]++;
      const winner = LABELS.slice().sort((a, b) => votes[b] - votes[a])[0];
      if (votes[winner] < 2 || winner !== nearest.label) return {label: null, reason: 'Uncertain match'};
      return {label: winner, distance: nearest.distance, reason: winner === 'noise' ? 'Other sound' : 'Matched saved taps'};
    }
    static check(samples) {
      const byLabel = Object.fromEntries(LABELS.map(k => [k, {correct: 0, total: 0, rejected: 0}]));
      for (let i = 0; i < samples.length; i++) {
        const heldOut = samples[i];
        const training = samples.filter((_, j) => j !== i);
        const guess = new Model(training).predict(heldOut.x);
        const score = byLabel[heldOut.label];
        score.total++;
        const right = heldOut.label === 'noise' ? (!guess.label || guess.label === 'noise') : guess.label === heldOut.label;
        if (right) score.correct++;
        if (!guess.label) score.rejected++;
      }
      return byLabel;
    }
  }

  class Detector {
    constructor(onTap, onLevel, onBaseline, onDecision) {
      this.onTap = onTap; this.onLevel = onLevel; this.onBaseline = onBaseline;this.onDecision=onDecision;
      this.thresholdDb = 12; this.baseDb = -65;
      this.requireImpulse = true;
      this.noiseBank = new NonTapBank();
      this.captureSteadyNoise = false;
      this.cooldownSeconds = 0.52;
      this.reset();
    }
    reset() {
      this.ring = new Float32Array(WINDOW * 2); this.write = 0; this.total = 0;
      this.pending = null; this.cooldown = 0; this.previousDb = -100;
      this.partial = new Float32Array(FRAME); this.partialCount = 0;
      this.calibrating = true; this.quietFrames = []; this.quietSamples = 0;
      this.quietRawFrames=[];this.rawBaseDb=-65;
      this.history=[];this.rawHistory=[];this.recent=[];this.frameCount=0;
      this.hpValue=0;this.hpPrevious=0;this.bandFrame=new Float32Array(FRAME);this.noiseProfile=null;
      this.stats={tapCandidates:0,noiseExamples:0,rejected:0,savedNonTapMatches:0,matchedNonTap:null,lastReason:'Measuring room noise',lastMetrics:null};
    }
    push(input) {
      for (const v of input) {
        this.partial[this.partialCount++] = v;
        if (this.partialCount === FRAME) { this.frame(this.partial); this.partialCount = 0; }
      }
    }
    frame(frame) {
      let bandEnergy=0;
      for(let i=0;i<frame.length;i++){const sample=frame[i];this.hpValue=HP*(this.hpValue+sample-this.hpPrevious);this.hpPrevious=sample;this.bandFrame[i]=this.hpValue;bandEnergy+=this.hpValue*this.hpValue;}
      const level = db(Math.sqrt(bandEnergy/frame.length)),rawLevel=db(rms(frame));
      const threshold = Math.max(-65, this.baseDb + this.thresholdDb);
      const recentFloor=this.recent.length?percentile(this.recent,.5):this.baseDb;
      const start = this.total;
      for (const v of frame) { this.ring[this.write] = v; this.write = (this.write + 1) % this.ring.length; this.total++; }
      if (this.calibrating) {
        this.quietFrames.push(level);this.quietRawFrames.push(rawLevel); this.quietSamples += frame.length;
        if (this.quietSamples >= RATE * 3) {
          this.baseDb = clamp(percentile(this.quietFrames,.6), -90, -12);
          this.rawBaseDb=clamp(percentile(this.quietRawFrames,.6),-90,-12);
          this.history=this.quietFrames.slice(-250);this.rawHistory=this.quietRawFrames.slice(-250);
          this.calibrating = false; this.quietFrames = [];this.quietRawFrames=[];
          if (this.onBaseline) this.onBaseline(this.baseDb);
        }
      } else {
        // Explicit non-tap teaching also samples a steady fan, which may never
        // produce the sudden onset used for tap detection.
        if(this.captureSteadyNoise&&!this.requireImpulse&&!this.pending&&this.total>this.cooldown&&this.total>=WINDOW&&rawLevel>-85&&
          this.recent.length>=8&&level<=this.previousDb+3&&level<=percentile(this.recent,.5)+3){
          this.pending={start:this.total-WINDOW,end:this.total,floor:this.baseDb,rawFloor:this.rawBaseDb};
          this.cooldown=this.total+Math.round(RATE*.9);
        }
        if (this.pending && this.total >= this.pending.end) {
          const samples = new Float32Array(WINDOW);
          for (let i = 0; i < WINDOW; i++) samples[i] = this.ring[(this.pending.start + i) % this.ring.length];
          const captured=this.pending;this.pending = null;
          const suppression=typeof this.suppressCandidate==='function'?this.suppressCandidate():null;
          let decision=suppression?{accepted:false,reason:suppression}:
            this.requireImpulse?impulseDecision(samples,captured.floor,captured.rawFloor):{accepted:true,reason:'Ordinary-sound training example'};
          let vector=decision.accepted?features(samples):null;
          if(decision.accepted && !vector)decision={accepted:false,reason:'Invalid or silent audio'};
          if(decision.accepted && this.requireImpulse){
            const match=this.noiseBank.match(vector);
            if(match)decision={...decision,accepted:false,matchedNonTap:match.kind,
              reason:'Matches saved non-tap: '+match.kind,
              metrics:{...decision.metrics,nonTapDistance:match.distance,nonTapSimilarity:match.similarity}};
          }
          if(decision.accepted && this.requireImpulse && this.noiseProfile){
            const shape=vector.slice(0,10).map(v=>Math.pow(10,v));
            let dot=0,a=0,b=0;for(let i=0;i<10;i++){dot+=shape[i]*this.noiseProfile[i];a+=shape[i]*shape[i];b+=this.noiseProfile[i]*this.noiseProfile[i];}
            const similarity=dot/Math.sqrt(Math.max(a*b,1e-20));
            decision.metrics.roomSpectrumSimilarity=similarity;
            if(similarity>.98 && decision.metrics.signalAboveNoiseDb<28)decision={...decision,accepted:false,reason:'Matches the learned room-noise spectrum'};
          }
          if(decision.accepted){if(this.requireImpulse)this.stats.tapCandidates++;else this.stats.noiseExamples++;}
          else this.stats.rejected++;
          this.stats.matchedNonTap=decision.matchedNonTap||null;
          if(this.stats.matchedNonTap)this.stats.savedNonTapMatches++;
          this.stats.lastReason=decision.reason;this.stats.lastMetrics=decision.metrics||null;
          if(this.onDecision)this.onDecision({accepted:decision.accepted,...this.stats});
          if(decision.accepted && this.onTap)this.onTap(vector,{samples:this.total,decision});
          samples.fill(0);
        }
        const gate=this.requireImpulse?threshold:Math.max(-70,this.baseDb+6);
        if (!this.pending && this.total > this.cooldown && level > gate && level > this.previousDb + 3 && level>recentFloor+(this.requireImpulse?6:2) && this.total >= PRE + FRAME) {
          // Align to the sample onset, rather than the beginning of an 8 ms
          // processing block. Otherwise identical taps acquire different features.
          const onsetThreshold=Math.max(.0001,Math.pow(10,this.baseDb/20)*4);
          let onset=0;
          for(let i=0;i<frame.length;i++)if(Math.abs(this.bandFrame[i])>onsetThreshold){onset=i;break;}
          const captureStart=start+onset-PRE;
          this.pending = {start:captureStart,end:captureStart+WINDOW,floor:this.baseDb,rawFloor:this.rawBaseDb};
          this.cooldown = this.total + Math.round(RATE * this.cooldownSeconds);
        }
      }
      this.recent.push(level);if(this.recent.length>8)this.recent.shift();
      this.frameCount++;
      if(!this.calibrating && !this.pending){
        this.history.push(level);this.rawHistory.push(rawLevel);
        if(this.history.length>250){this.history.shift();this.rawHistory.shift();}
        if(this.frameCount%16===0 && this.history.length>=32){
          this.baseDb=clamp(this.baseDb*.75+percentile(this.history,.35)*.25,-90,-12);
          this.rawBaseDb=clamp(this.rawBaseDb*.75+percentile(this.rawHistory,.35)*.25,-90,-12);
        }
      }
      if(this.frameCount%16===0 && this.total>=1024 && !this.pending && (this.calibrating || level<this.baseDb+5) && rawLevel>-85){
        const room=new Float32Array(1024);
        for(let i=0;i<1024;i++)room[i]=this.ring[(this.total-1024+i)%this.ring.length];
        const spectrum=powerSpectrum(room),powers=[];
        for(let i=0;i<10;i++){
          let e=0;for(let k=Math.ceil(BANDS[i]*1024/RATE);k<Math.min(spectrum.length,Math.ceil(BANDS[i+1]*1024/RATE));k++)e+=spectrum[k];
          powers.push(e);
        }
        const total=powers.reduce((a,b)=>a+b,0);
        if(total>1e-12){const shape=powers.map(v=>v/total);this.noiseProfile=this.noiseProfile?this.noiseProfile.map((v,i)=>v*.88+shape[i]*.12):shape;}
      }
      this.previousDb = level;
      if (this.onLevel) this.onLevel(level, threshold, this.calibrating ? this.quietSamples / (RATE * 3) : 1);
    }
  }
  class Downsampler {
    constructor(inputRate, emit) {
      if (!Number.isFinite(inputRate) || inputRate < RATE) throw new Error('Audio sample rate is too low.');
      this.inputRate = inputRate; this.emit = emit;
      this.phase = 0; this.sum = 0; this.count = 0;
      this.buffer = new Float32Array(512); this.used = 0; this.outputCount = 0;
    }
    push(input) {
      for (const value of input) {
        this.sum += value; this.count++; this.phase += RATE;
        if (this.phase >= this.inputRate) {
          this.phase -= this.inputRate;
          this.buffer[this.used++] = this.sum / this.count;
          this.sum = 0; this.count = 0; this.outputCount++;
          if (this.used === this.buffer.length) {
            const complete = this.buffer; this.buffer = new Float32Array(512); this.used = 0;
            this.emit(complete);
          }
        }
      }
    }
  }
  class TapGestures {
    constructor(onGesture,onPending=null) {
      this.onGesture=onGesture;this.onPending=onPending;this.windowMs=500;this.minGapMs=180;this.reset();
    }
    reset(){this.pending=null;this.count=0;this.intervalMs=null;this.lastTap=-Infinity;this.lastNow=-Infinity;}
    get deadline(){return this.pending===null?null:this.pending+this.windowMs;}
    validTime(now){
      if(!Number.isFinite(now)||now<0)return false;
      if(now<this.lastNow){this.reset();return false;}
      this.lastNow=now;return true;
    }
    finish(){
      const event={kind:['single','double','triple','quadruple'][this.count-1],count:this.count,intervalMs:this.intervalMs};
      this.pending=null;this.count=0;this.intervalMs=null;
      this.onGesture(event);
    }
    tap(now){
      if(!this.validTime(now)||now-this.lastTap<this.minGapMs)return false;
      if(this.pending!==null&&now>this.deadline)this.finish();
      this.intervalMs=this.pending===null?null:now-this.pending;
      this.lastTap=now;this.pending=now;this.count++;
      // Wait after taps 1–3 so a longer sequence cannot also fire a shorter one.
      if(this.count===4)this.finish();
      else if(this.onPending)this.onPending({count:this.count,deadline:this.deadline});
      return true;
    }
    flush(now){
      if(!this.validTime(now))return;
      if(this.pending!==null&&now>=this.deadline){
        this.finish();
      }
    }
  }
  const api = {RATE, FRAME, WINDOW, LABELS, IGNORE_KINDS, MAX_IGNORED_PER_KIND, features, Model, Detector, Downsampler, powerSpectrum, validSample, validIgnoredSound, NonTapBank, tapShape, impulseDecision, TapGestures};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.NeoTapCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
