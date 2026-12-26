'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const C=require('./core.js'), {fixture,run,evaluate}=require('./test-noise.cjs');
const output=path.resolve(__dirname,'../../outputs/NeoTap');
const previous=fs.readFileSync(path.join(output,'NeoTap-0.3.0.html'),'utf8');
const source=Array.from(previous.matchAll(/<script>([\s\S]*?)<\/script>/g),m=>m[1])[0];
const old={};vm.createContext(old);vm.runInContext(source,old);
const before=evaluate(old.NeoTapCore),after=evaluate(C);
let independentNoiseCases=0,independentNoiseFalseCandidates=0;
for(const seed of [83,271,1193])for(const kind of ['fan-rise','fan-puffs','speech-like','noise-bursts','hum-on']){
  independentNoiseCases++;independentNoiseFalseCandidates+=run(fixture(kind,seed)).events.length;
}
const impacts=[];
for(const frequency of [420,1050,2100,3800]){
  const audio=fixture('fan-rise',41);
  for(const when of [6.0,7.3])for(let i=0;i<2048;i++){
    const t=i/C.RATE;
    audio[Math.round(when*C.RATE)+i]+=.16*Math.exp(-t*68)*(Math.sin(2*Math.PI*frequency*t)+.2*Math.sin(2*Math.PI*frequency*1.8*t));
  }
  impacts.push({resonanceHz:frequency,expectedImpacts:2,detectedImpacts:run(audio).events.length});
}
const report={
  version:'0.11.1',comparisonVersion:'0.3.0',audioSource:'procedurally synthesized test signals, not laptop recordings',
  signalRateHz:C.RATE,noiseFixtureSeconds:9,developmentNoiseCases:before,
  afterNoiseCases:after,positiveControlsOverFan:impacts,
  independentNoiseCases,independentNoiseFalseCandidates,
  noiseRegressionChecks:26,actualWindowsMicrophoneTested:false,actualNeoMicrophoneTested:false,
  limitations:'No claim of measured accuracy on the user laptop. Sharp unobserved impacts can still resemble taps.',
  changes:['continuously updated robust noise floors','120 Hz rumble rejection for triggering',
    'sample-aligned impulse onset','attack and decay checks','learned room-spectrum veto',
    'negative-example veto and per-corner acceptance radii','recent keyboard/mouse activity suppression']
};
process.stdout.write(JSON.stringify(report,null,2)+'\n');
