# HLP Proposal Checker Website · CCC IIUM

- **Live Public Website (GitHub Pages):** https://preciousmonk.github.io/hlp-proposal-checker/
- **1-Click Free Full-Stack Deploy (Render — adds persistent SQLite storage & optional AI review):** https://render.com/deploy?repo=https://github.com/PreciousMonk/hlp-proposal-checker

A responsive web platform built for the **Huffaz Leadership Program (HLP)** under the **Credited Co-Curricular Centre (CCC), International Islamic University Malaysia (IIUM)**, branded with official IIUM & HLP headers.

Program Managers and Programme Secretaries can verify directly in their browser on GitHub Pages whether their `.docx` or `.pdf` proposal drafts adhere to official HLP sample proposal(s) and CCC policy before submitting to HLP Exco and CCC.

> **Privacy Note:** In public copies of `CCC_Proposal_Maqasid_Quran_Tafsir.docx` (`docs/samples/` and `backend/seed_samples/`), committee student names/matric IDs have been anonymized and scanned signature images stripped while preserving layout, structure, and RM budget test cases.

## Key Capabilities

1. **Sample-Driven Verification (No Login Required for Committees)**
   - Select from HLP Admin's published reference samples in [`docs/templates.json`](docs/templates.json) (pre-seeded with the official **HLP Standard Proposal Template** and **CCC-Level Proposal Format (CCAP / MADANI)**).
   - Built-in **How It Works** walkthrough and expandable **First-Time Secretary Guide**, plus direct official `.docx` sample download.
   - Upload a `.docx` (full OOXML style, table font & spacing inspection + Auto-Fix) or `.pdf` draft (parsed offline in-browser via bundled `pdf.js` — zero server upload required).
2. **Comprehensive Checking Engine (Template + CCC Policy)**
   - **Page Layout & Typography:** A4 dimensions, margins, paragraph & per-table font family (`TABLE_FONT_MISMATCH` / `TABLE_FONT_SIZE_ISSUE`), font sizes, bold/uppercase headings, justification, line spacing (`LINE_SPACING_MISMATCH`), multi-page page numbers, cover page fields, and cover logos.
   - **Structure, Tables & Signatories:** Required section headings & ordering, section numbering continuity, Cover vs. Details cross-checking (`COVER_DETAILS_MISMATCH`), Tentative/Schedule, Committee Members (with 7-digit IIUM matric check), Budget tables, MADANI S.C.R.I.P.T alignment, and Approval/Endorsement chain order & titles (`Prepared by`, `Checked/Verified by`, `Recommended by`, `Approved by`, optional Collaborating Dean, date lines).
   - **CCC Practical & Policy Checks:** Grouped unfilled sample blanks (`____`, `(NAME)`, `[Position]`), RM budget line arithmetic & grand total verification, RM 10.00/pax refreshment cap, RM 3,000.00 programme total cap & unexplained budget deficit checks, 21-day minimum submission lead-time / past-date checks, and calendar date vs. weekday verification.
   - **AI Content & Language Review (Optional on FastAPI backend):** Bilingual English & Bahasa Melayu review tailored for IIUM/HLP terminology using Gemini or any OpenAI-compatible API. Deterministic checks always run free and offline without an API key.
3. **Interactive Fix Workflow, Auto-Fixer & Readiness Slip**
   - **Safe `.docx` Auto-Fixer & 1-Click Re-Check:** Automatically repairs A4 page size, standard margins, base paragraph/table font families & sizes, line spacing, and clean blank-paragraph formatting in-browser, downloads `<file>_HLP_Fixed.docx`, and compares `v1 -> v2 -> v3` score deltas in local **Revision History**.
   - **Step-by-Step Fix Drawer & Preview:** Guided issue walkthrough (*"Sample expects vs. Your draft has"*), severity-highlighted document preview, **Copy WhatsApp Fix List**, and formal printable **HLP Pre-Check Readiness Slip** (`Pre-Check Slip (PDF)` via browser print-to-PDF).
4. **HLP Admin Portal & Global Live Publishing (`/admin` tab)**
   - Protected login (`admin` / `hlp-admin-2026` default; overrides supported locally or via `HLP_ADMIN_USERNAME` / `HLP_ADMIN_PASSWORD` on backend).
   - Upload new `.docx`/`.pdf` sample proposals (auto-extracts rules), edit typography, submission lead-time & RM policy caps, required sections, signatory chain rows, and severity (`Must Fix` vs. `Warning`) across a 4-tab Rule Editor.
   - Export/Import template JSON or **Publish Live to GitHub** directly from the browser using a scoped GitHub Personal Access Token (`docs/templates.json` + uploaded `docs/samples/*.docx` via GitHub Contents API) so all PMs & Secretaries receive updated templates immediately.

## Running Locally

```bash
# 1. Install backend packages
pip install -r requirements.txt

# 2. Build frontend
cd frontend && npm install && npm run build && cd ..

# 3. Start unified web server
./start.sh
```

## Environment Variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `HLP_STORAGE_DIR` | `./data` | SQLite DB & uploaded sample files directory |
| `HLP_ADMIN_USERNAME` | `admin` | Initial HLP Admin username |
| `HLP_ADMIN_PASSWORD` | `hlp-admin-2026` | Initial HLP Admin password |
| `HLP_SESSION_SECRET` | auto-generated | HMAC key for Admin session tokens |
| `AI_PROVIDER` | `gemini` | `gemini`, `openai_compatible`, or `disabled` |
| `GEMINI_API_KEY` | empty | Optional Gemini API key |
| `OPENAI_API_KEY` | empty | Optional OpenAI-compatible API key |
| `AI_MODEL` | `gemini-2.5-flash` | AI model identifier |
| `AI_BASE_URL` | `https://api.openai.com/v1` | Base URL for OpenAI-compatible providers |

## Running Tests

```bash
pytest tests/test_parser_and_checker.py -v
```
