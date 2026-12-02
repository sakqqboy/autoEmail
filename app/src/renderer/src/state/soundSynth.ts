import type { SoundKind } from '@shared/soundPreferences'

interface Cue { notes: number[]; wave: OscillatorType; duration: number; spacing: number; volume: number; bend?: number }
const cue = (notes: number[], wave: OscillatorType, duration: number, spacing: number, volume: number, bend?: number): Cue =>
  ({ notes, wave, duration, spacing, volume, bend })

/** Original, compact Web Audio cues. Each category has ten audibly different choices. */
const PATTERNS: Record<SoundKind, Cue[]> = {
  click: [
    cue([1450], 'sine', .09, .09, .035, .54), cue([930], 'triangle', .075, .08, .027, .7),
    cue([1800], 'square', .045, .05, .012, .45), cue([540], 'sine', .11, .11, .032, .68),
    cue([1180], 'sawtooth', .06, .06, .014, 1.3), cue([420], 'triangle', .065, .07, .025, .52),
    cue([2200], 'sine', .065, .07, .022, .75), cue([760], 'sine', .12, .12, .03, 1.5),
    cue([1360, 1040], 'triangle', .045, .055, .02, .7), cue([610], 'triangle', .1, .1, .022, .82)
  ],
  request: [
    cue([660, 880], 'sine', .18, .16, .032), cue([523, 784], 'triangle', .22, .21, .026),
    cue([440, 587, 880], 'sine', .15, .14, .028), cue([988], 'triangle', .48, .48, .025, .92),
    cue([392, 494, 659], 'sine', .2, .17, .028), cue([784, 988], 'square', .11, .17, .011),
    cue([740, 554, 740], 'triangle', .12, .14, .024), cue([523, 659, 784], 'sine', .19, .13, .028),
    cue([587, 880], 'triangle', .28, .25, .022), cue([880, 660, 880], 'sine', .11, .13, .026)
  ],
  message: [
    cue([900], 'sine', .16, .16, .032, .68), cue([784, 1047], 'sine', .11, .12, .024),
    cue([520], 'triangle', .21, .21, .028, 1.4), cue([1320], 'sine', .13, .13, .026),
    cue([660, 880], 'square', .07, .105, .01), cue([698, 1047], 'triangle', .14, .16, .023),
    cue([440, 660, 880], 'sine', .1, .1, .022), cue([1100, 1480], 'sine', .09, .11, .022),
    cue([587], 'sine', .24, .24, .03, .9), cue([988, 740], 'triangle', .09, .12, .022)
  ],
  announcement: [
    cue([523, 659, 784, 1047], 'sine', .22, .17, .027), cue([784, 988, 1175], 'triangle', .28, .24, .023),
    cue([392, 523, 659, 784], 'sine', .2, .16, .028), cue([523, 659, 784], 'triangle', .3, .22, .025),
    cue([440, 554, 659, 880], 'sine', .17, .18, .026), cue([698, 880, 1047], 'square', .13, .2, .009),
    cue([330, 495, 660, 990], 'triangle', .23, .19, .022), cue([880, 660, 880, 1175], 'sine', .18, .2, .025),
    cue([494, 587, 740, 988], 'sine', .24, .18, .026), cue([1047, 784, 1175], 'triangle', .28, .25, .023)
  ],
  workday: [
    cue([784, 659, 523], 'sine', .29, .24, .026), cue([659, 554, 440], 'triangle', .31, .28, .022),
    cue([1047, 784, 659], 'sine', .23, .25, .025), cue([880, 660], 'triangle', .36, .39, .022),
    cue([587, 494], 'sine', .38, .35, .026), cue([740, 554, 440], 'triangle', .25, .26, .024),
    cue([523], 'sine', .65, .65, .028, .75), cue([784, 659, 587, 440], 'sine', .23, .22, .022),
    cue([988, 740, 587], 'triangle', .3, .3, .02), cue([698, 523], 'sine', .41, .42, .023)
  ]
}

export function scheduleInterfaceSound(audio: BaseAudioContext, kind: SoundKind, choice: number): void {
  const pattern = PATTERNS[kind][choice] ?? PATTERNS[kind][0]
  for (const [index, frequency] of pattern.notes.entries()) {
    const at = audio.currentTime + index * pattern.spacing
    const gain = audio.createGain()
    gain.gain.setValueAtTime(.0001, at)
    gain.gain.exponentialRampToValueAtTime(pattern.volume, at + Math.min(.01, pattern.duration / 5))
    gain.gain.exponentialRampToValueAtTime(.0001, at + pattern.duration)
    gain.connect(audio.destination)
    const tone = audio.createOscillator()
    tone.type = pattern.wave
    tone.frequency.setValueAtTime(frequency, at)
    if (pattern.bend) tone.frequency.exponentialRampToValueAtTime(frequency * pattern.bend, at + pattern.duration * .85)
    tone.connect(gain)
    tone.onended = () => { tone.disconnect(); gain.disconnect() }
    tone.start(at)
    tone.stop(at + pattern.duration + .005)
  }
}
