# Spec — rc.2 fixes

Status: building since 2026-12-27. Phase 4 item. Fixes from the 1.0.0-rc.1 audit; built together with `ux-refresh`.

## Goal

The core flow (interview → draft → export) works with every model an admin can pick, and never passes off a partial
result as a finished one.

## Decisions

| Finding | Fix | Why |
|---|---|---|
| Newer Claude models reject a forced `tool_choice` (400), so coverage failed silently and nothing was drafted | Anthropic structured output uses `output_config.format` (JSON schema) | Supported by every current Claude model, with thinking |
| Cut-off output was saved as a finished section | Adapters read the stop reason. New error codes `truncated` and `refused` | The model's own signal is the only reliable one |
| | A stream that ends without a stop reason is `truncated` too, and so is Gemini's `OTHER`. OpenAI-compatible servers that send no `finish_reason` count as finished once `[DONE]` arrives | A proxy can close the connection mid-sentence without an error |
| | Draft: the cut-off text is kept as a `partial` section marked `cut_off`, which offers Draft again and Keep as is; the run continues. Cut off before any text: the section stays empty and the summary names it | The text is useful, but must not look complete |
| | Chat: the reply is saved as interrupted. Revise: no proposal, an error instead | Accepting half a section would delete the rest |
| 8,192 output tokens included thinking | 32,000 for streamed text, 16,000 for structured output (Anthropic) | Thinking counts toward the limit |
| "Connected" didn't mean the model works | Saving a default model makes one small structured call with it; a failure blocks saving with the reason. No answer within 60 s counts as one (`timeout`) | A listing call can't show it |
| Context budget assumed 128k for every model | The default model's context window is stored with the setting and used by every pipeline; unknown stays 128k | Small local models overflowed |
| `interviewHints` never reached the model | Included in the interview prompt | Admins can edit them, so they must have an effect |
| No language rule although PRD promises one | Reply in the user's language; write sections in the conversation's language. Codes and requirement table headers stay as given | The requirement index parses those headers |
| Tall diagrams were cut across PDF pages, after a page with only a heading | A diagram is scaled to fit one page and stays with its heading | |
| Requirement codes wrapped (`FR-` / `001`) | No wrapping in code cells | |
| Advisories in `ws`, `dompurify`, `es-toolkit` | Patched versions through pnpm overrides | Transitive only |

Model choice stays with admins: one model for the instance.

## Data model

- Migration 0018: `instance_settings.default_model_context integer null`, `document_sections.cut_off boolean` (and
  `completeness_note`, see `ux-refresh`).
- An instance upgraded from rc.1 has no stored context window until an admin clicks "Check again" under Admin → LLM →
  Default model (or saves another one); until then the 128k assumption stays.

## Tests

| Test | Proves | Level |
|---|---|---|
| Anthropic request has `output_config.format` and no `tool_choice`; unsupported keywords are gone | New models accept it | unit (llm) |
| Each adapter: length stop → `truncated`, refusal → `refused`, usage kept | The signal is read | unit (llm) |
| Each adapter: a stream that just closes → `truncated` | A dropped connection isn't a finished section | unit (llm) |
| Saving the same default again stores its context window | Upgraded instances can get it | integration, e2e |
| Cut-off draft → `partial` + `cut_off`; cut-off revise → error, no proposal | Never shown as finished | integration |
| A model that rejects the check isn't saved as default | "Connected" means usable | integration |
| Context window reaches the pipelines | Budget fits the model | integration |
| Interview prompt has the hints and the language rule | | unit (llm) |
| Tall diagram fits one page with its heading | | worker |

## Out of scope

- Tests of writing quality against real providers (needs keys and a budget); prompt caching; summarizing old turns.
- Requirement codes can still wrap in DOCX; only the PDF is fixed.
