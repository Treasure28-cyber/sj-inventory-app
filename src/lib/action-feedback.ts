const SOUND_KEY = "sj-inventory-feedback-sound";
const VIBRATION_KEY = "sj-inventory-feedback-vibration";

export function playActionFeedback() {
  if (typeof window === "undefined") return;
  try {
    if (window.localStorage.getItem(SOUND_KEY) === "on") {
      const AudioContextClass = window.AudioContext;
      if (AudioContextClass) {
        const context = new AudioContextClass();
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.frequency.value = 660;
        gain.gain.value = 0.06;
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start();
        oscillator.stop(context.currentTime + 0.12);
        oscillator.onended = () => void context.close();
      }
    }
    if (window.localStorage.getItem(VIBRATION_KEY) === "on") navigator.vibrate?.(100);
  } catch {
    // Feedback remains visual if the browser blocks sound, vibration, or storage.
  }
}

export const actionFeedbackPreferenceKeys = { sound: SOUND_KEY, vibration: VIBRATION_KEY } as const;
