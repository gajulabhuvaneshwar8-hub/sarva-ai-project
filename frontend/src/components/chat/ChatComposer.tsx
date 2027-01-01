import { useEffect, useId, useRef, useState, type DragEvent, type FormEvent } from "react";
import {
  AlertCircle,
  ArrowUp,
  AudioLines,
  Camera,
  FileText,
  ImagePlus,
  Mic,
  MicOff,
  Paperclip,
  Square,
  X,
} from "lucide-react";
import { ALLOWED_UPLOAD_EXTENSIONS } from "../../data/navigation";
import { usePreferences } from "../../contexts/PreferencesContext";
import { useToast } from "../../contexts/ToastContext";
import { useVoiceInput } from "../../hooks/useVoiceInput";
import type { AttachedFileItem } from "../../types/app";
import { formatFileSize, validateSelectedFiles } from "../../utils/files";
import { CameraCapture } from "../vision/CameraCapture";
import { LiveVoiceMode } from "../voice/LiveVoiceMode";

const MAX_VISION_BYTES = 10 * 1024 * 1024;
const VISION_IMAGE_ACCEPT = "image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp";

interface ChatComposerProps {
  value?: string;
  onValueChange?: (val: string) => void;
  placeholder?: string;
  attachments: AttachedFileItem[];
  onAddAttachments: (files: AttachedFileItem[]) => void;
  onRemoveAttachment: (id: string) => void;
  onSubmit: (prompt: string) => void;
  onVisionSubmit?: (file: File, prompt: string) => void;
  isGenerating?: boolean;
  onStop?: () => void;
  size?: "large" | "compact";
  submitLabel?: string;
}

export function ChatComposer({
  value,
  onValueChange,
  placeholder = "Ask anything in English or Telugu — attach an image, speak, or upload a file…",
  attachments,
  onAddAttachments,
  onRemoveAttachment,
  onSubmit,
  onVisionSubmit,
  isGenerating = false,
  onStop,
  size = "compact",
  submitLabel = "Send question",
}: ChatComposerProps) {
  const [internalText, setInternalText] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [visionModalOpen, setVisionModalOpen] = useState(false);
  const [liveVoiceOpen, setLiveVoiceOpen] = useState(false);
  const [showLiveCamera, setShowLiveCamera] = useState(false);
  const [visionFile, setVisionFile] = useState<File | null>(null);
  const [visionPreviewUrl, setVisionPreviewUrl] = useState<string | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const visionFileInputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const hintId = useId();

  const { language } = usePreferences();
  const { pushToast } = useToast();

  const text = value !== undefined ? value : internalText;
  const setText = (next: string) => {
    if (onValueChange) onValueChange(next);
    else setInternalText(next);
  };

  useEffect(() => {
    return () => {
      if (visionPreviewUrl) URL.revokeObjectURL(visionPreviewUrl);
    };
  }, [visionPreviewUrl]);

  const clearVisionFile = () => {
    if (visionPreviewUrl) URL.revokeObjectURL(visionPreviewUrl);
    setVisionPreviewUrl(null);
    setVisionFile(null);
  };

  const attachVisionImage = (file: File) => {
    const ext = file.name.toLowerCase();
    const validType =
      file.type.startsWith("image/") ||
      ext.endsWith(".png") ||
      ext.endsWith(".jpg") ||
      ext.endsWith(".jpeg") ||
      ext.endsWith(".webp");
    if (!validType) {
      pushToast({
        title: "Unsupported image",
        description: "Please choose a PNG, JPEG, or WebP image.",
        variant: "error",
      });
      return;
    }
    if (file.size === 0 || file.size > MAX_VISION_BYTES) {
      pushToast({
        title: "Image too large",
        description: "Image must be non-empty and under 10 MB.",
        variant: "error",
      });
      return;
    }
    if (visionPreviewUrl) URL.revokeObjectURL(visionPreviewUrl);
    setVisionFile(file);
    setVisionPreviewUrl(URL.createObjectURL(file));
    setShowLiveCamera(false);
    setVisionModalOpen(false);
    textareaRef.current?.focus();
  };

  const voice = useVoiceInput({
    language,
    onTranscript: (transcript) => {
      const next = text.trim() ? `${text.trim()} ${transcript}` : transcript;
      setText(next);
      pushToast({
        title: "Voice captured",
        description: "Transcribed text was added to the input box.",
        variant: "success",
      });
      textareaRef.current?.focus();
    },
  });

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const maxHeight = size === "large" ? 220 : 160;
    el.style.height = `${Math.min(el.scrollHeight, maxHeight)}px`;
  }, [text, size]);

  const handleFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const { accepted, rejected } = validateSelectedFiles(fileList);
    if (accepted.length > 0) {
      onAddAttachments(accepted);
      pushToast({
        title: `${accepted.length} file${accepted.length > 1 ? "s" : ""} attached`,
        description: "Validated locally.",
        variant: "info",
      });
    }
    if (rejected.length > 0) {
      pushToast({
        title: `${rejected.length} file${rejected.length > 1 ? "s" : ""} rejected`,
        description: rejected.map((r) => `${r.name}: ${r.reason}`).join(" "),
        variant: "error",
      });
    }
  };

  const handleDrop = (event: DragEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsDragging(false);
    handleFiles(event.dataTransfer.files);
  };

  const canSubmit = (text.trim().length > 0 || Boolean(visionFile)) && !isGenerating;

  const handleSubmit = (event?: FormEvent) => {
    event?.preventDefault();
    if (!canSubmit) return;
    const prompt = text.trim();
    if (visionFile && onVisionSubmit) {
      onVisionSubmit(
        visionFile,
        prompt || "Describe and explain this image clearly."
      );
      clearVisionFile();
      setText("");
      return;
    }
    if (!prompt) return;
    onSubmit(prompt);
    setText("");
  };

  return (
    <div className="space-y-2">
      {/* Compact inline Vision / Camera modal panel */}
      {visionModalOpen && (
        <div
          role="dialog"
          aria-label="Attach image for Vision AI"
          className="rounded-2xl border border-zinc-300 bg-white p-4 shadow-md dark:border-zinc-700 dark:bg-zinc-950"
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
              <Camera className="h-4 w-4" aria-hidden="true" />
              <span>Vision AI — Snap or Upload Image</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowLiveCamera(false);
                setVisionModalOpen(false);
              }}
              aria-label="Close image picker"
              className="rounded-lg p-1 text-ink-secondary hover:bg-surface-subtle hover:text-ink-primary"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {showLiveCamera ? (
            <CameraCapture
              maxBytes={MAX_VISION_BYTES}
              maxSizeMb={10}
              autoStart
              onCapture={attachVisionImage}
              onClose={() => setShowLiveCamera(false)}
            />
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setShowLiveCamera(true)}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-neutral-900 px-4 text-xs font-semibold text-white transition-colors hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200"
              >
                <Camera className="h-4 w-4 shrink-0 text-current" aria-hidden="true" />
                Open Camera
              </button>
              <button
                type="button"
                onClick={() => visionFileInputRef.current?.click()}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-surface-border bg-surface-bg px-4 text-xs font-semibold text-ink-primary transition-colors hover:bg-surface-subtle"
              >
                <ImagePlus className="h-4 w-4 shrink-0 text-current" aria-hidden="true" />
                Upload Image
              </button>
            </div>
          )}

          <input
            ref={visionFileInputRef}
            type="file"
            accept={VISION_IMAGE_ACCEPT}
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) attachVisionImage(f);
              e.target.value = "";
            }}
          />
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={`rounded-2xl border bg-white transition-colors dark:bg-zinc-900/90 ${
          isDragging
            ? "border-zinc-500 ring-2 ring-zinc-400/20 shadow-sm dark:border-zinc-400"
            : "border-zinc-200 shadow-sm hover:border-zinc-300 focus-within:border-zinc-400 focus-within:shadow-md dark:border-zinc-800 dark:shadow-none dark:hover:border-zinc-700 dark:focus-within:border-zinc-600"
        }`}
      >
        <label htmlFor={inputId} className="visually-hidden">
          Ask SarvaAI a question
        </label>

        {(attachments.length > 0 || visionFile) && (
          <ul
            className="flex flex-wrap gap-2 border-b border-surface-border px-4 py-3"
            aria-label="Attached files"
          >
            {visionFile && (
              <li className="flex items-center gap-2 rounded-lg border border-zinc-300 bg-surface-bg px-2.5 py-1.5 text-xs dark:border-zinc-700">
                {visionPreviewUrl && (
                  <img
                    src={visionPreviewUrl}
                    alt="Selected vision upload"
                    className="h-6 w-6 rounded object-cover"
                  />
                )}
                <span className="max-w-[160px] truncate font-medium text-ink-primary">
                  {visionFile.name}
                </span>
                <span className="text-ink-secondary">Vision</span>
                <button
                  type="button"
                  onClick={clearVisionFile}
                  aria-label="Remove vision image"
                  className="rounded p-0.5 text-ink-secondary hover:bg-surface-subtle hover:text-ink-primary"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </li>
            )}

            {attachments.map((file) => (
              <li
                key={file.id}
                className="flex items-center gap-2 rounded-lg border border-surface-border bg-surface-bg px-2.5 py-1.5 text-xs"
              >
                <FileText className="h-3.5 w-3.5 shrink-0 text-ink-primary" aria-hidden="true" />
                <span className="max-w-[180px] truncate font-medium text-ink-primary">
                  {file.name}
                </span>
                <span className="text-ink-secondary">{formatFileSize(file.sizeBytes)}</span>
                <button
                  type="button"
                  onClick={() => onRemoveAttachment(file.id)}
                  aria-label={`Remove ${file.name}`}
                  className="rounded p-0.5 text-ink-secondary hover:bg-surface-subtle hover:text-ink-primary"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className={size === "large" ? "p-4 pb-2" : "px-4 pt-3 pb-2"}>
          <textarea
            ref={textareaRef}
            id={inputId}
            rows={size === "large" ? 3 : 2}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSubmit();
              }
            }}
            aria-describedby={hintId}
            placeholder={
              visionFile
                ? "Ask a question about this image (or press Send to analyze)…"
                : placeholder
            }
            className={`w-full resize-none bg-transparent text-ink-primary placeholder:text-ink-secondary focus:outline-none ${
              size === "large" ? "text-base leading-relaxed min-h-[84px]" : "text-sm leading-relaxed min-h-[48px]"
            }`}
          />
        </div>

        {voice.error && (
          <div
            role="alert"
            className="mx-4 mb-2 flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200"
          >
            <span className="flex items-center gap-1.5">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {voice.error}
            </span>
            <button
              type="button"
              onClick={voice.clearError}
              aria-label="Dismiss voice error"
              className="rounded p-0.5 hover:bg-amber-200/50"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-surface-border/70 px-3 py-2.5 sm:px-4">
          <div className="flex items-center gap-1.5">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={ALLOWED_UPLOAD_EXTENSIONS.join(",")}
              className="sr-only"
              onChange={(e) => {
                handleFiles(e.target.files);
                e.target.value = "";
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              aria-label="Upload file"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-surface-border bg-surface-bg px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink-primary sm:px-3"
            >
              <Paperclip className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Upload</span>
            </button>

            <button
              type="button"
              onClick={() => setVisionModalOpen((open) => !open)}
              aria-pressed={visionModalOpen || Boolean(visionFile)}
              aria-label="Open camera or upload image for Vision AI"
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors sm:px-3 ${
                visionModalOpen || visionFile
                  ? "border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-black"
                  : "border-surface-border bg-surface-bg text-ink-secondary hover:bg-surface-subtle hover:text-ink-primary"
              }`}
            >
              <Camera className="h-3.5 w-3.5 shrink-0 text-current" aria-hidden="true" />
              <span className="hidden sm:inline">Image</span>
            </button>

            <button
              type="button"
              onClick={voice.toggleListening}
              aria-pressed={voice.isListening}
              aria-label={voice.isListening ? "Stop voice input" : "Start voice input"}
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors sm:px-3 ${
                voice.isListening
                  ? "border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-black"
                  : "border-surface-border bg-surface-bg text-ink-secondary hover:bg-surface-subtle hover:text-ink-primary"
              }`}
            >
              {voice.isListening ? (
                <>
                  <MicOff className="h-3.5 w-3.5 shrink-0 text-current" aria-hidden="true" />
                  <span>Listening…</span>
                </>
              ) : (
                <>
                  <Mic className="h-3.5 w-3.5 shrink-0 text-current" aria-hidden="true" />
                  <span className="hidden sm:inline">Voice</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setLiveVoiceOpen(true)}
              aria-label="Open hands-free Live Voice Mode"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-neutral-900 px-2.5 text-xs font-semibold text-white transition-colors hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200 sm:px-3"
            >
              <AudioLines className="h-3.5 w-3.5 shrink-0 text-current" aria-hidden="true" />
              <span className="hidden sm:inline">Live</span>
            </button>

            <span id={hintId} className="hidden lg:inline-block pl-2 text-[11px] text-ink-secondary">
              {isDragging ? "Drop files to attach" : "Enter to send · Shift+Enter for new line"}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <span className="rounded-md bg-surface-subtle px-2 py-1 text-[11px] font-medium text-ink-secondary">
              {language === "both" ? "EN + TE" : language === "te" ? "Telugu" : "English"}
            </span>

            {isGenerating && onStop ? (
              <button
                type="button"
                onClick={onStop}
                aria-label="Stop generating"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-neutral-900 px-3 text-xs font-semibold text-white transition-colors hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200"
              >
                <Square className="h-3 w-3 fill-current text-current" aria-hidden="true" />
                Stop
              </button>
            ) : (
              <button
                type="submit"
                disabled={!canSubmit}
                aria-label={submitLabel}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-neutral-900 text-white shadow-sm transition-colors hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-white dark:text-black dark:hover:bg-neutral-200"
              >
                <ArrowUp className="h-4 w-4 text-current" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </form>

      <LiveVoiceMode open={liveVoiceOpen} onClose={() => setLiveVoiceOpen(false)} />
    </div>
  );
}
