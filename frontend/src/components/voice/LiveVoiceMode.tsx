import { useCallback, useEffect, useRef, useState } from "react";
import {
  AudioLines,
  Captions,
  CaptionsOff,
  Mic,
  MicOff,
  Pause,
  Play,
  X,
} from "lucide-react";
import { useAuth } from "../../contexts/AuthContext";
import { usePreferences } from "../../contexts/PreferencesContext";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import { sendChatMessage, synthesizeVoiceTtsApi } from "../../services/api";
import type { LanguagePreference } from "../../types/app";
import { isBrowserOffline, OFFLINE_CLOUD_MESSAGE } from "../../utils/offlineStorage";
import { createSweetUtterance } from "../../utils/sweetVoice";

type VoicePhase = "idle" | "listening" | "thinking" | "speaking" | "paused" | "error";
type VoiceModeType = "normal" | "viva" | "interview";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function cleanSpeechText(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#*_`>~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

interface LiveVoiceModeProps {
  open: boolean;
  onClose: () => void;
}

export function LiveVoiceMode({ open, onClose }: LiveVoiceModeProps) {
  const { accessToken } = useAuth();
  const { language, setLanguage } = usePreferences();
  const { activeConversationId, refreshConversations } = useWorkspace();

  const [phase, setPhase] = useState<VoicePhase>("idle");
  const [voiceMode, setVoiceMode] = useState<VoiceModeType>("normal");
  const [roleOrSubject, setRoleOrSubject] = useState("");
  const [muted, setMuted] = useState(false);
  const [showCaptions, setShowCaptions] = useState(true);
  const [userCaption, setUserCaption] = useState("");
  const [aiCaption, setAiCaption] = useState("");
  const [errorText, setErrorText] = useState<string | null>(null);
  const [convId, setConvId] = useState<string | null>(activeConversationId);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const silenceTimerRef = useRef<number | null>(null);
  const latestTranscriptRef = useRef("");
  const activeRef = useRef(false);
  const mutedRef = useRef(false);
  const pausedRef = useRef(false);
  const languageRef = useRef<LanguagePreference>(language);
  const voiceModeRef = useRef<VoiceModeType>(voiceMode);
  const roleRef = useRef<string>(roleOrSubject);

  useEffect(() => {
    voiceModeRef.current = voiceMode;
  }, [voiceMode]);

  useEffect(() => {
    roleRef.current = roleOrSubject;
  }, [roleOrSubject]);

  useEffect(() => {
    setConvId(activeConversationId);
  }, [activeConversationId]);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  const clearSilenceTimer = () => {
    if (silenceTimerRef.current !== null) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
  };

  const stopRecognition = useCallback(() => {
    clearSilenceTimer();
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.abort();
      } catch {
        // ignore abort errors
      }
    }
  }, []);

  const stopSpeaking = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current.currentTime = 0;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }, []);

  const startListeningRef = useRef<() => void>(() => { });

  const speakResponse = useCallback(
    async (text: string) => {
      if (!activeRef.current || pausedRef.current) return;
      const clean = cleanSpeechText(text).slice(0, 1400);
      if (!clean) {
        startListeningRef.current();
        return;
      }

      stopSpeaking();
      setPhase("speaking");
      setAiCaption(clean);

      const finish = () => {
        if (activeRef.current && !pausedRef.current && !mutedRef.current) {
          startListeningRef.current();
        } else if (activeRef.current) {
          setPhase("paused");
        }
      };

      // Try warm backend edge-tts voice first (NeerjaExpressive / Shruti).
      if (accessToken && !isBrowserOffline()) {
        try {
          const blob = await synthesizeVoiceTtsApi(accessToken, {
            text: clean,
            language: languageRef.current,
            explanation_style: "casual_friend",
          });
          if (!activeRef.current || pausedRef.current) return;
          const url = URL.createObjectURL(blob);
          audioUrlRef.current = url;
          const audio = audioRef.current ?? new Audio();
          audioRef.current = audio;
          audio.src = url;
          audio.onended = () => {
            if (audioUrlRef.current) {
              URL.revokeObjectURL(audioUrlRef.current);
              audioUrlRef.current = null;
            }
            finish();
          };
          audio.onerror = () => finish();
          await audio.play();
          return;
        } catch {
          // Gracefully fall back to warm browser speechSynthesis.
        }
      }

      if (!activeRef.current || pausedRef.current) return;
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        const utt = createSweetUtterance(clean, languageRef.current, 1);
        utt.onend = finish;
        utt.onerror = finish;
        window.speechSynthesis.speak(utt);
        return;
      }

      globalThis.setTimeout(finish, 2500);
    },
    [accessToken, stopSpeaking]
  );

  const submitTranscript = useCallback(
    async (transcript: string) => {
      const trimmed = transcript.trim();
      if (!trimmed || !activeRef.current || pausedRef.current) return;

      stopRecognition();
      latestTranscriptRef.current = "";
      setUserCaption(trimmed);

      if (isBrowserOffline()) {
        setErrorText(OFFLINE_CLOUD_MESSAGE);
        setPhase("error");
        return;
      }
      if (!accessToken) {
        setErrorText("Please sign in to use Live Voice Mode.");
        setPhase("error");
        return;
      }

      setPhase("thinking");
      setErrorText(null);
      try {
        const subject = roleRef.current.trim() || "Computer Science / General";
        const mode = voiceModeRef.current;
        const messageToSend =
          mode === "viva"
            ? `[VIVA EXAMINER MODE — Subject: ${subject}] Act as a strict yet encouraging university viva examiner. Ask ONE question at a time. Evaluate the student's answer below briefly (strength + improvement + score out of 10), then immediately ask the next viva question.\n\nStudent says: ${trimmed}`
            : mode === "interview"
              ? `[MOCK INTERVIEW MODE — Role: ${subject}] Act as a friendly senior interviewer. Ask ONE realistic interview question at a time. Briefly critique the candidate's answer below with a score out of 10, then ask the next question.\n\nCandidate says: ${trimmed}`
              : trimmed;

        const res = await sendChatMessage(accessToken, {
          message: messageToSend,
          conversation_id: convId,
          language_preference: languageRef.current,
          domain: mode === "viva" ? "Study Assistant" : null,
        });
        setConvId(res.conversation_id);
        void refreshConversations();

        const sections = res.assistant_message.sections_json;
        const reply =
          languageRef.current === "te"
            ? sections?.telugu || res.assistant_message.content
            : languageRef.current === "en"
              ? sections?.english || res.assistant_message.content
              : sections?.english
                ? `${sections.english}${sections.telugu ? ` ${sections.telugu}` : ""}`
                : res.assistant_message.content;

        await speakResponse(reply);
      } catch (err) {
        setErrorText(
          err instanceof Error ? err.message : "Could not get an AI response."
        );
        setPhase("error");
      }
    },
    [accessToken, convId, refreshConversations, speakResponse, stopRecognition]
  );

  const startListening = useCallback(() => {
    if (!activeRef.current || pausedRef.current || mutedRef.current) return;
    stopSpeaking();
    stopRecognition();

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setErrorText(
        "Live Voice Mode requires SpeechRecognition support (try Chrome or Edge)."
      );
      setPhase("error");
      return;
    }

    const rec = new Ctor();
    recognitionRef.current = rec;
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = languageRef.current === "te" ? "te-IN" : "en-IN";
    latestTranscriptRef.current = "";
    setErrorText(null);
    setPhase("listening");

    rec.onresult = (ev) => {
      let combined = "";
      for (let i = 0; i < ev.results.length; i += 1) {
        combined += `${ev.results[i][0]?.transcript ?? ""} `;
      }
      const clean = combined.trim();
      latestTranscriptRef.current = clean;
      setUserCaption(clean);
      clearSilenceTimer();
      if (clean) {
        silenceTimerRef.current = window.setTimeout(() => {
          void submitTranscript(latestTranscriptRef.current);
        }, 1600);
      }
    };

    rec.onerror = (ev) => {
      if (ev.error === "no-speech" && activeRef.current && !pausedRef.current) {
        return;
      }
      if (ev.error === "not-allowed") {
        setErrorText("Microphone permission was denied. Allow mic access and try again.");
        setPhase("error");
      }
    };

    rec.onend = () => {
      if (
        activeRef.current &&
        !pausedRef.current &&
        !mutedRef.current &&
        recognitionRef.current === rec
      ) {
        const pending = latestTranscriptRef.current.trim();
        if (pending) {
          void submitTranscript(pending);
        } else {
          try {
            rec.start();
          } catch {
            // ignore duplicate start
          }
        }
      }
    };

    try {
      rec.start();
    } catch {
      setPhase("paused");
    }
  }, [stopRecognition, stopSpeaking, submitTranscript]);

  startListeningRef.current = startListening;

  useEffect(() => {
    if (!open) {
      activeRef.current = false;
      pausedRef.current = false;
      stopRecognition();
      stopSpeaking();
      setPhase("idle");
      return;
    }

    activeRef.current = true;
    pausedRef.current = false;
    setMuted(false);
    setUserCaption("");
    setAiCaption("");
    setErrorText(null);
    startListening();

    return () => {
      activeRef.current = false;
      stopRecognition();
      stopSpeaking();
    };
  }, [open, startListening, stopRecognition, stopSpeaking]);

  if (!open) return null;

  const handleTogglePause = () => {
    if (pausedRef.current || phase === "paused" || phase === "error") {
      pausedRef.current = false;
      setMuted(false);
      startListening();
    } else {
      pausedRef.current = true;
      stopRecognition();
      stopSpeaking();
      setPhase("paused");
    }
  };

  const handleInterrupt = () => {
    pausedRef.current = false;
    setMuted(false);
    stopSpeaking();
    stopRecognition();
    startListening();
  };

  const handleToggleMute = () => {
    setMuted((prev) => {
      const next = !prev;
      mutedRef.current = next;
      if (next) {
        stopRecognition();
        if (phase === "listening") setPhase("paused");
      } else if (!pausedRef.current && phase !== "speaking" && phase !== "thinking") {
        startListening();
      }
      return next;
    });
  };

  const statusLabel: Record<VoicePhase, string> = {
    idle: "Starting…",
    listening: "Listening…",
    thinking: "Thinking…",
    speaking: "Speaking…",
    paused: muted ? "Mic Muted" : "Paused",
    error: "Attention Needed",
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Live Voice Mode"
      className="fixed inset-0 z-50 flex flex-col justify-between bg-neutral-950 p-6 text-white sm:p-8"
    >
      <audio ref={audioRef} className="hidden" />

      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <AudioLines className="h-5 w-5 text-white" aria-hidden="true" />
          <span className="text-sm font-semibold tracking-tight">SarvaAI Live Voice</span>
        </div>

        <div className="flex items-center gap-2">
          <div
            role="group"
            aria-label="Live voice language"
            className="inline-flex rounded-full border border-zinc-800 bg-zinc-900 p-0.5 text-xs font-semibold"
          >
            {(
              [
                { value: "en", label: "EN" },
                { value: "te", label: "TE" },
                { value: "both", label: "Both" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                aria-pressed={language === opt.value}
                onClick={() => setLanguage(opt.value)}
                className={`rounded-full px-3 py-1 transition-colors ${language === opt.value
                  ? "bg-white text-black"
                  : "text-zinc-400 hover:text-white"
                  }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowCaptions((c) => !c)}
            aria-label={showCaptions ? "Hide live captions" : "Show live captions"}
            aria-pressed={showCaptions}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-zinc-800 bg-zinc-900 text-zinc-200 hover:bg-zinc-800"
          >
            {showCaptions ? (
              <Captions className="h-4 w-4" aria-hidden="true" />
            ) : (
              <CaptionsOff className="h-4 w-4" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Live Voice Mode"
            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-zinc-800 bg-zinc-900 text-zinc-200 hover:bg-zinc-800"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Center Breathing Orb Stage */}
      <div className="flex flex-1 flex-col items-center justify-center gap-6 text-center">
        {/* Voice Mode Switcher Pill */}
        <div className="flex flex-col items-center gap-2.5">
          <div
            role="group"
            aria-label="Live voice mode"
            className="inline-flex flex-wrap justify-center rounded-full border border-zinc-800 bg-zinc-900 p-0.5 text-xs font-semibold"
          >
            {(
              [
                { id: "normal", label: "Normal Chat" },
                { id: "viva", label: "Viva Examiner" },
                { id: "interview", label: "Mock Interview" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={voiceMode === opt.id}
                onClick={() => setVoiceMode(opt.id)}
                className={`rounded-full px-3.5 py-1.5 transition-colors ${
                  voiceMode === opt.id
                    ? "bg-white text-black"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {voiceMode !== "normal" && (
            <input
              type="text"
              value={roleOrSubject}
              onChange={(e) => setRoleOrSubject(e.target.value)}
              placeholder={
                voiceMode === "viva"
                  ? "Subject (e.g., DBMS, OS, Java)…"
                  : "Target role (e.g., Software Engineer, Data Analyst)…"
              }
              className="h-9 w-72 max-w-[90vw] rounded-full border border-zinc-700 bg-zinc-900 px-4 text-center text-xs text-white placeholder:text-zinc-500 focus:border-white focus:outline-none"
            />
          )}
        </div>

        <button
          type="button"
          onClick={handleInterrupt}
          aria-label="Tap to interrupt and speak"
          className="group relative flex h-48 w-48 items-center justify-center rounded-full focus:outline-none sm:h-56 sm:w-56"
        >
          {(phase === "listening" || phase === "speaking") && (
            <span
              className="voice-orb-ring absolute inset-0 rounded-full border border-white/40"
              aria-hidden="true"
            />
          )}

          {phase === "thinking" && (
            <span
              className="voice-orb-think absolute inset-2 rounded-full border-2 border-zinc-800 border-t-white"
              aria-hidden="true"
            />
          )}

          <span
            className={`flex h-36 w-36 items-center justify-center rounded-full bg-white text-black shadow-2xl transition-transform sm:h-44 sm:w-44 ${phase === "listening"
              ? "voice-orb-listen"
              : phase === "speaking"
                ? "voice-orb-speak"
                : phase === "paused" || phase === "error"
                  ? "opacity-60"
                  : ""
              }`}
          >
            <AudioLines className="h-12 w-12 text-black" aria-hidden="true" />
          </span>
        </button>

        <div className="max-w-xl space-y-3">
          <p className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
            {statusLabel[phase]}
          </p>

          {errorText && (
            <p className="rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs text-zinc-200">
              {errorText}
            </p>
          )}

          {showCaptions && (
            <div className="space-y-2">
              {userCaption && (
                <p
                  lang={language === "te" ? "te" : undefined}
                  className="text-sm text-zinc-400 sm:text-base"
                >
                  “{userCaption}”
                </p>
              )}
              {aiCaption && (
                <p
                  lang={language === "te" ? "te" : undefined}
                  className="line-clamp-4 text-base font-medium leading-relaxed text-white sm:text-lg"
                >
                  {aiCaption}
                </p>
              )}
            </div>
          )}

          <p className="text-[11px] text-zinc-500">
            Tap the orb anytime to interrupt and speak
          </p>
        </div>
      </div>

      {/* Bottom Controls */}
      <div className="flex items-center justify-center gap-4">
        <button
          type="button"
          onClick={handleToggleMute}
          aria-pressed={muted}
          aria-label={muted ? "Unmute microphone" : "Mute microphone"}
          className={`inline-flex h-12 w-12 items-center justify-center rounded-full border transition-colors ${muted
            ? "border-white bg-white text-black"
            : "border-zinc-700 bg-zinc-900 text-white hover:bg-zinc-800"
            }`}
        >
          {muted ? <MicOff className="h-5 w-5" aria-hidden="true" /> : <Mic className="h-5 w-5" aria-hidden="true" />}
        </button>

        <button
          type="button"
          onClick={handleInterrupt}
          className="inline-flex h-12 items-center gap-2 rounded-full bg-white px-6 text-sm font-semibold text-black transition-colors hover:bg-neutral-200"
        >
          <Mic className="h-4 w-4 shrink-0 text-black" aria-hidden="true" />
          Tap to speak
        </button>

        <button
          type="button"
          onClick={handleTogglePause}
          aria-label={phase === "paused" ? "Resume voice conversation" : "Pause voice conversation"}
          className="inline-flex h-12 w-12 items-center justify-center rounded-full border border-zinc-700 bg-zinc-900 text-white transition-colors hover:bg-zinc-800"
        >
          {phase === "paused" || phase === "error" ? (
            <Play className="h-5 w-5" aria-hidden="true" />
          ) : (
            <Pause className="h-5 w-5" aria-hidden="true" />
          )}
        </button>
      </div>
    </div>
  );
}
