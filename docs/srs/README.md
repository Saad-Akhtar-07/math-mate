# SRS source material

This folder holds requirement-level descriptions of MathMate, written so an agent or person drafting the Software Requirements Specification (SRS) can use them directly. Each file states what the system does **now**, as numbered requirements with a status (Built, Built but off, Planned), and traces every requirement to code, tests and design docs.

| File | Covers |
|---|---|
| `adaptive-tutoring.md` | Learner model (BKT), tutoring policy (help ladder, Listener, Writer, Answer guard) and the teaching-style bandit, with their non-functional requirements, verification evidence, limits and traceability |

## Using it for the SRS (ISO/IEC/IEEE 29148 or IEEE 830 layout)

| SRS section | Where to find the content |
|---|---|
| Introduction: purpose, scope, definitions | §1 Purpose and scope, §3 Components and glossary |
| Overall description: product perspective, functions, user classes | §2 Users and operators, §3, §8 Main flow |
| Constraints, assumptions and dependencies | §7 (budget, privacy, model), §10 Assumptions and limitations, `AGENTS.md` |
| Specific requirements: functional | §4 (LM-*), §5 (TP-*), §6 (BD-*) |
| Specific requirements: non-functional | §7 (NF-*) |
| Data requirements | §4 parameters, BD-12, and `docs/schema.md` |
| Verification | §9 Verification evidence |
| Traceability matrix | §11 |
| Future work | requirements marked **Planned** (BD-13 to BD-17) |

## Rules for writers

- Report **Planned** requirements as future work, never as existing features. **Built, off** means implemented and tested, but switched off in production until real students use it.
- Keep the stated limits honest: BKT parameters and policy thresholds are unfitted hypotheses. The bandit has no real data yet, and Listener labels are not yet validated.
- Requirement IDs are stable. Add new IDs; never renumber or reuse old ones.
- If code and this folder disagree, the code and SQL migrations win. Report the mismatch instead of guessing.

Other sources for the rest of the SRS: `README.md` (product overview), `docs/frontend.md` (student pages), `docs/schema.md` (data model and assessment jobs), `backend/README.md` (running and configuration), `docs/backend-guide.html` (plain-language component diagrams).
