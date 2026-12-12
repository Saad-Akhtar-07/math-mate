# Adaptive tutoring: requirements reference

Learner model (BKT), tutoring policy and teaching-style bandit. State of the code on **6 December 2026**, branch `fix/policy`.

This file is source material for MathMate's Software Requirements Specification (SRS). It describes what the system **does now**, as numbered, testable requirements, and marks what is only planned. The plan and research reasoning are in `docs/tutoring-policy-plan.md`. The BKT equations and evaluation method are in `docs/bkt-model.md`. Table definitions are in `docs/schema.md` and `supabase/migrations/`.

**If this file and the code disagree, the code wins.** Order of authority: code and SQL migrations, then `docs/schema.md` and `docs/bkt-model.md`, then this file.

**Status labels:**
- **Built:** implemented and covered by automated tests.
- **Built, off:** implemented and tested, but behind a switch that is off by default.
- **Planned:** agreed design, not implemented. An SRS must not describe it as an existing feature.

---

## 1. Purpose and scope

MathMate is a web application for O Level Mathematics practice (Cambridge 4024 past-paper questions). A student types working or uploads a photo for one question part and presses **Check my work**. An AI **Marker** marks it against the official mark scheme. Code validates and totals the marks. A Socratic **tutor** chat then helps the student fix each mistake, one step at a time, without giving away the answer early.

This reference covers three connected features:

1. **Learner model ("student memory"):** a Bayesian Knowledge Tracing (BKT) estimate of how well each student has mastered each syllabus learning outcome.
2. **Tutoring policy (the "Decider"):** plain rules that decide how much help to give and which kind of help, using the learner model, the Marker's mistake and the conversation.
3. **Teaching-style bandit (the "Approach picker"):** a multi-armed bandit that learns which of two equally helpful teaching styles works better at each help level.

Out of scope here: authentication, the question bank, image upload, the Marker's internal prompt, voice input and page layout.

## 2. Users and operators

| Role | Interaction with these features |
|---|---|
| Student | Submits work, chats with the tutor, presses help buttons, sees marks, feedback and skill levels. The only end-user class. |
| Project team (operator) | Sets server switches (`MATH_MATE_BANDIT`, budgets), applies migrations, runs rebuild and evaluation scripts, approves any paid AI test batch. |
| Supervisor / examiner | Reads reports and evaluation results. No system access is required. |

## 3. Components and glossary

| Name in this file | What it is | Uses AI? |
|---|---|---|
| **Marker** | Marks one submitted attempt against the part's marking points. Returns a status, a decision per marking point and a list of mistakes. | Yes (DeepSeek, low reasoning effort) |
| **Mark rules** | Deterministic code that validates the Marker's output and adds up the marks. The model chooses points; code totals them. | No |
| **Listener** (code: observer) | Classifies each chat message the student types. | Yes |
| **Decider** (code: policy) | Rules that choose the help level, teaching move, tone and session progress. | No |
| **Approach picker** (code: bandit) | Chooses between two equal-help teaching styles at the level the Decider chose. | No |
| **Writer** (code: composer) | Writes the tutor's reply for the chosen teaching move. | Yes |
| **Answer guard** (code: leak guard) | Stops a reply that would reveal the final answer before the student has earned it. | No |
| **Student memory** | Append-only learning evidence, BKT skill states, misconception memory and help history. | No |
| **Mistake** | One Marker-identified error. It has a quoted step, a description, a type (`conceptual`, `method`, `calculation`, `notation`, `reading`), a learning outcome code, an optional misconception id and the marking points it lost. |
| **Learning outcome** | An official syllabus outcome code (for example `2.5.1`). Learning evidence and mastery are keyed by it. |
| **Help level** | 0 (no help yet) to 5 (full solution). See TP-4. |
| **Turn** | One student message, or button press, and the tutor's reply. |
| **Session** | The tutoring loop for one student and one question part. |

## 4. Learner model (BKT)

| ID | Requirement | Status |
|---|---|---|
| LM-1 | The system shall keep, for each student and each learning outcome, a mastery probability under the active model version `bkt-context-time-v2`. | Built |
| LM-2 | Only a completed and validated Marker result shall create learning evidence. Tutor chat shall never change mastery. Results marked `unreadable`, `off_topic` or `needs_review` shall create no evidence. | Built |
| LM-3 | Each marked attempt shall get one context, decided without AI when the assessment is created. **Independent:** the student never received tutor help (a completed turn with assistance > 0) on that question part. **After solution:** the tutor had shown the full solution. **Assisted:** any other help. Evidence weights are 1.0, 0.5 and 0.25 respectively. | Built |
| LM-4 | For each learning outcome the attempt touches, a full score shall count as **correct** and any lower score as **incorrect**. Marks lost to a mistake on a supporting outcome count against that supporting outcome, not against the part's main outcomes. | Built |
| LM-5 | Each update shall apply, in order: (a) time-based forgetting, (b) a Bayesian correct/incorrect observation using the context's guess and slip, (c) the context's learning transition. Equations: `docs/bkt-model.md`. | Built |
| LM-6 | Work submitted after a shown solution shall not count as evidence of correctness. It shall apply only a small learning transition (0.05), **once per student and question part**. Repeat submissions shall leave mastery unchanged. | Built |
| LM-7 | A student with no history for an outcome shall start at `P(L0) = 0.5` on their first reliable Marker attempt. When the active version first meets an outcome, it shall replay that student's earlier evidence for it in time order, without inventing past forecasts. | Built |
| LM-8 | Confidence shall be `n / (n + 2)`, where `n` counts independent and assisted observations. A state is **trusted** from confidence 0.5, that is two observations. | Built |
| LM-9 | A trusted state shall be labelled **strong** (mastery ≥ 0.75), **developing** (≥ 0.50) or **weak** (< 0.50). An untrusted state shall be shown as "too early to tell". The tutor and the student's pages shall use these same labels and the same threshold. | Built |
| LM-10 | Forgetting shall be applied when the student next uses that outcome, never by a background job. Reads shall project forgetting without writing to the database. | Built |
| LM-11 | Readers: the Decider (starting help level, level-3 default style, bandit context); the Writer (a learner summary of at most 4 short lines); the student's pages (skill level per subtopic, focus area, suggested next question). The Marker shall never read student memory, so marks depend only on the submitted work. | Built |
| LM-12 | Misconception memory: a Marker mistake with a listed misconception id shall record a "misconception observed" event. A later full-mark result on the same part shall record "resolved" for misconceptions seen since that session began. "Recurring difficulties" are at most 2 misconceptions from the last 90 days that were observed more often than resolved. | Built |
| LM-13 | Every transition shall be audited (context, observed label, whether it was used, elapsed days, forgetting bucket, mastery before and after each stage). Every independent attempt shall get a forecast stored **before** its result is known, for offline Brier-score and log-loss comparison. | Built |
| LM-14 | Two baselines shall be kept for evaluation only, never for live tutoring: standard BKT `bkt-shadow-v1` (independent attempts only, no forgetting) and the weighted average `mastery-v1`. | Built |
| LM-15 | Writing evidence shall be idempotent and exactly once per assessment. The tutor shall wait for this to finish before reading memory, so it never acts on stale data. | Built |
| LM-16 | Model parameters are versioned, unfitted hypotheses. Any change shall create a new model version, and existing accounts can be rebuilt from evidence with `python -m backend.scripts.rebuild_context_bkt_states --apply`. | Built |

**Active parameters (`bkt-context-time-v2`)**

These are pooled across all outcomes and not fitted to data.

| Context | Learn `P(T)` | Slip `P(S)` | Guess `P(G)` | Correctness used? |
|---|---:|---:|---:|---|
| Independent | 0.10 | 0.10 | 0.20 | Yes |
| Assisted | 0.20 | 0.10 | 0.40 | Yes (a higher guess makes it weaker evidence) |
| After solution | 0.05, once per part | — | — | No |

`P(L0)` = 0.50. Forgetting by days since the previous attempt: 0–15 days → 0.00, 16–30 → 0.02, 31–60 → 0.05, over 60 → 0.10.

## 5. Tutoring pipeline and policy (`policy-v4`)

| ID | Requirement | Status |
|---|---|---|
| TP-1 | There shall be at most one active session per student and question part. A session starts on the first chat or after a marked attempt without full marks. A full-mark attempt resolves it, recorded as `resolved` or `resolved_with_solution`. | Built |
| TP-2 | A typed message shall pass through Listener → Decider → (Approach picker) → Writer → Answer guard. The three help buttons skip the Listener: **Give me a hint** (`hint`), **Explain the idea** (`explain`), **Show the next step** (`show_step`). | Built |
| TP-3 | The Listener shall return: intent (`attempt`, `question`, `asks_for_answer`, `affirmation`, `off_topic`); attempt result (`correct`, `partial`, `incorrect`, `none`); mood (`neutral`, `confused`, `frustrated`); and an optional listed misconception id. Output it cannot read shall be treated as an attempt with result `none`, meaning no progress. | Built |
| TP-4 | The help ladder shall have these levels (rule-default move first, the bandit's alternative second): 1 guiding question / explain your step; 2 small hint / formula reminder; 3 explain the idea / similar example; 4 one worked step / finish the step; 5 full solution. Moves with no help amount: encourage, redirect, invite resubmit. | Built |
| TP-5 | The Decider shall apply these rules **in this order**: (1) 15 turns reached → full solution; (2) solution already shown → answer a question with an explanation, otherwise invite a rewrite; (3) off-topic → redirect; (4) correct attempt → move to the next mistake (help level resets to 0), or invite resubmission if none remain; (5) Show step → worked step; (6) Explain → explanation at the current level; (7) asks for the answer → full solution if level ≥ 4, otherwise up one level; (8) question → explanation; (9) acknowledgement → encourage; (10) first help on a mistake → starting level (TP-6); (11) partial progress → same level, other style; (12) otherwise (no progress, or Hint) → up one level, at most 4. | Built |
| TP-6 | Starting level for each new mistake: a misconception seen at least twice → 3; a reading mistake → 1; a conceptual or method mistake by a **weak** student → 3; a calculation or notation slip by a **strong** student → 1; otherwise 2. A frustrated message adds 1 (at most level 4) only on a mistake's first help. The Hint button caps first help at level 2. | Built |
| TP-7 | Rule-default style at level 2: formula reminder first for conceptual and method mistakes, small hint first otherwise. At level 3: an explanation first for developing or strong students, a similar example first for weak or too-early students (expertise reversal effect). | Built |
| TP-8 | Frustration or confusion shall make the tone warm. Confusion shall never raise the level. | Built |
| TP-9 | The full solution shall appear only at the 15-turn cap, or after an answer request when a worked step (level 4) has already been shown. The Hint button shall never go above level 4. | Built |
| TP-10 | A new Marker result shall restart the mistake list and the no-progress count. Help already reached is carried over, capped at level 3. | Built |
| TP-11 | Least-privilege Writer context: below level 4 the Writer shall receive no marking points and no answer. At level 4 it shall see only the marking points the current mistake lost. At level 5 it shall see the full scheme and answer. | Built |
| TP-12 | The Answer guard shall check every reply below level 4 and every "finish the step" reply. Text is released a sentence at a time. On a leak the reply is regenerated once, then replaced by a safe fallback text. A value the student has already written may be confirmed. | Built |
| TP-13 | Marker feedback and the "how it was marked" review shown to the student shall not reveal the final answer unless the student wrote it. They shall show mark codes, never mark-scheme text. A mistake's description is withheld, because the tutor gives that help stepwise. | Built |
| TP-14 | Every turn shall store the Listener's output, all the Decider's inputs, the move, the help amount, the reason, and the policy and prompt versions. Prompt versions are content hashes. | Built |
| TP-15 | Reliability: each message has a client id, so a repeat returns the saved reply. Only one reply can be in progress per session. A reply stuck for 2 minutes is marked interrupted. A failed turn may be retried once. A streamed reply is saved even if the browser disconnects. | Built |
| TP-16 | The Answer guard shall recognise the answer by text and by form. Form means the same number in another notation (decimal, fraction, mixed number, standard form) or the same expression with its terms or factors in another order, compared with SymPy by a bounded parser with simplification switched off. Equal value alone shall not count as the answer, and arithmetic shall not be evaluated. The form check shall be off for an answer whose form is printed in the question or already written by the student. Maths that cannot be parsed shall be checked by text only. | Built |

The research reason for each rule (contingent tutoring, help abuse, affect research, expertise reversal) is in `docs/tutoring-policy-plan.md`, section 3.

## 6. Teaching-style bandit (`bandit-v1`)

### 6.1 What it chooses

| Level | Style A (rule default) | Style B (alternative) | Research basis for B |
|---|---|---|---|
| 1 | Guiding question | **Explain your step** (`talk_through`): the student explains their own step and spots the error | AutoTutor "pump" |
| 2 | Small hint or formula reminder (TP-7) | The other one | — |
| 3 | Explanation or similar example (TP-7) | The other one | Expertise reversal |
| 4 | One worked step | **Finish the step** (`completion_step`): most of the step is shown, the student completes the last part | Faded worked examples |
| 5 | Full solution | — (never chosen by the bandit) | Safety |

### 6.2 Requirements

| ID | Requirement | Status |
|---|---|---|
| BD-1 | The bandit shall only choose between the two styles at the level the Decider already chose. It shall never change the level, the full solution, the 15-turn cap, the tone or what a button promises. Both styles have the same help amount. | Built, off |
| BD-2 | It shall choose only for these decisions at levels 1–4: first help, no progress, Hint escalation, answer-request escalation and partial progress. It shall not choose for Show step, Explain, answers to questions, the question after a fix, the turn cap, the full solution, anything after the solution, or a Hint press at level 1 (which keeps the guiding question). | Built, off |
| BD-3 | Choosing shall use Thompson sampling: each style's success rate has a `Beta(1 + wins, 1 + losses)` belief, and style B is chosen with probability `P(B's rate > A's rate)`. This probability is computed exactly by numerical integration (2,000 cells), limited to **0.2–0.8**, rounded to 4 decimal places, then used for one random draw. | Built, off |
| BD-4 | Each decision shall store **exactly the chance it was chosen with**, so styles can later be compared fairly with inverse-probability weighting. | Built, off |
| BD-5 | Scoring: the next event settles the open decision. Listener result correct / partial / incorrect → 1 / 0.5 / 0. Asking for the answer, or pressing Hint or Show step instead of trying → 0. Question, acknowledgement, off-topic or Explain → wait. Listener could not classify the attempt → closed with no score. | Built, off |
| BD-6 | If the student presses Check my work before trying again in chat, the Marker shall score the open decision: all of that mistake's lost marks won back → 1, some → 0.5, none → 0, full marks → 1. | Built, off |
| BD-7 | A session shall have at most one open decision; the database enforces this. A new decision closes any still-open one. Settling, logging and saving the reply happen in one database statement. | Built, off |
| BD-8 | Scoreboard: wins and losses per level and style, rebuilt on every turn from scored `real` rows of the current bandit version. A score of 0.5 counts as half a win and half a loss. | Built, off |
| BD-9 | Data source: `real` (students), `simulated` (AI-played students, Phase 3), `test` (fake AI provider, or team accounts listed in `MATH_MATE_BANDIT_TEST_USERS`). Test rows shall never be learned from. | Built, off |
| BD-10 | Switch `MATH_MATE_BANDIT=on/off`, default **off**. Off shall behave exactly as `policy-v4` and write no bandit rows, but an already-open row is still scored. Turns are labelled `policy-v5-bandit` when on and `policy-v4` when off. | Built |
| BD-11 | The bandit shall make no AI calls and add no database round trips to a chat turn. Computing a choice takes about 1 ms. | Built |
| BD-12 | Each decision row shall hold: turn, session, student, the Marker result and mistake it concerns, level, skill category, mistake type, both styles, the chosen style, its chance, bandit and policy versions, data source, score (0, 0.5 or 1), score source (Listener or Marker) and when it closed. It shall hold no student text. | Built |
| BD-13 | **AI warm start:** AI-played students give a first guess. It is capped at 10 real tries' worth per style, stored as `simulated`, dropped if real data disagrees after 30 real tries per style, and never used as evidence. It requires an approved paid AI budget. | Planned |
| BD-14 | **Monitoring report** (read-only): tries, success rate and current chance per level and style; real and simulated shown separately; decisions left unscored ("left the chat"); Listener-vs-Marker agreement. | Planned |
| BD-15 | When a style's prompt changes, its old counts shall be halved, so the new version is learned quickly. Turns already store the prompt version. | Planned |
| BD-16 | **Personalisation:** separate scoreboards per skill category, then per mistake group, added only when there is enough real data. Both values are already stored on every decision. | Planned |
| BD-17 | **Evaluation:** compare against the previous version using real students only, with inverse-probability weighting. Measures: steps fixed after help, average help level per fixed step, how often the full solution is shown, answer requests and abandoned chats, and later independent results on the same skill. Results are reported as ranges. | Planned (March–April 2027) |

## 7. Non-functional requirements

| ID | Requirement | Status |
|---|---|---|
| NF-1 | **Paid AI budget:** every model call shall be reserved at its worst-case cost (reasoning tokens included) before the request, under a daily cap for the whole app (default $0.50) and per student (default $0.05). There shall be no automatic retries. The usage ledger stores no prompts, student work, keys or image URLs. | Built |
| NF-2 | Routine and automated tests shall never call a paid AI provider: they use a fake provider with network access blocked. Live tests are opt-in and need the owner's approval for a specific, bounded batch (AGENTS.md). | Built |
| NF-3 | The model is `deepseek-flash`. Prices are in `backend/app/ai/pricing.py` (verified 19 Nov 2026: $0.30 per million input tokens without cache, $1.20 per million output tokens). | Built |
| NF-4 | **Privacy:** all learner-model and tutoring tables sit in a server-only database schema with row-level security and no public grants. The student id comes from the verified login token, never from the browser. | Built |
| NF-5 | **Reproducibility:** learner model, policy, bandit and prompts each carry a version label. Evidence is append-only. Changing a parameter means a new version. | Built |
| NF-6 | **Latency:** the bandit adds no database round trips to a chat turn. Model latency observed in the 6 Dec 2026 live check: Listener about 1.0–1.4 s, Writer about 1.1–1.6 s, Marker about 2.2–3.6 s. | Built (one small sample) |
| NF-7 | **Reliability:** marking jobs run in a durable queue. A job is claimed atomically, so a duplicate delivery cannot trigger a second model request. Typed work allows at most one format-repair request; a visual answer allows exactly one request. Writing student memory is idempotent. | Built |

## 8. Main flow (example used in the live check)

1. The student submits wrong working. The Marker marks 2/3 and finds one method mistake. BKT records an **independent** attempt.
2. The student presses **Give me a hint**. BKT rates the student weak on this outcome, so the rules would start at level 3, but the Hint button caps it at 2. The bandit picks a level 2 style and logs its chance.
3. The student types a wrong attempt. The Listener says `incorrect`, so the previous choice scores 0. The Decider moves to level 3 and the bandit picks the level 3 style.
4. The student presses **Check my work** with corrected working. The Marker gives 3/3. The open bandit decision scores 1 (Marker). BKT records an **assisted** attempt. The session is resolved.

## 9. Verification evidence (6 Dec 2026)

- **Automated tests:**
  - Learner model: `backend/tests/test_bkt.py`, `test_learner_model.py`.
  - Policy: `test_policy.py`, including scripted students: keeps asking, never tries, frustrated, strong-student slip, several mistakes.
  - Bandit: `test_bandit.py` (72 tests).
  - Writer and answer guard: `test_composer.py`, `test_leak_guard.py`.
  - Wiring: `test_tutoring_turn.py`.
  - End to end: `test_tutoring_db.py` (rollback-only, fake AI).
  - Backend fast suite: 549 passed. Frontend: 77 passed.
- **Planted-answer tests:** scripted students for whom the *alternative* style really works better. Over 8 random seeds, the bandit reached its 80% limit for the winner within 2–30 decisions (80% vs 40%), 2–65 (70% vs 40%) and 2–105 (70% vs 50%). With the bandit on or off, scripted students get exactly the same levels and full-solution timing.
- **Fault injection:** each safety rule was broken on purpose (no 20% floor, a button offered to the bandit, the bandit changing the level, a wrong stored chance, wrong partial or unclassified scoring). The tests caught all 8.
- **Live check** (owner-approved batch of up to 10): 7 requests, $0.0028, with BKT, policy, bandit, Listener scoring and Marker scoring working together. Both new styles followed their instructions without revealing the answer.
- **Listener vs Marker agreement:** 2 of 2 checkable labels agreed. That is too little data to rely on (`docs/tutoring-policy-plan.md`, Step 2 result).

## 10. Assumptions, limitations and open issues

- BKT parameters and policy thresholds (0.5 / 0.75, 2 repeats, 15-turn cap, 20% floor) are **unfitted hypotheses**. They must be fitted and evaluated on held-out data before any claim of improvement.
- The bandit's score depends on the Listener's labels, which are not yet validated on real data.
- With no data, the bandit chooses 50/50. That is safe, because both styles give the same help. Telling styles apart needs about 20 tries per style for a large difference (80% vs 40%) and about 350 for a small one (70% vs 60%).
- AI-played students are known to behave unlike real learners. Simulated data is therefore only a capped first guess (BD-13).
- In one live sample, the formula reminder applied the rule to the student's own numbers, which its instruction forbids. If this repeats, the two level-2 styles would not give equal help.
- Rejected by the team: an extra "explain in your own words why that works" question after each fix.
- Open questions: the expected number of students before the evaluation, and the budget for the AI warm start.

## 11. Traceability

| Requirements | Code | Tests | Other docs |
|---|---|---|---|
| LM-1–LM-16 | `backend/app/tutoring/bkt.py`, `learner_model.py`, `backend/app/services/learning.py`, `assessments.py` | `test_bkt.py`, `test_learner_model.py`, `test_tutoring_db.py`, `test_dashboard_skills.py` | `docs/bkt-model.md`, `docs/schema.md` |
| TP-1–TP-16 | `backend/app/tutoring/policy.py`, `observer.py`, `composer.py`, `leak_guard.py`, `equivalence.py`, `backend/app/services/tutoring.py`, prompts in `backend/app/ai/prompts/` | `test_policy.py`, `test_composer.py`, `test_leak_guard.py`, `test_tutoring_turn.py`, `test_tutoring_db.py` | `docs/tutoring-policy-plan.md` §1–3 |
| BD-1–BD-12 | `backend/app/tutoring/bandit.py`, `policy.py` (`approaches`, `bandit_options`), `backend/app/services/tutoring.py`, `assessments.py`, `backend/app/core/config.py`, migration `20261206000000_tutor_bandit_decisions.sql` | `test_bandit.py`, `test_tutoring_turn.py`, `test_tutoring_db.py`, `test_composer.py` | `docs/tutoring-policy-plan.md` §4, `docs/schema.md` |
| BD-13–BD-17 | not built | — | `docs/tutoring-policy-plan.md` §5–8 |
| NF-1–NF-7 | `backend/app/ai/gateway.py`, `pricing.py`, migration `20261021000000_llm_call_reservation.sql`, `backend/tests/conftest.py` | `test_ai_gateway.py`, `test_task_queue.py` | `AGENTS.md`, `docs/schema.md` |

## 12. Research references

Full list with links: `docs/tutoring-policy-plan.md` (References) and `docs/bkt-model.md` (Research basis). The main sources are:
- Corbett & Anderson BKT, with contextual guess and slip (Baker, Corbett & Aleven), scaffolding context (Sao Pedro et al.) and time effects (Qiu et al.).
- Contingent tutoring (Wood).
- Help abuse (Baker et al.) and bottom-out hints (Shih, Koedinger & Scheines).
- Confusion (D'Mello et al.).
- Expertise reversal (Kalyuga) and faded worked examples (Renkl & Atkinson).
- AutoTutor (Nye, Graesser & Hu).
- Bandits in tutoring (Clément et al.), statistical consequences of bandits (Rafferty et al.), reward design (Doroudi et al.) and safe warm start (Zhang et al.).
