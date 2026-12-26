'use strict';
const assert=require('node:assert/strict'),{TapGestures}=require('./core.js');
let checks=0;
function check(name,fn){fn();checks++;console.log('PASS '+name);}
function setup(){const events=[],g=new TapGestures(e=>events.push(e));return {g,events};}
check('single tap waits for another tap before firing once',()=>{
  const {g,events}=setup();g.tap(0);g.flush(499);assert.equal(events.length,0);
  g.flush(500);g.flush(1000);assert.deepEqual(events.map(e=>e.kind),['single']);
});
check('two taps produce only a double tap, without an earlier or later single',()=>{
  const {g,events}=setup();g.tap(0);g.tap(250);g.flush(749);assert.equal(events.length,0);
  g.flush(750);g.flush(1000);
  assert.deepEqual(events,[{kind:'double',count:2,intervalMs:250}]);
});
check('an echo or duplicate callback within 180 ms cannot create a double',()=>{
  const {g,events}=setup();g.tap(0);g.tap(60);g.flush(500);
  assert.deepEqual(events.map(e=>e.kind),['single']);
});
check('separated taps produce separate single gestures',()=>{
  const {g,events}=setup();g.tap(0);g.flush(600);g.tap(900);g.flush(1500);
  assert.deepEqual(events.map(e=>e.kind),['single','single']);
});
check('pause or mode reset cancels a pending single gesture',()=>{
  const {g,events}=setup();g.tap(100);g.reset();g.flush(1000);assert.equal(events.length,0);
});
check('double taps accept both ends of the supported timing range',()=>{
  for(const gap of [180,499,500]){const {g,events}=setup();g.tap(0);g.tap(gap);g.flush(gap+500);assert.equal(events[0].kind,'double');}
});
check('a late second tap cannot be joined to the first',()=>{
  const {g,events}=setup();g.tap(0);g.tap(501);g.flush(1100);
  assert.deepEqual(events.map(e=>e.kind),['single','single']);
});
check('invalid and backwards clocks cannot emit a pending action',()=>{
  const {g,events}=setup();g.tap(NaN);g.tap(Infinity);g.tap(-1);assert.equal(events.length,0);
  g.tap(500);g.flush(100);g.flush(1200);assert.equal(events.length,0);
});
check('a third tap extends the deadline and emits only triple after the pause',()=>{
  const {g,events}=setup();g.tap(0);g.tap(300);g.flush(500);assert.equal(events.length,0);
  g.tap(700);g.flush(1199);assert.equal(events.length,0);
  g.flush(1200);g.flush(2000);assert.deepEqual(events.map(e=>e.kind),['triple']);
  assert.equal(events[0].count,3);
});
check('a fourth tap finishes immediately without any shorter gesture',()=>{
  const {g,events}=setup();for(const now of [0,250,500]){g.tap(now);assert.equal(events.length,0);}
  g.tap(750);assert.deepEqual(events.map(e=>e.kind),['quadruple']);assert.equal(events[0].count,4);
  assert.equal(g.deadline,null);g.flush(3000);assert.equal(events.length,1);
});
check('echo callbacks cannot add taps or postpone a triple result',()=>{
  const {g,events}=setup();for(const now of [0,50,250,300,500,550])g.tap(now);
  assert.equal(g.deadline,1000);g.flush(1000);
  assert.deepEqual(events.map(e=>e.kind),['triple']);
});
check('four-tap sequences accept the timing limits and report pending counts',()=>{
  for(const gap of [180,499,500]){
    const events=[],pending=[],g=new TapGestures(e=>events.push(e),e=>pending.push(e));
    for(let i=0;i<4;i++)g.tap(i*gap);
    assert.deepEqual(pending.map(e=>e.count),[1,2,3]);
    assert.equal(pending[2].deadline,2*gap+500);
    assert.deepEqual(events.map(e=>e.kind),['quadruple']);
  }
});
check('a fifth valid tap starts a fresh gesture after a quadruple',()=>{
  const {g,events}=setup();for(const now of [0,200,400,600,620,800])g.tap(now);
  g.flush(1300);assert.deepEqual(events.map(e=>e.kind),['quadruple','single']);
});
check('pause or mode reset cancels unfinished doubles and triples',()=>{
  for(const count of [2,3]){
    const {g,events}=setup();for(let i=0;i<count;i++)g.tap(i*250);
    g.reset();g.flush(2000);assert.equal(events.length,0);
  }
});
console.log(JSON.stringify({gestureTimingChecks:checks,physicalTapTimingTested:false}));
