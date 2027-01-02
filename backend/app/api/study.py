"""Protected Study Assistant API endpoints (/api/v1/study)."""

from io import BytesIO
import re

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from fastapi.responses import StreamingResponse

from app.api.chat import get_ai_orchestrator
from app.config import Settings, get_settings
from app.schemas.study import (
    FlashcardItemResponse,
    MindMapNodeResponse,
    MindMapRootResponse,
    PredictedExamQuestionResponse,
    QuickQuizQuestionResponse,
    RoadmapMilestoneResponse,
    RoadmapResourceResponse,
    SimilarProblemRequest,
    SimilarProblemResponse,
    StudyFlashcardsRequest,
    StudyFlashcardsResponse,
    StudyGenerateRequest,
    StudyGenerateResponse,
    StudyMathSolveResponse,
    StudyMindMapResponse,
    StudyPdfExportRequest,
    StudyPredictQuestionsResponse,
    StudyQuickQuizRequest,
    StudyQuickQuizResponse,
    StudyRoadmapRequest,
    StudyRoadmapResponse,
    StudyStatusResponse,
    StudySummarizeResponse,
    StudyVideoExplainerResponse,
    TopicBreakdownItemResponse,
    VideoExplainerSlideResponse,
)
from app.security.rate_limit import (
    rate_limit_dependency,
    user_rate_limit_dependency,
)
from app.security.supabase_auth import AuthenticatedUser, get_current_user
from app.services.ai.orchestrator import AIOrchestrator
from app.services.ai.providers import (
    LLMProvider,
    ProviderNotConfiguredError,
    ProviderRequestError,
    ProviderTimeoutError,
    build_llm_provider,
    get_ai_status,
)
from app.services.study.math_solver import (
    generate_similar_math_problem,
    solve_math_problem,
)
from app.services.study.study_tools import (
    generate_flashcards,
    generate_learning_roadmap,
    generate_mind_map,
    generate_quick_quiz,
    predict_exam_questions,
)
from app.services.study.pdf_notes import build_study_notes_pdf
from app.services.vision.service import (
    VisionPayloadTooLargeError,
    VisionRequestError,
    VisionTimeoutError,
    VisionValidationError,
    build_vision_provider,
    resolve_max_image_bytes,
    validate_vision_upload,
)
from app.services.study.service import (
    BTECH_FORMATS,
    MBA_FORMATS,
    generate_study_answer,
)
from app.services.study.summarizer import (
    ALLOWED_SUMMARY_DEPTHS,
    DEFAULT_SUMMARY_DEPTH,
    MAX_PDF_UPLOAD_BYTES,
    StudyInputValidationError,
    StudyPayloadTooLargeError,
    extract_text_from_pdf_bytes,
    summarize_content,
)
from app.services.study.video_explainer import (
    ALLOWED_EXPLANATION_STYLES,
    ALLOWED_VIDEO_LENGTHS,
    DEFAULT_EXPLANATION_STYLE,
    DEFAULT_VIDEO_LENGTH,
    build_video_explainer,
)

router = APIRouter(
    prefix="/study",
    tags=["Study Assistant"],
    dependencies=[Depends(rate_limit_dependency("api"))],
)

_SAFE_FILENAME_RE = re.compile(r"[^A-Za-z0-9_-]+")
_ALLOWED_LANGS = {"en", "te", "both"}


def get_study_llm_provider(settings: Settings = Depends(get_settings)) -> LLMProvider:
    try:
        return build_llm_provider(settings)
    except ProviderNotConfiguredError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="AI provider is not configured on the server.",
        ) from exc


def _safe_pdf_download_name(title: str) -> str:
    slug = _SAFE_FILENAME_RE.sub("-", (title or "sarvaai-notes").strip()).strip("-").lower()
    return f"{(slug or 'sarvaai-notes')[:60]}.pdf"


@router.get("/status", response_model=StudyStatusResponse)
async def study_status(settings: Settings = Depends(get_settings)) -> StudyStatusResponse:
    """Return non-sensitive AI readiness status and supported study formats."""
    ai = get_ai_status(settings)
    return StudyStatusResponse(
        configured=ai["configured"],
        provider=ai["provider"],
        model=ai["model"],
        missing_env_vars=[] if settings.is_production else ai["missing_env_vars"],
        btech_formats=BTECH_FORMATS,
        mba_formats=MBA_FORMATS,
    )


@router.post(
    "/generate",
    response_model=StudyGenerateResponse,
    dependencies=[Depends(user_rate_limit_dependency("expensive"))],
)
async def study_generate(
    payload: StudyGenerateRequest,
    _auth_user: AuthenticatedUser = Depends(get_current_user),
    orchestrator: AIOrchestrator = Depends(get_ai_orchestrator),
) -> StudyGenerateResponse:
    """Generate a structured BTech or MBA study answer via the AI orchestrator."""
    try:
        orchestrator.ensure_ready()
    except ProviderNotConfiguredError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc

    try:
        answer = await generate_study_answer(
            orchestrator=orchestrator,
            track=payload.track,
            output_format=payload.output_format,
            topic=payload.topic,
            subject=payload.subject,
            semester_or_year=payload.semester_or_year,
            language_preference=payload.language_preference,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    except ProviderNotConfiguredError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    except ProviderTimeoutError as exc:
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail=str(exc),
        ) from exc
    except ProviderRequestError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc

    return StudyGenerateResponse(
        track=answer.track,  # type: ignore[arg-type]
        output_format=answer.output_format,
        topic=answer.topic,
        subject=answer.subject,
        semester_or_year=answer.semester_or_year,
        language_preference=answer.language_preference,  # type: ignore[arg-type]
        detected_language=answer.detected_language,
        sections=answer.sections,
        plain_text=answer.plain_text,
        provider=answer.provider,
        model=answer.model,
        tokens_used=answer.tokens_used,
        latency_ms=answer.latency_ms,
    )


@router.post(
    "/export-pdf",
    dependencies=[Depends(user_rate_limit_dependency("api"))],
)
async def study_export_pdf(
    payload: StudyPdfExportRequest,
    _auth_user: AuthenticatedUser = Depends(get_current_user),
) -> StreamingResponse:
    """Export structured study notes, Q&A, or summaries as a downloadable PDF."""
    has_content = bool(
        (payload.content_english and payload.content_english.strip())
        or (payload.content_telugu and payload.content_telugu.strip())
        or (payload.additional_info and payload.additional_info.strip())
        or payload.sections
    )
    if not has_content:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No content provided to export.",
        )

    pdf_bytes, has_telugu_font = build_study_notes_pdf(
        title=payload.title,
        subtitle=payload.subtitle,
        content_english=payload.content_english,
        content_telugu=payload.content_telugu,
        additional_info=payload.additional_info,
        sections=[s.model_dump() for s in payload.sections],
        language=payload.language,
    )
    filename = _safe_pdf_download_name(payload.title)
    headers = {
        "Content-Disposition": f'attachment; filename="{filename}"',
        "X-Telugu-Font-Available": "true" if has_telugu_font else "false",
    }
    return StreamingResponse(
        BytesIO(pdf_bytes),
        media_type="application/pdf",
        headers=headers,
    )


@router.post(
    "/summarize",
    response_model=StudySummarizeResponse,
    dependencies=[Depends(user_rate_limit_dependency("expensive"))],
)
async def study_summarize(
    file: UploadFile | None = File(default=None),
    text: str = Form(default=""),
    language: str = Form(default="both"),
    summary_depth: str = Form(default=DEFAULT_SUMMARY_DEPTH),
    _auth_user: AuthenticatedUser = Depends(get_current_user),
    provider: LLMProvider = Depends(get_study_llm_provider),
) -> StudySummarizeResponse:
    """Summarize an uploaded PDF (with Map-Reduce chunking for large docs) or pasted text."""
    clean_lang = (language or "both").strip().lower()
    if clean_lang not in _ALLOWED_LANGS:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Unsupported language. Allowed values: en, te, both.",
        )

    clean_depth = (summary_depth or DEFAULT_SUMMARY_DEPTH).strip().lower()
    if clean_depth not in ALLOWED_SUMMARY_DEPTHS:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Unsupported summary_depth. Allowed values: concise, detailed, comprehensive.",
        )

    source_filename: str | None = None
    source_type: str = "text"
    source_text = text.strip()

    if file is not None and file.filename:
        raw = await file.read(MAX_PDF_UPLOAD_BYTES + 1)
        try:
            source_filename, source_text = extract_text_from_pdf_bytes(
                filename=file.filename,
                content_type=file.content_type,
                data=raw,
                max_bytes=MAX_PDF_UPLOAD_BYTES,
            )
        except StudyPayloadTooLargeError as exc:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail=str(exc),
            ) from exc
        except StudyInputValidationError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=str(exc),
            ) from exc
        source_type = "pdf"
    elif not source_text:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Upload a PDF file or paste text to summarize.",
        )

    if not provider.is_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="AI provider is not configured on the server.",
        )

    try:
        res = await summarize_content(
            provider=provider,
            source_text=source_text,
            language=clean_lang,
            source_type=source_type,
            filename=source_filename,
            summary_depth=clean_depth,
        )
    except StudyInputValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    except ProviderNotConfiguredError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="AI provider is not configured on the server.",
        ) from exc
    except ProviderTimeoutError as exc:
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail="Summarization request timed out.",
        ) from exc
    except ProviderRequestError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Summarization failed due to an upstream AI provider error.",
        ) from exc

    return StudySummarizeResponse(
        source_type=res.source_type,  # type: ignore[arg-type]
        filename=res.filename,
        language=res.language,  # type: ignore[arg-type]
        summary_depth=res.summary_depth,  # type: ignore[arg-type]
        tldr=res.tldr,
        topic_breakdown=[
            TopicBreakdownItemResponse(topic=t.topic, details=t.details)
            for t in res.topic_breakdown
        ],
        key_formulas=res.key_formulas,
        key_points=res.key_points,
        exam_tips=res.exam_tips,
        chunks_processed=res.chunks_processed,
        provider=res.provider,
        model=res.model,
        tokens_used=res.tokens_used,
        latency_ms=res.latency_ms,
    )


@router.post(
    "/explain-video",
    response_model=StudyVideoExplainerResponse,
    dependencies=[Depends(user_rate_limit_dependency("expensive"))],
)
async def study_explain_video(
    file: UploadFile | None = File(default=None),
    source_text_input: str = Form(default=""),
    language: str = Form(default="both"),
    explanation_style: str = Form(default=DEFAULT_EXPLANATION_STYLE),
    video_length: str = Form(default=DEFAULT_VIDEO_LENGTH),
    _auth_user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
    provider: LLMProvider = Depends(get_study_llm_provider),
) -> StudyVideoExplainerResponse:
    """Convert an uploaded PDF or study text into 5-16 animated narrated explainer slides."""
    clean_lang = (language or "both").strip().lower()
    if clean_lang not in _ALLOWED_LANGS:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Unsupported language. Allowed values: en, te, both.",
        )

    clean_style = (explanation_style or DEFAULT_EXPLANATION_STYLE).strip().lower()
    if clean_style not in ALLOWED_EXPLANATION_STYLES:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Unsupported explanation_style. Allowed values: simple_kid, exam_focused, casual_friend.",
        )

    clean_length = (video_length or DEFAULT_VIDEO_LENGTH).strip().lower()
    if clean_length not in ALLOWED_VIDEO_LENGTHS:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Unsupported video_length. Allowed values: auto, short, medium, full.",
        )

    if file is not None and file.filename:
        raw = await file.read(MAX_PDF_UPLOAD_BYTES + 1)
        try:
            filename, source_text = extract_text_from_pdf_bytes(
                filename=file.filename,
                content_type=file.content_type,
                data=raw,
                max_bytes=MAX_PDF_UPLOAD_BYTES,
            )
        except StudyPayloadTooLargeError as exc:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail=str(exc),
            ) from exc
        except StudyInputValidationError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=str(exc),
            ) from exc
    elif source_text_input.strip():
        filename = "math-walkthrough.txt"
        source_text = source_text_input.strip()
    else:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Upload a PDF file or provide study text to generate a video explainer.",
        )

    if not provider.is_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="AI provider is not configured on the server.",
        )

    try:
        res = await build_video_explainer(
            provider=provider,
            source_text=source_text,
            filename=filename,
            language=clean_lang,
            explanation_style=clean_style,
            video_length=clean_length,
            settings=settings,
        )
    except ProviderNotConfiguredError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="AI provider is not configured on the server.",
        ) from exc
    except ProviderTimeoutError as exc:
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail="Video explainer generation timed out.",
        ) from exc
    except ProviderRequestError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Video explainer generation failed due to an upstream AI provider error.",
        ) from exc

    return StudyVideoExplainerResponse(
        title=res.title,
        filename=res.filename,
        language=res.language,  # type: ignore[arg-type]
        explanation_style=res.explanation_style,  # type: ignore[arg-type]
        video_length=res.video_length,  # type: ignore[arg-type]
        voice_used=res.voice_used,
        slides=[
            VideoExplainerSlideResponse(
                slide_number=s.slide_number,
                title=s.title,
                bullet_points=s.bullet_points,
                analogy=s.analogy,
                example_problem=s.example_problem,
                example_steps=s.example_steps,
                example_answer=s.example_answer,
                narration_script=s.narration_script,
                audio_base64=s.audio_base64,
                audio_mime_type=s.audio_mime_type,
            )
            for s in res.slides
        ],
        tts_available=res.tts_available,
        tts_note=res.tts_note,
        provider=res.provider,
        model=res.model,
        tokens_used=res.tokens_used,
        latency_ms=res.latency_ms,
    )


@router.post(
    "/solve-math",
    response_model=StudyMathSolveResponse,
    dependencies=[Depends(user_rate_limit_dependency("expensive"))],
)
async def study_solve_math(
    file: UploadFile | None = File(default=None),
    problem: str = Form(default=""),
    language: str = Form(default="both"),
    _auth_user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
    provider: LLMProvider = Depends(get_study_llm_provider),
) -> StudyMathSolveResponse:
    """Solve a typed or photographed math / CS numerical problem with structured steps."""
    clean_lang = (language or "both").strip().lower()
    if clean_lang not in _ALLOWED_LANGS:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Unsupported language. Allowed values: en, te, both.",
        )

    validated_image = None
    if file is not None and file.filename:
        max_bytes = resolve_max_image_bytes(settings)
        raw = await file.read(max_bytes + 1)
        try:
            validated_image = validate_vision_upload(
                filename=file.filename,
                content_type=file.content_type,
                data=raw,
                max_bytes=max_bytes,
            )
        except VisionPayloadTooLargeError as exc:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail=str(exc),
            ) from exc
        except VisionValidationError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=str(exc),
            ) from exc
    elif not problem.strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Enter a math problem or upload a photo/screenshot to solve.",
        )

    if not provider.is_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="AI provider is not configured on the server.",
        )

    try:
        vision_provider = build_vision_provider(settings) if validated_image is not None else None
        res = await solve_math_problem(
            language=clean_lang,
            problem_text=problem.strip(),
            image=validated_image,
            llm_provider=provider,
            vision_provider=vision_provider,
        )
    except (ProviderNotConfiguredError,) as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="AI provider is not configured on the server.",
        ) from exc
    except (ProviderTimeoutError, VisionTimeoutError) as exc:
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail="Math solver request timed out.",
        ) from exc
    except (ProviderRequestError, VisionRequestError) as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Math solver failed due to an upstream AI provider error.",
        ) from exc

    return StudyMathSolveResponse(
        problem_summary=res.problem_summary,
        given=res.given,
        concept=res.concept,
        steps=res.steps,
        final_answer=res.final_answer,
        example_check=res.example_check,
        language=res.language,  # type: ignore[arg-type]
        source_type=res.source_type,  # type: ignore[arg-type]
        filename=res.filename,
        provider=res.provider,
        model=res.model,
        tokens_used=res.tokens_used,
        latency_ms=res.latency_ms,
    )


@router.post(
    "/flashcards",
    response_model=StudyFlashcardsResponse,
    dependencies=[Depends(user_rate_limit_dependency("expensive"))],
)
async def study_flashcards(
    payload: StudyFlashcardsRequest,
    _auth_user: AuthenticatedUser = Depends(get_current_user),
    provider: LLMProvider = Depends(get_study_llm_provider),
) -> StudyFlashcardsResponse:
    """Generate 6-10 crisp flip flashcards from provided text or summary."""
    if not provider.is_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="AI provider is not configured on the server.",
        )
    try:
        res = await generate_flashcards(
            provider=provider,
            source_text=payload.text,
            language=payload.language,
            count=payload.count,
        )
    except ProviderTimeoutError as exc:
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail="Flashcard generation timed out.",
        ) from exc
    except ProviderRequestError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Flashcard generation failed due to an upstream AI provider error.",
        ) from exc
    return StudyFlashcardsResponse(
        cards=[
            FlashcardItemResponse(front=c.front, back=c.back, topic=c.topic)
            for c in res.cards
        ],
        language=res.language,  # type: ignore[arg-type]
        provider=res.provider,
        model=res.model,
        tokens_used=res.tokens_used,
        latency_ms=res.latency_ms,
    )


@router.post(
    "/quick-quiz",
    response_model=StudyQuickQuizResponse,
    dependencies=[Depends(user_rate_limit_dependency("expensive"))],
)
async def study_quick_quiz(
    payload: StudyQuickQuizRequest,
    _auth_user: AuthenticatedUser = Depends(get_current_user),
    provider: LLMProvider = Depends(get_study_llm_provider),
) -> StudyQuickQuizResponse:
    """Generate a 5-question instant MCQ quiz from provided text or summary."""
    if not provider.is_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="AI provider is not configured on the server.",
        )
    try:
        res = await generate_quick_quiz(
            provider=provider,
            source_text=payload.text,
            language=payload.language,
        )
    except ProviderTimeoutError as exc:
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail="Quiz generation timed out.",
        ) from exc
    except ProviderRequestError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Quiz generation failed due to an upstream AI provider error.",
        ) from exc
    return StudyQuickQuizResponse(
        questions=[
            QuickQuizQuestionResponse(
                question=q.question,
                options=q.options,
                correct_index=q.correct_index,
                explanation=q.explanation,
            )
            for q in res.questions
        ],
        language=res.language,  # type: ignore[arg-type]
        provider=res.provider,
        model=res.model,
        tokens_used=res.tokens_used,
        latency_ms=res.latency_ms,
    )


@router.post(
    "/similar-problem",
    response_model=SimilarProblemResponse,
    dependencies=[Depends(user_rate_limit_dependency("expensive"))],
)
async def study_similar_problem(
    payload: SimilarProblemRequest,
    _auth_user: AuthenticatedUser = Depends(get_current_user),
    provider: LLMProvider = Depends(get_study_llm_provider),
) -> SimilarProblemResponse:
    """Generate one fresh practice problem matching a solved problem's concept & difficulty."""
    if not provider.is_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="AI provider is not configured on the server.",
        )
    try:
        res = await generate_similar_math_problem(
            llm_provider=provider,
            problem_summary=payload.problem_summary,
            concept=payload.concept,
            language=payload.language,
        )
    except ProviderTimeoutError as exc:
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail="Similar problem generation timed out.",
        ) from exc
    except ProviderRequestError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Similar problem generation failed due to an upstream AI provider error.",
        ) from exc
    return SimilarProblemResponse(
        problem=res.problem,
        hint=res.hint,
        steps=res.steps,
        final_answer=res.final_answer,
        language=res.language,  # type: ignore[arg-type]
        provider=res.provider,
        model=res.model,
        tokens_used=res.tokens_used,
        latency_ms=res.latency_ms,
    )


@router.post(
    "/predict-questions",
    response_model=StudyPredictQuestionsResponse,
    dependencies=[Depends(user_rate_limit_dependency("expensive"))],
)
async def study_predict_questions(
    file: UploadFile | None = File(default=None),
    topic: str = Form(default=""),
    language: str = Form(default="both"),
    _auth_user: AuthenticatedUser = Depends(get_current_user),
    provider: LLMProvider = Depends(get_study_llm_provider),
) -> StudyPredictQuestionsResponse:
    """Predict important exam questions grouped into 2 / 5 / 10 mark categories."""
    clean_lang = (language or "both").strip().lower()
    if clean_lang not in _ALLOWED_LANGS:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Unsupported language. Allowed values: en, te, both.",
        )

    title = "Predicted Exam Questions"
    source_text = topic.strip()
    if file is not None and file.filename:
        raw = await file.read(MAX_PDF_UPLOAD_BYTES + 1)
        try:
            filename, source_text = extract_text_from_pdf_bytes(
                filename=file.filename,
                content_type=file.content_type,
                data=raw,
                max_bytes=MAX_PDF_UPLOAD_BYTES,
            )
            title = filename.rsplit(".", 1)[0]
        except StudyPayloadTooLargeError as exc:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail=str(exc),
            ) from exc
        except StudyInputValidationError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=str(exc),
            ) from exc
    elif len(source_text) < 3:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Enter a topic/syllabus or upload a PDF to predict exam questions.",
        )

    if not provider.is_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="AI provider is not configured on the server.",
        )
    try:
        res = await predict_exam_questions(
            provider=provider,
            source_text=source_text,
            language=clean_lang,
            title=title,
        )
    except ProviderTimeoutError as exc:
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail="Exam question prediction timed out.",
        ) from exc
    except ProviderRequestError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Exam question prediction failed due to an upstream AI provider error.",
        ) from exc

    return StudyPredictQuestionsResponse(
        title=res.title,
        short_2_marks=[
            PredictedExamQuestionResponse(question=q.question, answer_key=q.answer_key)
            for q in res.short_2_marks
        ],
        medium_5_marks=[
            PredictedExamQuestionResponse(question=q.question, answer_key=q.answer_key)
            for q in res.medium_5_marks
        ],
        essay_10_marks=[
            PredictedExamQuestionResponse(question=q.question, answer_key=q.answer_key)
            for q in res.essay_10_marks
        ],
        language=res.language,  # type: ignore[arg-type]
        provider=res.provider,
        model=res.model,
        tokens_used=res.tokens_used,
        latency_ms=res.latency_ms,
    )


@router.post(
    "/mind-map",
    response_model=StudyMindMapResponse,
    dependencies=[Depends(user_rate_limit_dependency("expensive"))],
)
async def study_mind_map(
    file: UploadFile | None = File(default=None),
    topic_or_text: str = Form(default=""),
    language: str = Form(default="both"),
    _auth_user: AuthenticatedUser = Depends(get_current_user),
    provider: LLMProvider = Depends(get_study_llm_provider),
) -> StudyMindMapResponse:
    """Generate a hierarchical 2-3 level interactive Mind Map / Concept Map."""
    clean_lang = (language or "both").strip().lower()
    if clean_lang not in _ALLOWED_LANGS:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Unsupported language. Allowed values: en, te, both.",
        )

    fallback_title = "Concept Map"
    source_text = topic_or_text.strip()
    if file is not None and file.filename:
        raw = await file.read(MAX_PDF_UPLOAD_BYTES + 1)
        try:
            filename, source_text = extract_text_from_pdf_bytes(
                filename=file.filename,
                content_type=file.content_type,
                data=raw,
                max_bytes=MAX_PDF_UPLOAD_BYTES,
            )
            fallback_title = filename.rsplit(".", 1)[0]
        except StudyPayloadTooLargeError as exc:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail=str(exc),
            ) from exc
        except StudyInputValidationError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=str(exc),
            ) from exc
    elif len(source_text) < 3:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Enter a topic/text or upload a PDF to build a mind map.",
        )
    else:
        fallback_title = source_text[:60]

    if not provider.is_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="AI provider is not configured on the server.",
        )
    try:
        res = await generate_mind_map(
            provider=provider,
            source_text=source_text,
            language=clean_lang,
            fallback_title=fallback_title,
        )
    except ProviderTimeoutError as exc:
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail="Mind map generation timed out.",
        ) from exc
    except ProviderRequestError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Mind map generation failed due to an upstream AI provider error.",
        ) from exc

    return StudyMindMapResponse(
        root=MindMapRootResponse(
            id=res.root.id,
            label=res.root.label,
            summary=res.root.summary,
            example=res.root.example,
        ),
        nodes=[
            MindMapNodeResponse(
                id=n.id,
                parent_id=n.parent_id,
                label=n.label,
                summary=n.summary,
                formula_or_key_term=n.formula_or_key_term,
                example=n.example,
            )
            for n in res.nodes
        ],
        language=res.language,  # type: ignore[arg-type]
        provider=res.provider,
        model=res.model,
        tokens_used=res.tokens_used,
        latency_ms=res.latency_ms,
    )


@router.post(
    "/roadmap",
    response_model=StudyRoadmapResponse,
    dependencies=[Depends(user_rate_limit_dependency("expensive"))],
)
async def study_roadmap(
    payload: StudyRoadmapRequest,
    _auth_user: AuthenticatedUser = Depends(get_current_user),
    provider: LLMProvider = Depends(get_study_llm_provider),
) -> StudyRoadmapResponse:
    """Generate a structured 4-6 station GPS-style career or learning roadmap."""
    if not provider.is_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="AI provider is not configured on the server.",
        )
    try:
        res = await generate_learning_roadmap(
            provider=provider,
            goal=payload.goal,
            current_level=payload.current_level,
            timeline_weeks=payload.timeline_weeks,
            language=payload.language,
        )
    except ProviderTimeoutError as exc:
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail="Roadmap generation timed out.",
        ) from exc
    except ProviderRequestError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Roadmap generation failed due to an upstream AI provider error.",
        ) from exc

    return StudyRoadmapResponse(
        goal=res.goal,
        overview=res.overview,
        total_weeks=res.total_weeks,
        current_level=res.current_level,  # type: ignore[arg-type]
        milestones=[
            RoadmapMilestoneResponse(
                id=m.id,
                phase_title=m.phase_title,
                week_range=m.week_range,
                description=m.description,
                skills=m.skills,
                practice_task=m.practice_task,
                mini_project_idea=m.mini_project_idea,
                resources=[
                    RoadmapResourceResponse(
                        title=r.title,
                        type=r.type,  # type: ignore[arg-type]
                        url=r.url,
                        description=r.description,
                    )
                    for r in m.resources
                ],
            )
            for m in res.milestones
        ],
        language=res.language,  # type: ignore[arg-type]
        provider=res.provider,
        model=res.model,
        tokens_used=res.tokens_used,
        latency_ms=res.latency_ms,
    )
