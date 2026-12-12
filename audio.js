/**
 * Synchronized 24-second Orchestral Pop Arrangement
 * Inspired by Harry Styles - "Coming Up Roses" (Bb Major, ~88 BPM)
 * Progression: Bbmaj7 -> Ebmaj7 -> Cm7 -> F7
 *
 * Also supports playing a custom MP3/WAV (e.g., `assets/music.mp3`) if provided.
 */
class SoundtrackPlayer {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.reverbNode = null;
    this.inputBus = null;
    this.isMuted = false;
    this.customAudio = null;
    this.customAudioUrl = null;
    this.scheduledNodes = [];
    this.noteTimers = [];
    this._buildComingUpRosesArrangement();
  }

  _ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.isMuted ? 0 : 0.90;

      this.reverbNode = this._createReverb(2.8, 2.2);
      const dryGain = this.ctx.createGain();
      dryGain.gain.value = 0.62;
      const wetGain = this.ctx.createGain();
      wetGain.gain.value = 0.40;

      this.inputBus = this.ctx.createGain();
      this.inputBus.connect(dryGain);
      this.inputBus.connect(this.reverbNode);
      this.reverbNode.connect(wetGain);

      dryGain.connect(this.masterGain);
      wetGain.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  _createReverb(durationSec, decay) {
    const rate = this.ctx.sampleRate;
    const length = Math.floor(rate * durationSec);
    const impulse = this.ctx.createBuffer(2, length, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        const env = Math.pow(1 - i / length, decay);
        data[i] = (Math.random() * 2 - 1) * env;
      }
    }
    const convolver = this.ctx.createConvolver();
    convolver.buffer = impulse;
    return convolver;
  }

  _midiToFreq(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  _buildComingUpRosesArrangement() {
    // 88 BPM -> 1 beat = 0.6818s, 1 bar (4 beats) = 2.727s
    const beat = 60 / 88;
    const chords = [
      // [barIndex, bassMidi, chordMidis, melodyPhrases]
      // Bar 0 (0.0 - 2.7s): Bbmaj7
      [0, 46, [58, 62, 65, 69], [[0, 74, 1.5], [1.5, 72, 1.0], [2.5, 70, 1.4]]],
      // Bar 1 (2.7 - 5.4s): Ebmaj7
      [1, 51, [58, 63, 67, 70], [[0, 72, 1.4], [1.5, 74, 1.0], [2.5, 75, 1.5]]],
      // Bar 2 (5.4 - 8.1s): Cm7
      [2, 48, [60, 63, 67, 70], [[0, 74, 1.5], [1.5, 72, 1.0], [2.5, 70, 1.4]]],
      // Bar 3 (8.1 - 10.9s): F7
      [3, 41, [57, 60, 63, 69], [[0, 69, 1.5], [1.5, 70, 1.0], [2.5, 72, 1.4]]],

      // Bar 4 (10.9 - 13.6s): Bbmaj7 (Gift Box opens!)
      [4, 46, [58, 62, 65, 69], [[0, 74, 1.2], [1.0, 77, 1.2], [2.0, 79, 1.5], [3.2, 77, 0.8]]],
      // Bar 5 (13.6 - 16.3s): Ebmaj7 (Flower blooms!)
      [5, 51, [58, 63, 67, 70], [[0, 79, 1.2], [1.0, 82, 1.4], [2.5, 79, 1.4]]],
      // Bar 6 (16.3 - 19.0s): Cm7 (Stream photo enters!)
      [6, 48, [60, 63, 67, 70], [[0, 77, 1.2], [1.2, 75, 1.2], [2.5, 74, 1.4]]],
      // Bar 7 (19.0 - 21.8s): F7 -> Bbmaj7
      [7, 41, [57, 60, 63, 69], [[0, 72, 1.2], [1.2, 74, 1.2], [2.5, 77, 1.8]]],
      // Bar 8 (21.8 - 24.0s): Final resolving Bbmaj9
      [8, 46, [58, 62, 65, 69, 72], [[0, 74, 2.4]]],
    ];

    this.pianoScore = [];
    this.stringScore = [];

    for (const [bar, bass, notes, melody] of chords) {
      const barStart = bar * 4 * beat;
      if (barStart >= 23.5) continue;

      // Warm rhythmic bass pulse on beats 1 and 3 (gives the disco-ballad sway)
      this.pianoScore.push([barStart, bass, 0.46, beat * 1.8]);
      if (bar < 8) {
        this.pianoScore.push([barStart + beat * 2, bass, 0.36, beat * 1.6]);
      }

      // Lush piano chord voicings
      notes.forEach((m, idx) => {
        this.pianoScore.push([barStart + idx * 0.03, m, 0.32, beat * 3.4]);
      });

      // Orchestral string swell per bar (stronger from bar 3 onward)
      const strLevel = bar >= 4 ? 0.16 : 0.10;
      this.stringScore.push([barStart, notes[0], strLevel, beat * 3.8]);
      this.stringScore.push([barStart, notes[2], strLevel * 0.9, beat * 3.8]);

      // Lead vocal-like melody
      for (const [bOff, mNote, bDur] of melody) {
        const t = barStart + bOff * beat;
        if (t < 23.2) {
          this.pianoScore.push([t, mNote, 0.54, bDur * beat]);
        }
      }
    }
  }

  _triggerPianoNote(midi, velocity, duration) {
    if (!this.ctx || !this.inputBus) return;
    const now = this.ctx.currentTime;
    const freq = this._midiToFreq(midi);

    const noteGain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(freq * 4.5, 3400), now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(freq * 1.4, 300), now + duration);

    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    osc1.type = 'sine';
    osc2.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, now);
    osc2.frequency.setValueAtTime(freq + 0.3, now);

    const g1 = this.ctx.createGain();
    const g2 = this.ctx.createGain();
    g1.gain.value = 0.68;
    g2.gain.value = 0.32;

    osc1.connect(g1);
    osc2.connect(g2);
    g1.connect(filter);
    g2.connect(filter);
    filter.connect(noteGain);
    noteGain.connect(this.inputBus);

    const peak = velocity * 0.25;
    noteGain.gain.setValueAtTime(0.0001, now);
    noteGain.gain.linearRampToValueAtTime(peak, now + 0.022);
    noteGain.gain.exponentialRampToValueAtTime(peak * 0.45, now + 0.45);
    noteGain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + duration + 0.05);
    osc2.stop(now + duration + 0.05);

    this.scheduledNodes.push(osc1, osc2);
  }

  _triggerStringPad(midi, level, duration) {
    if (!this.ctx || !this.inputBus) return;
    const now = this.ctx.currentTime;
    const freq = this._midiToFreq(midi);

    const padGain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1050, now);

    const oscA = this.ctx.createOscillator();
    const oscB = this.ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscB.type = 'sawtooth';
    oscA.frequency.setValueAtTime(freq - 0.5, now);
    oscB.frequency.setValueAtTime(freq + 0.5, now);

    oscA.connect(filter);
    oscB.connect(filter);
    filter.connect(padGain);
    padGain.connect(this.inputBus);

    const attack = Math.min(0.65, duration * 0.3);
    const release = Math.min(0.85, duration * 0.35);
    padGain.gain.setValueAtTime(0.0001, now);
    padGain.gain.linearRampToValueAtTime(level * 0.14, now + attack);
    padGain.gain.setValueAtTime(level * 0.14, Math.max(now + attack, now + duration - release));
    padGain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    oscA.start(now);
    oscB.start(now);
    oscA.stop(now + duration + 0.06);
    oscB.stop(now + duration + 0.06);

    this.scheduledNodes.push(oscA, oscB);
  }

  setCustomAudio(fileOrUrl) {
    this.stop();
    if (this.customAudioUrl && this.customAudioUrl.startsWith('blob:')) {
      URL.revokeObjectURL(this.customAudioUrl);
    }
    if (!fileOrUrl) {
      this.customAudio = null;
      this.customAudioUrl = null;
      return;
    }
    const url = typeof fileOrUrl === 'string' ? fileOrUrl : URL.createObjectURL(fileOrUrl);
    this.customAudioUrl = url;
    this.customAudio = new Audio(url);
    this.customAudio.loop = false;
    this.customAudio.muted = this.isMuted;
    this.customAudio.volume = 0.85;
  }

  playFrom(offsetSec = 0) {
    this.stop();

    if (this.customAudio) {
      this.customAudio.currentTime = Math.max(0, offsetSec);
      this.customAudio.muted = this.isMuted;
      this.customAudio.play().catch(() => {});
      return;
    }

    this._ensureContext();

    for (const [noteTime, midi, vel, dur] of this.pianoScore) {
      const delayMs = (noteTime - offsetSec) * 1000;
      if (delayMs >= -80) {
        const id = window.setTimeout(() => this._triggerPianoNote(midi, vel, dur), Math.max(0, delayMs));
        this.noteTimers.push(id);
      }
    }

    for (const [padTime, midi, lvl, dur] of this.stringScore) {
      const delayMs = (padTime - offsetSec) * 1000;
      if (delayMs >= -120) {
        const id = window.setTimeout(() => this._triggerStringPad(midi, lvl, dur), Math.max(0, delayMs));
        this.noteTimers.push(id);
      }
    }
  }

  stop() {
    for (const id of this.noteTimers) {
      clearTimeout(id);
    }
    this.noteTimers = [];

    for (const node of this.scheduledNodes) {
      try {
        node.stop();
      } catch (_) {}
    }
    this.scheduledNodes = [];

    if (this.customAudio) {
      this.customAudio.pause();
    }
  }

  setMuted(muted) {
    this.isMuted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.90, this.ctx.currentTime, 0.04);
    }
    if (this.customAudio) {
      this.customAudio.muted = muted;
    }
  }
}
