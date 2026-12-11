from __future__ import annotations

import json
import re
from typing import Any

import httpx

from backend.models import AIRules, AIReviewSummary, CheckIssue, PassedCheck
from backend.parser.schema import ParsedDocument

_SYSTEM_PROMPT = """You are an official proposal reviewer for the Huffaz Leadership Program (HLP), a student leadership body under the Credited Co-Curricular Centre (CCC) at the International Islamic University Malaysia (IIUM).

Evaluate the submitted student proposal draft for language quality, clarity, and alignment with HLP/IIUM/CCC standards.
Important context:
- Proposals may be written in English, Bahasa Melayu, or a formal bilingual mix.
- DO NOT flag valid IIUM, Malay, or Islamic terms as typos or grammar errors (examples: Huffaz, Tasmi', Juz', Maqasid al-Quran, Maqasid al-Shariah, Kulliyyah, Mahallah, Ikhtilat, STADD, CCC, CCAC, CCAP, MADANI S.C.R.I.P.T, Rahmatan lil-Alamin, Khalifah, Amanah, Iqra, Ummatic, Sejahtera, RM).
- Focus on genuine grammar/spelling errors, informal phrasing, vague or non-measurable objectives, weak justification/impact, or internal content contradictions (e.g., collaborators mentioned in Intro not matching Details table).
- Return ONLY valid JSON matching the exact schema requested. No markdown fences outside JSON."""


def _build_user_prompt(doc: ParsedDocument, ai_rules: AIRules) -> str:
    # Build condensed structured text (keep under ~12k chars so fast & cheap)
    snippet_lines: list[str] = []
    if doc.cover_fields:
        snippet_lines.append("COVER FIELDS: " + json.dumps(doc.cover_fields, ensure_ascii=False))
    for b in doc.blocks:
        if b.kind in ("heading", "paragraph"):
            snippet_lines.append(f"[{b.block_id}] ({b.kind}) {b.text}")
        elif b.kind == "table" and b.table_type in ("details", "budget", "approval"):
            snippet_lines.append(f"[{b.block_id}] (table:{b.table_type}) {b.text[:600]}")
    joined = "\n".join(snippet_lines)[:12000]

    checks_requested = []
    if ai_rules.check_grammar_tone:
        checks_requested.append("Grammar, spelling, and formal academic/official tone (English & Bahasa Melayu)")
    if ai_rules.check_objectives_clarity:
        checks_requested.append("Clarity and measurability of objectives & expected outcomes/impact")
    if ai_rules.check_iium_hlp_alignment:
        checks_requested.append("Alignment with HLP (Huffaz Leadership Program), CCC/IIUM mission, and internal content consistency")
    if ai_rules.custom_instructions.strip():
        checks_requested.append(f"Admin custom instruction: {ai_rules.custom_instructions.strip()}")

    return f"""Review the following proposal draft ({doc.filename}).
Focus areas:
- {chr(10).join('- ' + c for c in checks_requested)}

Return strict JSON with this exact structure:
{{
  "detected_language": "English" | "Bahasa Melayu" | "Bilingual (EN/BM)",
  "overall_assessment": "2-3 sentence constructive summary for the Program Manager / Secretary",
  "strengths": ["up to 3 concise strengths"],
  "priority_improvements": ["up to 3 concise top improvements"],
  "issues": [
    {{
      "severity": "must_fix" | "warning" | "info",
      "title": "short specific issue title",
      "message": "what is weak or unclear",
      "expected": "what HLP/CCC expects",
      "found": "brief quote or observation from the draft",
      "location": "section name",
      "fix_steps": "concrete actionable revision advice",
      "block_id": "matching block id like b-14 if applicable, else null"
    }}
  ]
}}

PROPOSAL CONTENT:
{joined}
"""


def _extract_json_blob(raw_text: str) -> dict[str, Any]:
    cleaned = raw_text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        m = re.search(r"\{.*\}", cleaned, re.DOTALL)
        if m:
            return json.loads(m.group(0))
        raise


async def run_ai_review(
    doc: ParsedDocument,
    ai_rules: AIRules,
    ai_config: dict[str, Any],
    *,
    run_ai: bool = True,
) -> tuple[AIReviewSummary, list[CheckIssue], list[PassedCheck]]:
    if not run_ai or not ai_rules.enabled or not ai_config.get("ai_enabled"):
        return (
            AIReviewSummary(
                status="skipped_disabled",
                provider=ai_config.get("ai_provider"),
                model=ai_config.get("ai_model"),
            ),
            [],
            [],
        )

    api_key = (ai_config.get("api_key") or "").strip()
    provider = ai_config.get("ai_provider", "gemini")
    model = ai_config.get("ai_model", "gemini-2.5-flash")
    base_url = (ai_config.get("ai_base_url") or "https://api.openai.com/v1").rstrip("/")

    if not api_key or provider == "disabled":
        return (
            AIReviewSummary(
                status="skipped_no_key",
                provider=provider,
                model=model,
            ),
            [],
            [],
        )

    user_prompt = _build_user_prompt(doc, ai_rules)

    try:
        raw_content = ""
        async with httpx.AsyncClient(timeout=45.0) as client:
            if provider == "gemini":
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
                payload = {
                    "systemInstruction": {"parts": [{"text": _SYSTEM_PROMPT}]},
                    "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
                    "generationConfig": {
                        "temperature": 0.2,
                        "responseMimeType": "application/json",
                    },
                }
                resp = await client.post(url, json=payload)
                resp.raise_for_status()
                data = resp.json()
                candidates = data.get("candidates", [])
                if not candidates:
                    raise RuntimeError("Gemini returned empty candidates")
                parts = candidates[0].get("content", {}).get("parts", [])
                raw_content = "".join(p.get("text", "") for p in parts)
            else:
                url = f"{base_url}/chat/completions"
                headers = {
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                }
                payload = {
                    "model": model,
                    "temperature": 0.2,
                    "messages": [
                        {"role": "system", "content": _SYSTEM_PROMPT},
                        {"role": "user", "content": user_prompt},
                    ],
                }
                resp = await client.post(url, headers=headers, json=payload)
                resp.raise_for_status()
                data = resp.json()
                raw_content = data["choices"][0]["message"]["content"]

        parsed = _extract_json_blob(raw_content)
        valid_block_ids = {b.block_id for b in doc.blocks}
        ai_issues: list[CheckIssue] = []
        for idx, item in enumerate(parsed.get("issues", [])[:10], start=1):
            sev = item.get("severity", "warning")
            if sev not in ("must_fix", "warning", "info"):
                sev = "warning"
            bid = item.get("block_id")
            if bid not in valid_block_ids:
                bid = None
            ai_issues.append(
                CheckIssue(
                    id=f"ai-{idx}",
                    category="ai_content",
                    severity=sev,
                    code="AI_CONTENT_SUGGESTION",
                    title=str(item.get("title") or "Content & Language Suggestion")[:120],
                    message=str(item.get("message") or ""),
                    expected=str(item.get("expected") or "Clear, formal IIUM/HLP academic style"),
                    found=str(item.get("found") or "See draft section"),
                    location=str(item.get("location") or "Proposal Content"),
                    fix_steps=str(item.get("fix_steps") or "Revise phrasing for clarity and formality."),
                    block_id=bid,
                )
            )

        ai_passed: list[PassedCheck] = []
        if not any(i.severity == "must_fix" for i in ai_issues):
            ai_passed.append(
                PassedCheck(
                    id="ai-pass-1",
                    category="ai_content",
                    title="Language tone & HLP/IIUM alignment reviewed",
                    detail=str(parsed.get("overall_assessment") or "Content aligns well with HLP & CCC IIUM standards."),
                )
            )

        return (
            AIReviewSummary(
                status="completed",
                provider=provider,
                model=model,
                detected_language=parsed.get("detected_language"),
                overall_assessment=parsed.get("overall_assessment"),
                strengths=[str(s) for s in parsed.get("strengths", [])[:4]],
                priority_improvements=[str(p) for p in parsed.get("priority_improvements", [])[:4]],
            ),
            ai_issues,
            ai_passed,
        )
    except Exception as exc:
        return (
            AIReviewSummary(
                status="error",
                provider=provider,
                model=model,
                error_message=str(exc)[:220],
            ),
            [],
            [],
        )


async def test_ai_connection(ai_config: dict[str, Any]) -> tuple[bool, str]:
    api_key = (ai_config.get("api_key") or "").strip()
    provider = ai_config.get("ai_provider", "gemini")
    model = ai_config.get("ai_model", "gemini-2.5-flash")
    base_url = (ai_config.get("ai_base_url") or "https://api.openai.com/v1").rstrip("/")

    if provider == "disabled":
        return False, "AI provider is currently set to Disabled."
    if not api_key:
        return False, "No API key is configured yet."

    try:
        async with httpx.AsyncClient(timeout=20.0) as client:
            if provider == "gemini":
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
                payload = {
                    "contents": [{"role": "user", "parts": [{"text": "Reply with OK"}]}],
                    "generationConfig": {"maxOutputTokens": 8},
                }
                resp = await client.post(url, json=payload)
                resp.raise_for_status()
                return True, f"Connected successfully to Gemini ({model})."
            else:
                url = f"{base_url}/chat/completions"
                headers = {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}
                payload = {
                    "model": model,
                    "max_tokens": 8,
                    "messages": [{"role": "user", "content": "Reply with OK"}],
                }
                resp = await client.post(url, headers=headers, json=payload)
                resp.raise_for_status()
                return True, f"Connected successfully to {base_url} ({model})."
    except Exception as exc:
        return False, f"Connection failed: {str(exc)[:180]}"
