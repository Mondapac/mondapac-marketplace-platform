// Plays the panels' ringing sounds (`sounds.ts`) with the Web Audio API. Browsers keep audio
// suspended until the user has clicked or typed on the page; `play` then reports `false`, and the
// panel says that its sound is blocked.

import { soundSamples, type ChimeSound } from './sounds.ts';

type AudioContextClass = new () => AudioContext;

export interface Chime {
  /** Whether the browser lets the page play sound now (false until a click on most browsers). */
  ready(): boolean;
  /** Call from a click or key handler: lets later sounds play. True when sound is now allowed. */
  unlock(): Promise<boolean>;
  /**
   * Plays a sound once, at a share of its full volume (0 to 1); a sound still playing is replaced,
   * never played over. False when the browser does not allow sound yet, or has no audio.
   */
  play(sound: ChimeSound, volume?: number): Promise<boolean>;
}

/** How long `resume` may take before the browser is taken to be blocking sound. */
const RESUME_WAIT_MILLISECONDS = 250;

function audioClass(): AudioContextClass | null {
  if (typeof window === 'undefined') return null;
  const scope = window as unknown as {
    AudioContext?: AudioContextClass;
    webkitAudioContext?: AudioContextClass;
  };
  return scope.AudioContext ?? scope.webkitAudioContext ?? null;
}

export function createChime(): Chime {
  let context: AudioContext | null = null;
  let playing: { readonly source: AudioBufferSourceNode; readonly gain: GainNode } | null = null;
  const buffers = new Map<ChimeSound, AudioBuffer>();

  function ensure(): AudioContext | null {
    if (context !== null) return context;
    const Audio = audioClass();
    if (Audio === null) return null;
    try {
      context = new Audio();
    } catch {
      return null;
    }
    return context;
  }

  async function resume(audio: AudioContext): Promise<boolean> {
    if (audio.state === 'running') return true;
    // Without a user gesture some browsers leave `resume` pending instead of rejecting it.
    await Promise.race([
      audio.resume().catch(() => undefined),
      new Promise((done) => setTimeout(done, RESUME_WAIT_MILLISECONDS)),
    ]);
    return (audio.state as string) === 'running';
  }

  /** The sound's samples, computed the first time it plays and kept. */
  function bufferOf(audio: AudioContext, sound: ChimeSound): AudioBuffer {
    const kept = buffers.get(sound);
    if (kept !== undefined) return kept;
    const samples = soundSamples(sound, audio.sampleRate);
    const buffer = audio.createBuffer(1, samples.length, audio.sampleRate);
    buffer.copyToChannel(samples, 0);
    buffers.set(sound, buffer);
    return buffer;
  }

  return {
    ready() {
      return context?.state === 'running';
    },
    async unlock() {
      const audio = ensure();
      return audio === null ? false : resume(audio);
    },
    async play(sound, volume = 1) {
      const audio = ensure();
      if (audio === null || !(await resume(audio))) return false;
      if (playing !== null) {
        // Faded out in a few milliseconds: a sound cut off at once clicks.
        playing.gain.gain.setTargetAtTime(0, audio.currentTime, 0.004);
        playing.source.stop(audio.currentTime + 0.02);
      }
      const source = audio.createBufferSource();
      const gain = audio.createGain();
      source.buffer = bufferOf(audio, sound);
      gain.gain.value = Math.min(1, Math.max(0, volume));
      source.connect(gain).connect(audio.destination);
      source.onended = () => {
        if (playing?.source === source) playing = null;
      };
      source.start();
      playing = { source, gain };
      return true;
    },
  };
}
