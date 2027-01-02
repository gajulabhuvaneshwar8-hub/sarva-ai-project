"""Pydantic schemas for the Phase 7 Study Assistant endpoints (/api/v1/study)."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class StudyStatusResponse(BaseModel):
    configured: bool
    provider: str
    model: str
    missing_env_vars: list[str]
    btech_formats: list[str]
    mba_formats: list[str]


class StudyGenerateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    track: Literal["btech", "mba"] = "btech"
    output_format: str = Field(..., min_length=2, max_length=60)
    topic: str = Field(..., min_length=3, max_length=4000)
    subject: str | None = Field(default=None, max_length=150)
    semester_or_year: str | None = Field(default=None, max_length=80)
    language_preference: Literal["both", "en", "te"] = "both"


class StudyGenerateResponse(BaseModel):
    track: Literal["btech", "mba"]
    output_format: str
    topic: str
    subject: str | None = None
    semester_or_year: str | None = None
    language_preference: Literal["both", "en", "te"]
    detected_language: str
    sections: dict[str, str]
    plain_text: str
    provider: str
    model: str
    tokens_used: int | None = None
    latency_ms: int


class StudyPdfSectionItem(BaseModel):
    heading: str = Field(default="", max_length=200)
    body: str = Field(default="", max_length=12000)
    items: list[str] = Field(default_factory=list, max_length=50)


class StudyPdfExportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(..., min_length=1, max_length=200)
    subtitle: str | None = Field(default=None, max_length=300)
    language: Literal["en", "te", "both"] = "both"
    content_english: str | None = Field(default=None, max_length=20000)
    content_telugu: str | None = Field(default=None, max_length=20000)
    additional_info: str | None = Field(default=None, max_length=10000)
    sections: list[StudyPdfSectionItem] = Field(default_factory=list, max_length=30)


SummaryDepth = Literal["concise", "detailed", "comprehensive"]
VideoLength = Literal["auto", "short", "medium", "full"]


class TopicBreakdownItemResponse(BaseModel):
    topic: str
    details: str


class StudySummarizeResponse(BaseModel):
    source_type: Literal["pdf", "text"]
    filename: str | None = None
    language: Literal["en", "te", "both"]
    summary_depth: SummaryDepth = "detailed"
    tldr: str
    topic_breakdown: list[TopicBreakdownItemResponse] = Field(default_factory=list)
    key_formulas: list[str] = Field(default_factory=list)
    key_points: list[str]
    exam_tips: list[str]
    chunks_processed: int = 1
    provider: str
    model: str
    tokens_used: int | None = None
    latency_ms: int


ExplanationStyle = Literal["simple_kid", "exam_focused", "casual_friend"]


class VideoExplainerSlideResponse(BaseModel):
    slide_number: int
    title: str
    bullet_points: list[str]
    analogy: str | None = None
    example_problem: str | None = None
    example_steps: list[str] = Field(default_factory=list)
    example_answer: str | None = None
    narration_script: str
    audio_base64: str | None = None
    audio_mime_type: str | None = None


class StudyVideoExplainerResponse(BaseModel):
    title: str
    filename: str
    language: Literal["en", "te", "both"]
    explanation_style: ExplanationStyle = "simple_kid"
    video_length: VideoLength = "auto"
    voice_used: str | None = None
    slides: list[VideoExplainerSlideResponse]
    tts_available: bool
    tts_note: str | None = None
    provider: str
    model: str
    tokens_used: int | None = None
    latency_ms: int


class StudyMathSolveResponse(BaseModel):
    problem_summary: str
    given: str
    concept: str
    steps: list[str]
    final_answer: str
    example_check: str | None = None
    language: Literal["en", "te", "both"]
    source_type: Literal["text", "image"]
    filename: str | None = None
    provider: str
    model: str
    tokens_used: int | None = None
    latency_ms: int


class StudyFlashcardsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str = Field(..., min_length=20, max_length=60000)
    language: Literal["en", "te", "both"] = "both"
    count: int = Field(default=8, ge=6, le=10)


class FlashcardItemResponse(BaseModel):
    front: str
    back: str
    topic: str


class StudyFlashcardsResponse(BaseModel):
    cards: list[FlashcardItemResponse]
    language: Literal["en", "te", "both"]
    provider: str
    model: str
    tokens_used: int | None = None
    latency_ms: int


class StudyQuickQuizRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str = Field(..., min_length=20, max_length=60000)
    language: Literal["en", "te", "both"] = "both"


class QuickQuizQuestionResponse(BaseModel):
    question: str
    options: list[str]
    correct_index: int
    explanation: str


class StudyQuickQuizResponse(BaseModel):
    questions: list[QuickQuizQuestionResponse]
    language: Literal["en", "te", "both"]
    provider: str
    model: str
    tokens_used: int | None = None
    latency_ms: int


class SimilarProblemRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    problem_summary: str = Field(..., min_length=3, max_length=2000)
    concept: str = Field(..., min_length=2, max_length=1000)
    language: Literal["en", "te", "both"] = "both"


class SimilarProblemResponse(BaseModel):
    problem: str
    hint: str
    steps: list[str]
    final_answer: str
    language: Literal["en", "te", "both"]
    provider: str
    model: str
    tokens_used: int | None = None
    latency_ms: int


class PredictedExamQuestionResponse(BaseModel):
    question: str
    answer_key: str


class StudyPredictQuestionsResponse(BaseModel):
    title: str
    short_2_marks: list[PredictedExamQuestionResponse]
    medium_5_marks: list[PredictedExamQuestionResponse]
    essay_10_marks: list[PredictedExamQuestionResponse]
    language: Literal["en", "te", "both"]
    provider: str
    model: str
    tokens_used: int | None = None
    latency_ms: int


class MindMapRootResponse(BaseModel):
    id: str
    label: str
    summary: str
    example: str


class MindMapNodeResponse(BaseModel):
    id: str
    parent_id: str
    label: str
    summary: str
    formula_or_key_term: str
    example: str


class StudyMindMapResponse(BaseModel):
    root: MindMapRootResponse
    nodes: list[MindMapNodeResponse]
    language: Literal["en", "te", "both"]
    provider: str
    model: str
    tokens_used: int | None = None
    latency_ms: int


class StudyRoadmapRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    goal: str = Field(..., min_length=2, max_length=250)
    current_level: Literal["beginner", "intermediate"] = "beginner"
    timeline_weeks: int = Field(default=4, ge=1, le=52)
    language: Literal["en", "te", "both"] = "both"


class RoadmapResourceResponse(BaseModel):
    title: str
    type: Literal["video", "docs", "practice"]
    url: str
    description: str


class RoadmapMilestoneResponse(BaseModel):
    id: str
    phase_title: str
    week_range: str
    description: str
    skills: list[str]
    practice_task: str
    mini_project_idea: str
    resources: list[RoadmapResourceResponse] = Field(default_factory=list)


class StudyRoadmapResponse(BaseModel):
    goal: str
    overview: str
    total_weeks: int
    current_level: Literal["beginner", "intermediate"]
    milestones: list[RoadmapMilestoneResponse]
    language: Literal["en", "te", "both"]
    provider: str
    model: str
    tokens_used: int | None = None
    latency_ms: int
