/**
 * Shared browser speechSynthesis helper that prefers warm, sweet female Indian
 * voices (Neerja, Heera, Shruti, Swara) with calm pacing and gentle warmth.
 */

const PREFERRED_VOICE_KEYWORDS_EN = [
  "neerja",
  "heera",
  "swara",
  "aditi",
  "raveena",
  "google uk english female",
  "aria",
  "jenny",
  "samantha",
];

const PREFERRED_VOICE_KEYWORDS_TE = ["shruti", "telugu", "swara", "neerja"];

export function pickSweetBrowserVoice(language: "en" | "te" | "both"): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices || voices.length === 0) return null;

  const isTe = language === "te";
  const keywords = isTe ? PREFERRED_VOICE_KEYWORDS_TE : PREFERRED_VOICE_KEYWORDS_EN;
  const targetPrefix = isTe ? "te" : "en-in";

  // 1. Exact preferred warm female voice names
  for (const kw of keywords) {
    const match = voices.find((v) => v.name.toLowerCase().includes(kw));
    if (match) return match;
  }

  // 2. Any voice matching locale (en-IN / te-IN)
  const localeMatch = voices.find((v) => v.lang.toLowerCase().startsWith(targetPrefix));
  if (localeMatch) return localeMatch;

  // 3. Fallback to any Telugu or English voice
  const familyPrefix = isTe ? "te" : "en";
  return voices.find((v) => v.lang.toLowerCase().startsWith(familyPrefix)) ?? null;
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
  // Calm, warm, sweet default prosody: rate 0.94, pitch 1.08
  utt.rate = Math.max(0.6, Math.min(2, 0.94 * speedMultiplier));
  utt.pitch = 1.08;
  return utt;
}
