# HLP Proposal Checker Website · CCC IIUM

- **Live Public Website (GitHub Pages):** https://preciousmonk.github.io/hlp-proposal-checker/
- **1-Click Free Full-Stack Deploy (Render — adds `.pdf`, PDF reports & optional AI review):** https://render.com/deploy?repo=https://github.com/PreciousMonk/hlp-proposal-checker

A responsive web platform built for the **Huffaz Leadership Program (HLP)** under the **Credited Co-Curricular Centre (CCC), International Islamic University Malaysia (IIUM)**.

Program Managers and Programme Secretaries can verify whether their `.docx` (in-browser on GitHub Pages) or `.docx`/`.pdf` (on the FastAPI server) proposal drafts adhere to the official HLP sample proposal(s) before submitting to HLP Exco and CCC.

> **Privacy Note:** In public copies of `CCC_Proposal_Maqasid_Quran_Tafsir.docx` (`docs/samples/` and `backend/seed_samples/`), committee student names/matric IDs have been anonymized and scanned signature images stripped while preserving layout, structure, and RM budget test cases.

## Key Capabilities

1. **Sample-Driven Verification (No Login Required for Committees)**
   - Select from HLP Admin's published reference samples (pre-seeded with the official **HLP Standard Proposal Template** and **CCC-Level Proposal Format (CCAP / MADANI)**).
   - Download the exact official `.docx` sample directly from the checker page.
   - Upload a `.docx` (recommended for deep typography/style inspection) or `.pdf` draft.
2. **4-Layer Checking Engine**
   - **Page Layout & Typography:** A4 dimensions, margins, font family (with full OOXML style inheritance), font sizes, bold/uppercase headings, justification, line spacing, cover page fields, and cover logos.
   - **Structure, Tables & Signatories:** Required section headings & ordering, section numbering continuity, Programme Details fields, Tentative/Schedule, Committee Members (with 7-digit IIUM matric check), Budget tables, MADANI S.C.R.I.P.T alignment, and Approval/Endorsement chain (`Prepared by`, `Checked/Verified by`, `Recommended by`, `Approved by`).
   - **Practical Sanity Checks:** Unedited sample blanks (`____`, `(NAME)`, `[Position]`, leftover template instructions), RM budget line multiplication & grand total verification, item numbering continuity, and calendar date vs. weekday verification.
   - **AI Content & Language Review (Optional):** Bilingual English & Bahasa Melayu review tailored for IIUM/HLP terminology using Gemini or any OpenAI-compatible API. Deterministic checks always run free and offline without an API key.
3. **Interactive Results & Exports**
   - Readiness verdict & category scorecard.
   - *"Sample expects vs. Your draft has"* issue cards with section locations and step-by-step fixes.
   - Side-by-side document preview with inline severity highlights synchronized with the issue list.
   - **Download PDF Report** and one-click **Copy WhatsApp Fix List**.
4. **HLP Admin Portal (`/admin` tab)**
   - Protected login (`POST /api/admin/login`). Default credentials on first run: `admin` / `hlp-admin-2026` (override via `HLP_ADMIN_USERNAME` and `HLP_ADMIN_PASSWORD`, or update inside Settings).
   - Upload new `.docx`/`.pdf` sample proposals (auto-extracts rules), edit rules & severity levels (`Must Fix` vs. `Warning`), set default sample, and configure AI provider/key.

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
