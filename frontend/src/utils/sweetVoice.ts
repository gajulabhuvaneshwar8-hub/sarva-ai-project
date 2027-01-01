/**
 * Shared browser speechSynthesis helper that strictly prioritizes sweet, warm
 * female Indian voices and explicitly skips male voices.
 */

const EXCLUDED_MALE_KEYWORDS = [
  "prabhat",
  "mohan",
  "ravi",
  "david",
  "mark",
  "george",
  "daniel",
  "male",
];

const PREFERRED_VOICE_KEYWORDS_EN = [
  "neerja",
  "shruti",
  "heera",
  "swara",
  "google हिन्दी",
  "indian english female",
  "aditi",
  "raveena",
  "aria",
  "female",
];

const PREFERRED_VOICE_KEYWORDS_TE = [
  "shruti",
  "telugu",
  "swara",
  "neerja",
  "heera",
  "google हिन्दी",
  "female",
];

function isExcludedMaleVoice(voice: SpeechSynthesisVoice): boolean {
  const name = voice.name.toLowerCase();
  return EXCLUDED_MALE_KEYWORDS.some((kw) => name.includes(kw));
}

export function pickSweetBrowserVoice(language: "en" | "te" | "both"): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const allVoices = window.speechSynthesis.getVoices();
  if (!allVoices || allVoices.length === 0) return null;

  const nonMale = allVoices.filter((v) => !isExcludedMaleVoice(v));
  const pool = nonMale.length > 0 ? nonMale : allVoices;

  const isTe = language === "te";
  const keywords = isTe ? PREFERRED_VOICE_KEYWORDS_TE : PREFERRED_VOICE_KEYWORDS_EN;
  const targetPrefix = isTe ? "te" : "en-in";

  // 1. Exact preferred sweet female voice names
  for (const kw of keywords) {
    const match = pool.find((v) => v.name.toLowerCase().includes(kw));
    if (match) return match;
  }

  // 2. Locale-matched non-male voice (en-IN / te-IN)
  const localeMatch = pool.find((v) => v.lang.toLowerCase().startsWith(targetPrefix));
  if (localeMatch) return localeMatch;

  // 3. Any non-male voice matching language family
  const familyPrefix = isTe ? "te" : "en";
  return pool.find((v) => v.lang.toLowerCase().startsWith(familyPrefix)) ?? null;
}

export function createSweetUtterance(
  text: string,
  language: "en" | "te" | "both",
  speedMultiplier = 1
): SpeechSynthesisUtterance {
  const utt = new SpeechSynthesisUtterance(text);
  utt.lang = language === "te" ? "te-IN" : "en-IN";
  const voice = pickSweetBrowserVoice(language);
  if (voice) utt.voice = voice;
  // Sweet, calm, warm tone: pitch 1.15, rate 0.92
  utt.rate = Math.max(0.6, Math.min(2, 0.92 * speedMultiplier));
  utt.pitch = 1.15;
  return utt;
}
