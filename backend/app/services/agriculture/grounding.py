"""Strict agricultural source relevance, claim-level citation verification, and irrigation guards."""

from dataclasses import dataclass, field
from datetime import datetime, timezone
import re
from urllib.parse import urlparse

from app.services.research.providers import SearchResultItem
from app.services.research.source_quality import extract_domain

# Priority official Indian & international agricultural institutions.
AGRI_OFFICIAL_DOMAINS: tuple[str, ...] = (
    "icar.org.in",
    "iari.res.in",
    "iirr.icar.org.in",
    "kvk.icar.gov.in",
    "kvk2.icar.gov.in",
    "pjtsau.edu.in",
    "tnau.ac.in",
    "agritech.tnau.ac.in",
    "angrau.ac.in",
    "uasbangalore.edu.in",
    "pau.edu",
    "crida.in",
    "nbsslup.in",
    "ppqs.gov.in",
    "farmer.gov.in",
    "agricoop.gov.in",
    "agricoop.nic.in",
    "agmarknet.gov.in",
    "mkisan.gov.in",
    "enam.gov.in",
    "mausam.imd.gov.in",
    "imdagrimet.gov.in",
    "imd.gov.in",
    "irri.org",
    "knowledgebank.irri.org",
    "fao.org",
)

# Domains passed to Tavily include_domains for targeted authoritative retrieval.
AGRI_SEARCH_INCLUDE_DOMAINS: list[str] = [
    "icar.org.in",
    "pjtsau.edu.in",
    "tnau.ac.in",
    "agritech.tnau.ac.in",
    "kvk.icar.gov.in",
    "farmer.gov.in",
    "agricoop.gov.in",
    "imd.gov.in",
    "mausam.imd.gov.in",
    "imdagrimet.gov.in",
    "irri.org",
    "knowledgebank.irri.org",
    "fao.org",
    "angrau.ac.in",
    "gov.in",
    "edu.in",
    "ac.in",
]

_AGRI_INDEPENDENT_RESEARCH = {
    "sciencedirect.com",
    "springer.com",
    "link.springer.com",
    "nature.com",
    "mdpi.com",
    "frontiersin.org",
    "ncbi.nlm.nih.gov",
    "pubmed.ncbi.nlm.nih.gov",
    "pmc.ncbi.nlm.nih.gov",
    "semanticscholar.org",
    "arxiv.org",
    "doi.org",
    "cgiar.org",
    "icrisat.org",
    "cimmyt.org",
    "researchgate.net",
}

_AGRI_SECONDARY_EDU = {
    "vikaspedia.in",
    "krishijagran.com",
    "thehindu.com",
    "indianexpress.com",
    "livemint.com",
    "economictimes.indiatimes.com",
    "en.wikipedia.org",
    "wikipedia.org",
    "britannica.com",
    "extension.org",
}

_LOW_TRUST_DOMAINS = {
    "quora.com",
    "reddit.com",
    "old.reddit.com",
    "medium.com",
    "substack.com",
    "linkedin.com",
    "facebook.com",
    "instagram.com",
    "twitter.com",
    "x.com",
    "youtube.com",
    "youtu.be",
    "pinterest.com",
    "tumblr.com",
    "answers.com",
    "yahoo.com",
}

_LOW_SUFFIXES = (
    ".blogspot.com",
    ".wordpress.com",
    ".wixsite.com",
    ".weebly.com",
)

_OFFICIAL_GOV_UNI_SUFFIXES = (".gov.in", ".nic.in", ".edu.in", ".ac.in", ".res.in", ".gov", ".edu")

_NON_ADVISORY_PATH_RE = re.compile(
    r"\b(tender|vacancy|vacancies|recruitment|job|jobs|career|careers|admission|syllabus|"
    r"notice-board|rti|annual-report|annualreport|procurement|auction|login|signin|contact-us|"
    r"about-us|gallery|events|newsletter)\b",
    re.IGNORECASE,
)

# Canonical crop aliases for exact matching and unrelated-crop detection.
_CROP_ALIASES: dict[str, tuple[str, ...]] = {
    "paddy": ("paddy", "rice", "oryza", "వరి"),
    "cotton": ("cotton", "gossypium", "పత్తి"),
    "maize": ("maize", "corn", "zea mays", "మొక్కజొన్న"),
    "wheat": ("wheat", "triticum", "గోధుమ"),
    "chilli": ("chilli", "chili", "pepper", "capsicum", "మిర్చి"),
    "groundnut": ("groundnut", "peanut", "arachis", "వేరుశనగ"),
    "sugarcane": ("sugarcane", "saccharum", "చెరకు"),
    "soybean": ("soybean", "soya", "సోయాబీన్"),
    "turmeric": ("turmeric", "curcuma", "పసుపు"),
    "redgram": ("redgram", "red gram", "pigeonpea", "pigeon pea", "arhar", "tur", "కంది"),
    "tomato": ("tomato", "solanum lycopersicum", "టమాటా"),
    "onion": ("onion", "allium cepa", "ఉల్లి"),
    "banana": ("banana", "musa", "అరటి"),
    "mango": ("mango", "mangifera", "మామిడి"),
}

_STAGE_SYNONYMS: dict[str, tuple[str, ...]] = {
    "flowering": ("flowering", "flower", "bloom", "anthesis", "heading", "panicle", "reproductive", "పూత"),
    "vegetative": ("vegetative", "tillering", "branching", "canopy", "active growth", "పెరుగుదల"),
    "nursery": ("nursery", "seedling", "germination", "seedbed", "నారుమడి"),
    "transplanting": ("transplanting", "transplant", "establishment", "నాట్లు"),
    "harvest": ("harvest", "harvesting", "maturity", "ripening", "కోత"),
    "fruiting": ("fruiting", "boll", "pod", "grain filling", "milking", "dough", "గింజ"),
}

_IRRIGATION_RE = re.compile(
    r"\b(irrigat\w*|water(?:ing|\s+level|\s+schedule|\s+management)?|soil moisture|"
    r"standing water|flood(?:ing)?|drip|sprinkler|awd|alternate wetting|drain(?:age)?|"
    r"నీటి\s*పారుదల|నీరు|తడి|తేమ)\b",
    re.IGNORECASE,
)

_QUANTITY_UNIT_RE = re.compile(
    r"(\d+(?:\.\d+)?(?:\s*[-–to]+\s*\d+(?:\.\d+)?)?)\s*"
    r"(%|percent|cm|mm|m|kg/ha|kg|g/l|g|ml/l|ml|l/ha|liters?|litres?|days?|hours?|hrs?|weeks?|°c|°f|ppm|ph)",
    re.IGNORECASE,
)

_CITATION_RE = re.compile(r"\[(\d+)\]")

_STOPWORDS = {
    "the", "and", "for", "with", "that", "this", "from", "are", "was", "were",
    "have", "has", "had", "what", "when", "where", "who", "why", "how", "should",
    "could", "would", "during", "stage", "about", "into", "over", "under", "more",
    "most", "some", "your", "their", "they", "will", "can", "also", "been", "very",
    "high", "low", "good", "best", "crop", "farm", "field", "plant", "plants",
    "agriculture", "extension", "monitor", "manage", "management",
}

_CLAIM_ACTION_RE = re.compile(
    r"\b(maintain|irrigate|drain|apply|spray|avoid|ensure|monitor|keep|reduce|"
    r"increase|harvest|sow|transplant|fertiliz\w*|yield|disease|pest|blight|"
    r"blast|rot|stress|spikelet|sterility|moisture|standing water|interval|every\s+\d+)\b",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class AgriSourceAssessment:
    source: SearchResultItem
    domain: str
    source_tier: str
    quality_level: str  # "High" | "Medium" | "Low"
    accepted: bool
    rejection_reason: str | None
    relevance_score: float
    crop_matched: bool
    stage_matched: bool
    soil_matched: bool
    region_matched: bool
    relevance_factors: list[str] = field(default_factory=list)
    tier_score: int = 1  # 4=official, 3=independent research, 2=secondary edu, 1=low


@dataclass(frozen=True)
class ClaimVerification:
    claim: str
    status: str  # "Supported" | "Partially Supported" | "Unsupported" | "Conflicting"
    cited_indices: list[int]
    reason: str
    quantities_checked: list[str] = field(default_factory=list)


def is_irrigation_query(question: str) -> bool:
    return bool(_IRRIGATION_RE.search(question or ""))


def _matches_domain(host: str, domain_set: tuple[str, ...] | set[str]) -> bool:
    return any(host == d or host.endswith(f".{d}") for d in domain_set)


def _canonical_crop(crop: str | None, question: str) -> str | None:
    if crop and crop.strip():
        low = crop.strip().lower()
        for canon, aliases in _CROP_ALIASES.items():
            if any(a in low for a in aliases):
                return canon
        return low
    q_low = (question or "").lower()
    for canon, aliases in _CROP_ALIASES.items():
        if any(a in q_low for a in aliases):
            return canon
    return None


def _canonical_stage(growth_stage: str | None, question: str) -> str | None:
    combined = f"{growth_stage or ''} {question or ''}".lower()
    for stage, synonyms in _STAGE_SYNONYMS.items():
        if any(s in combined for s in synonyms):
            return stage
    return None


def _crop_terms(canon_crop: str) -> tuple[str, ...]:
    return _CROP_ALIASES.get(canon_crop, (canon_crop,))


def _classify_tier(domain: str) -> tuple[str, str, int]:
    """Return (source_tier, quality_level, tier_score)."""
    if not domain or _matches_domain(domain, _LOW_TRUST_DOMAINS) or any(
        domain.endswith(s) for s in _LOW_SUFFIXES
    ):
        return "Low-Quality / Unverified", "Low", 1
    if _matches_domain(domain, AGRI_OFFICIAL_DOMAINS) or any(
        domain.endswith(s) for s in _OFFICIAL_GOV_UNI_SUFFIXES
    ):
        return "Official Government / University / Research", "High", 4
    if _matches_domain(domain, _AGRI_INDEPENDENT_RESEARCH):
        return "Independent Agricultural Research", "High", 3
    if _matches_domain(domain, _AGRI_SECONDARY_EDU):
        return "Secondary Educational", "Medium", 2
    return "Low-Quality / Unverified", "Low", 1


def assess_agri_source(
    source: SearchResultItem,
    *,
    question: str,
    crop: str | None = None,
    growth_stage: str | None = None,
    soil_type: str | None = None,
    location: str | None = None,
) -> AgriSourceAssessment:
    """Strictly evaluate whether an agricultural search result is genuinely relevant & usable."""
    domain = extract_domain(source.url)
    path = (urlparse(source.url).path or "").lower()
    tier, quality, tier_score = _classify_tier(domain)
    corpus = f"{source.title} {source.snippet} {path}".lower()
    factors: list[str] = []

    if tier_score == 1:
        factors.append("Unverified, social, forum, or generic blog domain")
        return AgriSourceAssessment(
            source=source,
            domain=domain or "unknown",
            source_tier=tier,
            quality_level=quality,
            accepted=False,
            rejection_reason="Low-quality, social, forum, or unverified domain excluded from evidence.",
            relevance_score=0.0,
            crop_matched=False,
            stage_matched=False,
            soil_matched=False,
            region_matched=False,
            relevance_factors=factors,
            tier_score=tier_score,
        )

    # Reject non-advisory official pages (tenders, vacancies, login, annual admin reports)
    if _NON_ADVISORY_PATH_RE.search(path) or _NON_ADVISORY_PATH_RE.search(source.title.lower()):
        factors.append("Non-advisory administrative page (tender/job/notice/report)")
        return AgriSourceAssessment(
            source=source,
            domain=domain,
            source_tier=tier,
            quality_level="Medium" if quality == "High" else quality,
            accepted=False,
            rejection_reason="Official domain, but page appears to be an administrative/non-advisory document.",
            relevance_score=0.0,
            crop_matched=False,
            stage_matched=False,
            soil_matched=False,
            region_matched=False,
            relevance_factors=factors,
            tier_score=tier_score,
        )

    canon_crop = _canonical_crop(crop, question)
    crop_matched = False
    other_crops_found: list[str] = []
    if canon_crop:
        terms = _crop_terms(canon_crop)
        crop_matched = any(t in corpus for t in terms)
        if crop_matched:
            factors.append(f"Crop match: {canon_crop}")
        else:
            for other_crop, other_terms in _CROP_ALIASES.items():
                if other_crop == canon_crop:
                    continue
                if any(re.search(rf"\b{re.escape(ot)}\b", corpus) for ot in other_terms if ot.isascii()):
                    other_crops_found.append(other_crop)
            factors.append(f"Crop '{canon_crop}' not mentioned in excerpt")

    canon_stage = _canonical_stage(growth_stage, question)
    stage_matched = False
    if canon_stage:
        stage_terms = _STAGE_SYNONYMS.get(canon_stage, (canon_stage,))
        stage_matched = any(st in corpus for st in stage_terms)
        factors.append(f"Growth stage '{canon_stage}': {'matched' if stage_matched else 'not specified'}")

    soil_matched = False
    if soil_type and soil_type.strip():
        s_term = soil_type.strip().lower()
        soil_matched = s_term in corpus
        if soil_matched:
            factors.append(f"Soil type '{s_term}' matched")

    region_matched = False
    if location and location.strip():
        loc_term = location.strip().lower()
        region_matched = loc_term in corpus or any(
            st in corpus for st in ("telangana", "andhra", "india", "south india")
            if loc_term in {"hyderabad", "guntur", "warangal", "vijayawada", "nizamabad", "khammam", "karimnagar", "nalgonda"}
        )
        if region_matched:
            factors.append(f"Region/location signal matched ({loc_term})")

    # Keyword overlap with question
    q_tokens = {
        tok
        for tok in re.findall(r"[a-z0-9]+", question.lower())
        if len(tok) >= 3 and tok not in _STOPWORDS
    }
    kw_overlap = (
        round(sum(1 for t in q_tokens if t in corpus) / len(q_tokens), 2) if q_tokens else 0.5
    )
    factors.append(f"Question keyword overlap: {int(kw_overlap * 100)}%")

    # Weighted relevance score
    rel = kw_overlap * 0.4
    if canon_crop:
        rel += 0.35 if crop_matched else 0.0
    else:
        rel += 0.25
    if canon_stage and stage_matched:
        rel += 0.15
    if soil_matched:
        rel += 0.05
    if region_matched:
        rel += 0.05
    rel = round(min(1.0, rel), 2)

    # Reject unrelated crop advisories (even from official domains!)
    if canon_crop and not crop_matched and other_crops_found:
        return AgriSourceAssessment(
            source=source,
            domain=domain,
            source_tier=tier,
            quality_level="Medium" if quality == "High" else quality,
            accepted=False,
            rejection_reason=(
                f"Official/educational domain, but covers unrelated crop(s) "
                f"({', '.join(other_crops_found[:3])}) instead of '{canon_crop}'."
            ),
            relevance_score=rel,
            crop_matched=False,
            stage_matched=stage_matched,
            soil_matched=soil_matched,
            region_matched=region_matched,
            relevance_factors=factors,
            tier_score=tier_score,
        )

    # Reject official/educational pages with insufficient relevance to question & crop
    if (canon_crop and not crop_matched and kw_overlap < 0.35) or (
        not canon_crop and kw_overlap < 0.25
    ):
        return AgriSourceAssessment(
            source=source,
            domain=domain,
            source_tier=tier,
            quality_level="Medium" if quality == "High" else quality,
            accepted=False,
            rejection_reason=(
                "Official/educational domain, but excerpt lacks direct relevance to the requested crop and question."
            ),
            relevance_score=rel,
            crop_matched=crop_matched,
            stage_matched=stage_matched,
            soil_matched=soil_matched,
            region_matched=region_matched,
            relevance_factors=factors,
            tier_score=tier_score,
        )

    # Sparse snippet cannot support claims
    if len(source.snippet.strip()) < 30:
        return AgriSourceAssessment(
            source=source,
            domain=domain,
            source_tier=tier,
            quality_level="Low",
            accepted=False,
            rejection_reason="Excerpt text is too short to verify any agricultural claim.",
            relevance_score=rel,
            crop_matched=crop_matched,
            stage_matched=stage_matched,
            soil_matched=soil_matched,
            region_matched=region_matched,
            relevance_factors=factors,
            tier_score=tier_score,
        )

    return AgriSourceAssessment(
        source=source,
        domain=domain,
        source_tier=tier,
        quality_level=quality,
        accepted=True,
        rejection_reason=None,
        relevance_score=rel,
        crop_matched=crop_matched,
        stage_matched=stage_matched,
        soil_matched=soil_matched,
        region_matched=region_matched,
        relevance_factors=factors,
        tier_score=tier_score,
    )


def build_agri_search_queries(
    *,
    question: str,
    crop: str | None = None,
    growth_stage: str | None = None,
    soil_type: str | None = None,
    location: str | None = None,
) -> tuple[str, str]:
    """Construct targeted official-institution and fallback extension queries."""
    parts = [p.strip() for p in [crop, growth_stage, soil_type, question, location] if p and p.strip()]
    core = " ".join(parts)[:240]
    official_query = f"{core} ICAR PJTSAU TNAU KVK extension advisory"[:300]
    broad_query = f"{core} university agricultural research"[:300]
    return official_query, broad_query


def _extract_unit_values(text: str) -> list[tuple[str, str]]:
    """Return normalized (number_str, unit_norm) pairs found in text."""
    results: list[tuple[str, str]] = []
    for match in _QUANTITY_UNIT_RE.finditer(text or ""):
        num = re.sub(r"\s+", "", match.group(1).lower().replace("–", "-").replace("to", "-"))
        unit = match.group(2).lower().rstrip("s")
        if unit == "percent":
            unit = "%"
        elif unit == "litre":
            unit = "liter"
        elif unit == "hr":
            unit = "hour"
        results.append((num, unit))
    return results


def _normalize_qty_key(num: str, unit: str) -> str:
    return f"{num} {unit}".strip()


def _detect_conflicting_units(
    accepted: list[AgriSourceAssessment],
) -> dict[str, list[tuple[int, str]]]:
    """Detect units (e.g., cm, %, day) where different accepted sources quote conflicting values."""
    unit_map: dict[str, list[tuple[int, str]]] = {}
    for idx, item in enumerate(accepted, start=1):
        vals = _extract_unit_values(item.source.snippet)
        seen_for_src: set[str] = set()
        for num, unit in vals:
            key = f"{num} {unit}"
            if key in seen_for_src:
                continue
            seen_for_src.add(key)
            unit_map.setdefault(unit, []).append((idx, num))
    conflicts: dict[str, list[tuple[int, str]]] = {}
    for unit, entries in unit_map.items():
        distinct_nums = {n for _, n in entries}
        distinct_srcs = {i for i, _ in entries}
        if len(distinct_nums) >= 2 and len(distinct_srcs) >= 2:
            conflicts[unit] = entries
    return conflicts


def _split_claims(english_text: str) -> list[str]:
    """Extract factual/actionable candidate sentences from English advisory output."""
    if not english_text:
        return []
    raw_lines = re.split(r"(?:\n+|(?<=[.!?])\s+)", english_text)
    claims: list[str] = []
    seen: set[str] = set()
    for line in raw_lines:
        clean = re.sub(r"^[\s\-*•\d.)]+", "", line).strip()
        if len(clean) < 25 or len(clean) > 360:
            continue
        if clean.lower().startswith(("section ", "note:", "advisory only", "disclaimer")):
            continue
        has_action = bool(_CLAIM_ACTION_RE.search(clean))
        has_qty = bool(_QUANTITY_UNIT_RE.search(clean))
        has_cite = bool(_CITATION_RE.search(clean))
        if not (has_action or has_qty or has_cite):
            continue
        sig = clean.lower()[:80]
        if sig in seen:
            continue
        seen.add(sig)
        claims.append(clean)
        if len(claims) >= 8:
            break
    return claims


def verify_agriculture_claims(
    english_text: str,
    accepted: list[AgriSourceAssessment],
    *,
    crop: str | None = None,
    growth_stage: str | None = None,
) -> list[ClaimVerification]:
    """Verify each factual/numeric claim deterministically against accepted source excerpts."""
    claims = _split_claims(english_text)
    if not claims:
        return []

    unit_conflicts = _detect_conflicting_units(accepted)
    verifications: list[ClaimVerification] = []

    for claim in claims:
        cited = [int(n) for n in _CITATION_RE.findall(claim) if 1 <= int(n) <= len(accepted)]
        cited = sorted(set(cited))
        quantities = _extract_unit_values(claim)
        qty_labels = [_normalize_qty_key(n, u) for n, u in quantities]

        # If no accepted sources exist at all, nothing can be Supported!
        if not accepted:
            verifications.append(
                ClaimVerification(
                    claim=claim,
                    status="Unsupported",
                    cited_indices=[],
                    reason="No relevant accepted agricultural sources were retrieved to support this claim.",
                    quantities_checked=qty_labels,
                )
            )
            continue

        # Check cited sources (or indicate missing citation)
        if not cited:
            verifications.append(
                ClaimVerification(
                    claim=claim,
                    status="Unsupported",
                    cited_indices=[],
                    reason="No source citation attached to this claim.",
                    quantities_checked=qty_labels,
                )
            )
            continue

        cited_items = [accepted[i - 1] for i in cited]
        cited_corpus = " ".join(f"{a.source.title} {a.source.snippet}" for a in cited_items).lower()
        cited_qty_keys = {_normalize_qty_key(n, u) for n, u in _extract_unit_values(cited_corpus)}
        cited_qty_nums = {n for n, _ in _extract_unit_values(cited_corpus)}

        # Check conflicting quantitative claims across accepted sources
        conflicted_units = [u for _, u in quantities if u in unit_conflicts]
        if conflicted_units:
            conflict_desc = "; ".join(
                f"{u}: " + ", ".join(f"[{idx}]={val}" for idx, val in unit_conflicts[u][:4])
                for u in sorted(set(conflicted_units))
            )
            verifications.append(
                ClaimVerification(
                    claim=claim,
                    status="Conflicting",
                    cited_indices=cited,
                    reason=f"Accepted sources report differing values ({conflict_desc}). Verify locally before acting.",
                    quantities_checked=qty_labels,
                )
            )
            continue

        # Check numeric/unit exact support
        missing_qtys = [
            _normalize_qty_key(n, u)
            for n, u in quantities
            if _normalize_qty_key(n, u) not in cited_qty_keys and n not in cited_qty_nums
        ]

        # Check topical token overlap between claim and cited excerpt(s)
        c_tokens = {
            t for t in re.findall(r"[a-z0-9]+", claim.lower()) if len(t) >= 4 and t not in _STOPWORDS
        }
        overlap = (
            sum(1 for t in c_tokens if t in cited_corpus) / len(c_tokens) if c_tokens else 0.0
        )

        # Check crop/growth stage match on cited sources
        crop_ok = True
        if crop and crop.strip():
            crop_ok = any(a.crop_matched for a in cited_items)
        stage_ok = True
        if growth_stage and growth_stage.strip():
            stage_ok = any(a.stage_matched for a in cited_items)

        if missing_qtys:
            verifications.append(
                ClaimVerification(
                    claim=claim,
                    status="Unsupported",
                    cited_indices=cited,
                    reason=(
                        f"Numeric value/unit ({', '.join(missing_qtys)}) not found in cited source excerpt(s) "
                        f"{cited}."
                    ),
                    quantities_checked=qty_labels,
                )
            )
        elif overlap >= 0.30 and crop_ok and stage_ok:
            verifications.append(
                ClaimVerification(
                    claim=claim,
                    status="Supported",
                    cited_indices=cited,
                    reason=(
                        "Cited source excerpt(s) match the topic, crop, and growth stage"
                        + (" and include the cited quantities." if quantities else ".")
                    ),
                    quantities_checked=qty_labels,
                )
            )
        elif overlap >= 0.15 and crop_ok:
            detail_note = (
                "growth stage not explicitly confirmed in excerpt"
                if not stage_ok
                else "only partial topical overlap in excerpt"
            )
            verifications.append(
                ClaimVerification(
                    claim=claim,
                    status="Partially Supported",
                    cited_indices=cited,
                    reason=f"Topic aligns with cited source(s), but {detail_note}.",
                    quantities_checked=qty_labels,
                )
            )
        else:
            verifications.append(
                ClaimVerification(
                    claim=claim,
                    status="Unsupported",
                    cited_indices=cited,
                    reason="Cited source excerpt does not contain sufficient evidence for this specific claim.",
                    quantities_checked=qty_labels,
                )
            )

    return verifications


def check_bilingual_consistency(
    english_text: str,
    telugu_text: str,
) -> list[str]:
    """Flag numeric quantity/value mismatches or extra unverified figures introduced in Telugu."""
    if not english_text or not telugu_text:
        return []
    en_nums = set(re.findall(r"\b\d+(?:\.\d+)?\b", english_text))
    te_nums = set(re.findall(r"\b\d+(?:\.\d+)?\b", telugu_text))
    # Ignore small citation markers 1..9 alone if present in [n]
    en_cite_nums = set(_CITATION_RE.findall(english_text))
    te_cite_nums = set(_CITATION_RE.findall(telugu_text))

    en_vals = en_nums - en_cite_nums
    te_vals = te_nums - te_cite_nums

    warnings: list[str] = []
    extra_in_te = sorted(te_vals - en_vals)
    missing_in_te = sorted(en_vals - te_vals)
    if extra_in_te:
        warnings.append(
            f"Telugu section includes numeric figure(s) not present in English ({', '.join(extra_in_te[:5])}). Verify carefully."
        )
    if missing_in_te:
        warnings.append(
            f"English figure(s) missing from Telugu section ({', '.join(missing_in_te[:5])}). Ensure quantities match in both languages."
        )
    return warnings


def check_weather_staleness(observation_timestamp: str, *, max_age_minutes: int = 180) -> bool:
    """Return True when weather observation timestamp is parseable and older than max_age_minutes."""
    if not observation_timestamp:
        return False
    try:
        dt = datetime.fromisoformat(observation_timestamp.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        age_minutes = (datetime.now(timezone.utc) - dt).total_seconds() / 60.0
        return age_minutes > max_age_minutes
    except ValueError:
        return False
