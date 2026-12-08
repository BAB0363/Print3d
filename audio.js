let audioCtx = null;
let stepperOsc = null;
let stepperGain = null;
let fanNode = null;
let fanGain = null;

export function initAudio() {
  if (audioCtx) return;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  audioCtx = new AC();

  stepperOsc = audioCtx.createOscillator();
  stepperOsc.type = 'triangle';
  stepperOsc.frequency.value = 180;
  stepperGain = audioCtx.createGain();
  stepperGain.gain.value = 0;

  const filter = audioCtx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = 540;
  filter.Q.value = 2.6;

  stepperOsc.connect(filter);
  filter.connect(stepperGain);
  stepperGain.connect(audioCtx.destination);
  stepperOsc.start();

  const bufSize = audioCtx.sampleRate * 2;
  const buf = audioCtx.createBuffer(1, bufSize, audioCtx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < bufSize; i++) data[i] = Math.random() * 2 - 1;
  fanNode = audioCtx.createBufferSource();
  fanNode.buffer = buf;
  fanNode.loop = true;

  const fanFilter = audioCtx.createBiquadFilter();
  fanFilter.type = 'lowpass';
  fanFilter.frequency.value = 340;
  fanGain = audioCtx.createGain();
  fanGain.gain.value = 0;

  fanNode.connect(fanFilter);
  fanFilter.connect(fanGain);
  fanGain.connect(audioCtx.destination);
  fanNode.start();
}

export function updateAudio(activeP, vx, vz, soundOn) {
  if (!audioCtx || !soundOn) {
    if (stepperGain && audioCtx) stepperGain.gain.setTargetAtTime(0, audioCtx.currentTime, 0.08);
    if (fanGain && audioCtx) fanGain.gain.setTargetAtTime(0, audioCtx.currentTime, 0.08);
    return;
  }
  if (audioCtx.state === 'suspended') audioCtx.resume();
  const now = audioCtx.currentTime;
  if (activeP.status === 'printing' || activeP.status === 'homing') {
    const speed = Math.hypot(vx, vz);
    const freq = 145 + Math.min(speed * 135, 760);
    stepperOsc.frequency.setTargetAtTime(freq, now, 0.03);
    stepperGain.gain.setTargetAtTime(0.025, now, 0.06);
    fanGain.gain.setTargetAtTime(activeP.currentLayer > 1 ? 0.018 : 0.006, now, 0.2);
  } else if (activeP.status === 'heating') {
    stepperGain.gain.setTargetAtTime(0, now, 0.08);
    fanGain.gain.setTargetAtTime(0.010, now, 0.2);
  } else {
    stepperGain.gain.setTargetAtTime(0, now, 0.1);
    fanGain.gain.setTargetAtTime(0, now, 0.15);
  }
}
