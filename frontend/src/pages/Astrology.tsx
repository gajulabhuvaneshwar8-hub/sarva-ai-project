import { Stars } from "lucide-react";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import { ModuleHeader } from "../components/common/ModuleHeader";
import { EmptyState, StatusBanner } from "../components/common/StateViews";

const TOPICS = ["Rashi", "Nakshatra", "Kundali", "Panchang", "Graha Information", "Traditional Interpretations"];

export default function Astrology() {
  useDocumentTitle("Astrology");

  return (
    <div className="space-y-6 pb-8">
      <ModuleHeader
        icon={Stars}
        title="Astrology Assistant"
        teluguTitle="సాంప్రదాయ జ్యోతిష్యం"
        badge="Phase 12"
        subtitle="Explore traditional Indian astrology concepts, terminology, and cultural interpretations."
      />

      <StatusBanner
        tone="warning"
        title="Traditional belief disclaimer"
        description="Astrology is a traditional belief system and is not scientifically established predictive knowledge. It should not replace professional medical, financial, or legal advice. Birth details are protected as personal data."
      />

      <div className="flex flex-wrap gap-2" aria-label="Supported astrology topics">
        {TOPICS.map((topic) => (
          <span
            key={topic}
            className="rounded-full border border-surface-border bg-surface-card px-3.5 py-1.5 text-xs font-medium text-ink-secondary"
          >
            {topic}
          </span>
        ))}
      </div>

      <EmptyState
        icon={Stars}
        title="Traditional Astrology module ready"
        badge="Awaiting Phase 12 handler"
        description="No horoscope predictions are fabricated. Traditional explanations and optional privacy-protected birth-detail intake will be connected in Phase 12."
      />
    </div>
  );
}
