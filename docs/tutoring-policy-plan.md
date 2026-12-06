# Tutoring policy improvement plan

Status: agreed direction. **Phase 1 is implemented as `policy-v4`** and **Phase 2 is built as `bandit-v1` (label `policy-v5-bandit`)**, switched off by default (6 Dec 2026, tested with mocks only). Phases 3–5 are not built yet.

## Summary

| Phase | What | Needs real students? | Uses paid AI? |
|---|---|---|---|
| 1 | **Improve the rules** (policy v4): five fixes, each backed by research or by a clear logic bug | No | No |
| 2 | **Build the bandit in code.** The rules choose the help **level**; the bandit chooses between two **approaches** at that level (levels 1–4) | No (tested with mocks) | No |
| 3 | **AI warm start:** AI-played students give the bandit a first, weak scoreboard so it doesn't start from zero | No | Yes, a small batch approved in advance |
| 4 | **Real students take over:** MathMate keeps learning from real use and improves over time | Yes | No extra calls |
| 5 | **Personalise:** separate scoreboards per type of student | Yes | No |

Each change is labelled with its basis:
- **Research:** published studies support it.
- **Logic:** it fixes a bug or inconsistency in our code.
- **Hypothesis:** our own choice. Data has to confirm it.

Every phase gets a new version label, so results can always be compared and reproduced.

---

## 1. How the policy works today (policy-v3-bkt)

| Level | What the tutor does |
|---|---|
| 1 | Asks a guiding question |
| 2 | Small hint or formula reminder (fixed choice by mistake type) |
| 3 | Explains the idea or shows a similar example (fixed choice by mistake type) |
| 4 | Shows one worked step |
| 5 | Shows the full solution |

- First help usually starts at level 2. It starts at level 3 for a conceptual mistake when the student is weak in that skill, or when the same misconception has been seen twice. It starts at level 1 for a calculation slip when the student is strong.
- Every message without progress moves up one level. A frustrated message moves up one extra level.
- The full solution comes at turn 15, or after the student asks for the answer and has already had enough help.

## 2. Weak spots in the current code

| # | Problem | Basis |
|---|---|---|
| P1 | The student's skill level (BKT) is used only for the **first** mistake. Every later mistake restarts at level 1. | Logic |
| P2 | Asking for the answer 3 times shows the full solution **even from level 2**, skipping the worked step. | Research: help abuse |
| P3 | **Every** frustrated message adds an extra level, so help can rise 2 levels per message. "Confused" is ignored completely. | Research: affect |
| P4 | "Reading" and "notation" mistakes get no special handling. They fall through to the defaults. | Logic |
| P5 | The numbers (mastery 0.4 / 0.7, 2 stuck turns, 15-turn cap) were never tested. | Hypothesis |

---

## 3. Phase 1: policy v4 rules

### F1. Use the student's skill level for every mistake (fixes P1). Basis: research + logic

Each new mistake gets its starting level from the same rule as the first mistake, instead of always restarting at level 1. The research basis is **contingent tutoring** (Wood and colleagues): help should match the learner at each new difficulty.

| Student in this skill (BKT) | Concept / method mistake | Calculation / notation slip | Reading mistake |
|---|---|---|---|
| Too early to tell | 2 | 2 | 1 |
| Weak | 3 | 2 | 1 |
| Developing | 2 | 2 | 1 |
| Strong | 2 | 1 | 1 |

A repeated misconception (seen at least twice) still starts at level 3, whatever the mistake type.

Differences from v3, all on purpose:
- "Weak" and "strong" now use the **same BKT levels the student sees on their pages** (weak below 0.5, strong from 0.75). v3 used its own cut-offs (0.4 and 0.7). One definition everywhere is easier to explain and defend.
- A **method** mistake by a weak student now starts at level 3, like a conceptual one. v3 did this only for conceptual mistakes.
- **Notation** slips are treated like calculation slips, and **reading** mistakes start at level 1. Both are new.
- After a step is fixed, the help level resets to 0, so the next mistake's first help uses that mistake's own type and the student's skill. v3 always continued at level 1.

### F2. Full solution: never blocked, but never skipped to (fixes P2). Basis: research

A student who keeps asking **does** get the full solution, one step of help at a time:

1. Each request for the answer moves up **one level**.
2. The worked step (level 4) is **always shown before** the full solution.
3. After the worked step, the next request for the answer shows the **full solution**. No attempt is required.

Example: a student who starts at level 2 and keeps asking gets level 3, then level 4, then the full solution.

Other paths stay as they are:
- The Hint button still goes up to the worked step at most.
- The Show step button still shows the worked step straight away.
- The 15-turn cap still shows the full solution.

Why:
- **Help-abuse research:** students who rushed through hints to reach the answer learned about two-thirds as much (Baker and colleagues).
- **Bottom-out answers can help:** Shih, Koedinger and Scheines found that seeing the answer can work like a worked example. So the solution is **slowed down, never blocked**.
- **Mastery is protected:** our BKT model already treats work submitted after a shown solution as weak evidence, so a revealed answer does not inflate the student's mastery.

### F3. Respond to mood with tone, not extra help (fixes P3). Basis: research (mixed)

- **Frustrated:** warm tone. At most **one** extra level per mistake, not one per message. As built, the extra level applies only on a mistake's **first** help. Later frustrated messages get the normal one-level step up (when there is no progress) and a warm tone.
- **Confused:** the same warm tone, no extra level.

Why: D'Mello and colleagues found that confusion often comes **before** learning. Studies also found frustration less harmful than expected (boredom and gaming were worse). No study we found says "give more help when frustrated", so the extra level is small and capped. The capped extra level itself is a **hypothesis**.

### F4. Handle every mistake type (fixes P4). Basis: logic

- **Reading:** start at level 1. The guiding question also tells the reply writer to ask the student to re-read the part of the question the step depends on.
- **Notation:** treat as a calculation slip.

### F5. Name the guessed numbers and set a research-based level 3 default (P5). Basis: research + hypothesis

- Keep today's values, but give each one a named constant and a comment saying "hypothesis, not fitted". They are already stored in every turn's decision record.
- **Level 3 default:** follow the **expertise reversal effect** (Kalyuga): worked examples help beginners most, and stronger students learn more from shorter guidance. So: too early to tell / weak → similar example first; developing / strong → explain the idea first.

### Not included (team decision)

The "explain in your own words why that works" question after a fix is **not** added. The existing `check_understanding` move stays unused.

### How Phase 1 was checked (no API cost, 0 live AI requests)

- Unit tests for every rule in `backend/tests/test_policy.py`. Three v3 tests were changed on purpose: the level after a fixed step (1 → 0), the removed "3 answer requests" shortcut, and frustration no longer adding a level on every message.
- Scripted test students in the same file. Each one sends messages through the real policy, with the session updated the way the app updates it:
  - **keeps asking:** gets levels 2, 3, the worked step, then the full solution
  - **never tries:** sees the full solution only at the 15-message cap
  - **frustrated:** gets one extra level, once
  - **strong student with a slip:** starts with a question
  - **several mistakes:** each mistake starts from its own type and skill
- A reply-writer test checks that the re-read instruction is added only for a reading mistake's guiding question.
- Results: the full backend suite passed (460 passed, 24 skipped). The tutoring database tests also passed (10 tests, rollback-only, fake AI).
- New version label `policy-v4`. Earlier turns keep `policy-v3-bkt`.

---

## 4. Phase 2: build the bandit in code

### The idea

1. The **rules decide the level**, from the student's category, the mistake type and their progress (Phase 1).
2. At that level there are **two approaches that give the same amount of help**. The **bandit picks one**, using its scoreboard.

Both approaches give equal help, so the bandit cannot "win" by simply giving more help. That is why the bandit never chooses the level or the full solution.

### The approaches at each level

| Level | Approach A (rule default) | Approach B (alternative) | Research behind the alternative |
|---|---|---|---|
| 1 | Guiding question about the step (today's move) | **Talk-through:** ask the student to explain how they did that step, so they spot the error themselves | AutoTutor's "pump" (an open prompt for the student to say more) |
| 2 | Small hint | Formula reminder | Both already exist |
| 3 | Default from F5 (similar example or explain the idea) | The other one | Expertise reversal effect |
| 4 | Worked step (today's move) | **Completion step:** show most of the step and leave the last part for the student | Faded worked examples (Renkl and Atkinson): fading generally helps, but which kind is best has mixed results |
| 5 | Full solution | — (never chosen by the bandit) | Safety |

The level 1 and level 4 alternatives are **new moves**. Each needs an instruction for the reply writer, a fallback text, an answer-leak check and tests. Approach B at level 1 is about the student's **wrong** step, so it is different from the after-fix question that was removed. The Show step button keeps using the worked step.

### How a choice is scored

The score comes from the student's **next attempt**, before the tutor gives more help:

| What happens next | Score |
|---|---|
| Fixes the step | 1 |
| Partly fixes it | 0.5 |
| Wrong again, or asks for the answer instead of trying | 0 |
| Leaves the chat | Not scored, but counted separately |

Questions and off-topic messages are skipped. The score waits for the next attempt.

### How the bandit chooses (Thompson sampling, in simple words)

- Each approach has a **win count** and a **loss count**. A score of 0.5 adds half a win and half a loss.
- To choose, the bandit draws a random "luck" number for each approach based on its counts, and picks the higher one. An approach with few tries gets bigger random swings, so it still gets tried. An approach that keeps winning gets picked more and more.

### Safety limits

- Each approach always keeps **at least a 20% chance**. The scoreboard keeps checking itself, and fair comparisons stay possible (see section 8).
- **Off switch:** one setting returns to the Phase 1 rule defaults instantly.
- The bandit **never**: chooses the level, shows the full solution, overrides a button's promise, or learns from test or demo traffic.
- The bandit is plain Python. It makes **no AI calls**.

### What gets stored (new SQL migration, append-only)

For each bandit decision:
- the turn, the level and the student category
- the approaches available and the one chosen
- **the chance it had of being chosen**
- the policy version
- the **data source**: `simulated` (Phase 3) or `real` (Phase 4)
- later: the score and when it arrived

The scoreboard is rebuilt from these rows, the same way BKT state is rebuilt from learning events.

### How Phase 2 is checked (no API cost)

Scripted test students with a **planted answer**, for example "at level 2, the formula reminder works 80% of the time and the small hint 40%". The test passes only if the bandit finds the planted winner and every safety limit holds. The report can also show **how many decisions** the bandit needed to find it.

Results so far (`backend/tests/test_bandit.py`, fake AI, 0 live AI requests). The planted winner is always the **alternative**, so a bandit stuck on the rule default would fail.
- 80% vs 40% at level 2: the winner reached its 80% limit within 2–30 decisions (8 random seeds).
- 70% vs 40% at level 4: within 2–65 decisions.
- 70% vs 50% at level 2 (a smaller difference): within 2–105 decisions.
- With no real difference, both approaches kept being tried.
- Scripted students (keeps asking, never tries, frustrated, presses Hint, partial then stuck, several mistakes) get **exactly the same levels, help amounts, full-solution timing and turn cap** with the bandit on as with the rules alone.
- Deliberately breaking each safety rule in memory (no 20% floor, bandit offered a button's promise, bandit changing the level, wrong stored chance, and so on) made the tests fail every time.

**Live check (6 Dec 2026, owner-approved batch of up to 10 requests).** Run on the owner's account (listed as test data) through the Docker app, with `deepseek-flash`, no retries and no regeneration in the harness.
- **App flow:** wrong answer → Hint → wrong attempt in chat → corrected answer. 5 requests (2 Marker, 1 Listener, 2 reply writer).
  - The BKT category (weak) was read, and the Hint button correctly capped first help at level 2.
  - The bandit chose at levels 2 and 3 with a 50% chance (empty scoreboard), and its rows were stored as `test`.
  - The Listener scored the hint choice 0, and the Marker scored the level 3 choice 1 when the corrected work was checked.
  - BKT recorded the first attempt as independent and the second as assisted.
- **New moves:** one request each for "Finish the step" and "Explain your step", using the real Marker mistake. Both followed their instructions, and neither revealed the answer.
- **Usage:** 7 requests in total, $0.0028. Inputs were about 1,000–1,600 tokens; outputs 36–392 tokens (the Marker also used 94–198 reasoning tokens). The other 3 approved requests were not used.
- **To watch:** in this single sample, the formula reminder applied the rule to the student's own numbers, which its instruction forbids. If that happens often, the two level-2 approaches would not give equal help. Check it again with more real replies before trusting level-2 results.

### Decisions made while building Step 3 (agreed 6 Dec 2026)

- **Partial progress: the bandit chooses.** The partial result already gives the previous approach 0.5. A forced switch would be a choice with no real alternative, which can't be used in the fair comparison. With the bandit off, Phase 1's switch rule returns.
- **Check work first: the Marker scores.** If the student presses Check work before their next chat attempt, the open decision is scored by the Marker. All of that mistake's lost marks won back scores 1, some 0.5, none 0, and full marks scores 1. Step 2 showed students fixing their work and resubmitting, and the Marker is the more trustworthy judge.
- **Hint or Show step before trying scores 0**, like asking for the answer. The Explain button waits, like a question.
- **The Listener couldn't classify an attempt:** the decision is closed without a score, never guessed.
- **A Hint press at level 1 keeps the guiding question.** "Explain how you did that step" is not a hint.
- **Test traffic:** turns with the fake AI and team accounts listed in a server-only setting are stored as `test` and never counted on the scoreboard.
- **"Finish the step" keeps the answer-leak check**, unlike the worked step. It sees the lost marking points, but must leave the last part to the student.
- **How the chance is worked out:** the exact chance that Thompson sampling would pick the alternative is calculated (not sampled), limited to 20–80%, then used for one random draw. The stored chance is exactly the one used, and can be recomputed from the scoreboard.

---

## 5. Phase 3: AI warm start (fills the empty scoreboard)

### Why

With no data, the bandit starts at 50/50. AI-played students can give it a **first guess** about which approach works better.

### How

1. An AI **plays a student** on real questions from our question bank. Each simulated student gets a **fixed mistake**, taken from the mistake types and descriptions our Marker actually records, not invented ones. It is told to keep that mistake unless the tutor's message really addresses it.
2. The normal tutor loop runs, with the bandit choosing the approach. The simulated student replies, the Listener labels the reply, and the result is scored like a real one.
3. Every result is stored with source `simulated`.

### The limit (this is what makes it defendable)

Research on AI-played students (2025–2026) found they **don't behave like real learners**:
- They often **drop their mistake as soon as they're corrected**, which makes every approach look like it works.
- Their errors look like real ones on the surface, but they don't come from a real gap in understanding.

So AI data is only a **weak starting guess**:
- **Capped weight:** however many simulations run, the AI data for an approach counts as **at most 10 real tries**. For example, if simulations show 70% success, the bandit starts with 7 wins and 3 losses. After about 30 real tries, real data dominates.
- **Overrule check:** once each approach has 30 real tries, compare the winners. If the real data's winner differs from the AI's, **drop the AI data** for that level. This is a simple form of the safe warm-start idea of Zhang et al. (ICML 2019).
- **Kept apart:** AI data is never counted as evidence in the report. All claims come from real students.

### Cost (must be approved before running, per AGENTS.md)

- About **3 AI calls per scored decision**: the tutor reply, the simulated student and the Listener.
- Plain warm start: 8 approaches × 20 simulations = 160 scored decisions ≈ **480 calls**. Run a **10-decision pilot (about 30 calls)** first, to check that it works and how much it really costs.
- Before any run: name the model (`DEEPSEEK_MODEL`), the maximum number of calls, the token limits and the estimated cost from verified pricing, and get the owner's approval. No automatic retries.
- Warm starts per type of student would multiply the cost by the number of groups, so Phase 5 uses real data only.

---

## 6. Phase 4: real students, and MathMate improves over time

- With every real decision and score, the scoreboard updates. The more MathMate is used, the better its choices become.
- **Approach changes:** if we change how an approach is written (a new reply-writer prompt version), old results describe something different. Halve the old counts so the new version is learned quickly.
- **Monitoring:** a simple read-only report for each level: tries, success rate and current chance of each approach, real and simulated shown separately.

## 7. Phase 5: personalise (contextual bandit)

Split each scoreboard by **type of student**. Add one split at a time, and only when the plain scoreboard has enough real data:

1. **Skill category from BKT:** too early to tell / weak / developing / strong.
2. **Mistake group:** concept or method vs calculation, notation or reading.

Tries needed **per approach, per group** to tell two approaches apart:

| Real difference between the approaches | Tries needed for each approach |
|---|---|
| 80% vs 40% (huge) | about 20 |
| 70% vs 50% | about 90 |
| 70% vs 60% (small) | about 350 |

Level 2 is the most common, so it learns fastest. Level 4 is rare and may stay close to 50/50 for a long time. That is not riskier than today, where the choice is an untested guess.

## 8. How we decide to keep a change, and what we can claim

Compare against the previous version, **using real students only**:

| Measure | Better means |
|---|---|
| Steps fixed after help (the score) | Higher |
| Average help level needed per fixed step | Lower |
| How often the full solution is shown | Lower |
| Requests for the answer and abandoned chats | Not higher |
| Later independent mark on the same skill (BKT check, in the style of Beck et al., "Does help help?") | Higher or equal |

Because the chance of every choice is stored, the approaches can be compared fairly even though the bandit did not split 50/50. Each result is weighted by its chance of being chosen (inverse-probability weighting). Rafferty et al. show bandit experiments need more students for firm conclusions, so the report should give ranges, not overclaim.

**What we can defend:**
1. Every rule has a stated reason: research, a logic fix, or a labelled hypothesis.
2. The bandit can only choose between equal-help approaches. The rules keep every safety promise.
3. AI data is only a capped starting guess. Real students decide, and every result is separated by source.
4. Every decision is logged with its inputs, its chance and its version, so it can be reproduced and checked.

## 9. Order of work

| Step | Work | Status |
|---|---|---|
| 1 | Policy v4 (F1–F5), tests, scripted students, update the backend guide. Also: the reply writer now sees the next mistake when the tutor moves on. | **Done** (6 Dec 2026) |
| 2 | Check the Listener's correct / partial / incorrect labels against Marker results on existing data. The score depends on them. | **Done** (6 Dec 2026): too little data to judge, see below |
| 3 | New level 1 and level 4 approaches, the decision log migration, the bandit, tests with a planted answer | **Done** (6 Dec 2026): migration applied; connected to the tutor behind `MATH_MATE_BANDIT` (off by default); tested with mocks and rollback-only database tests, 0 live AI requests |
| 4 | AI warm start: approved pilot (about 30 calls), then the approved full batch (about 480 calls). Optional: with no data the bandit starts at 50/50, which is safe because both approaches give equal help. | **Next** (needs budget approval) |
| 5 | Real students on. Monitoring report. | To do |
| 6 | Personalise (Phase 5) when there is enough data | To do |
| 7 | Evaluation (planned for March–April 2027) | To do |

### Step 2 result (6 Dec 2026, read-only queries, 0 AI calls)

Each Listener attempt label was paired with the next Marker result on the same question part. "Agrees" means the Marker later gave back the marks that the judged mistake had lost (or gave full marks).

- The database holds only **5 labelled attempts** (2 correct, 1 partial, 2 incorrect), all from **one account**.
- **2 of 2 checkable labels agreed.** In both cases the Listener said "correct", the student resubmitted straight away, and the Marker gave full marks.
- **Partial and incorrect could not be checked.** One "incorrect" was never followed by a resubmission. In the other chat the labels went incorrect → partial → correct before the student resubmitted, so only the last label described the work the Marker saw. That sequence is what we would expect.
- **Conclusion:** no sign of a problem, but far too little data to trust the labels yet (2 of 2 is compatible with anything from about 16% to 100% agreement). The check must run again on real use, so Step 3 stores which Marker result and which mistake each bandit decision is about. Step 5's monitoring report then shows this agreement rate directly.

### Notes for whoever builds Step 3

- The bandit chooses **only** between the two approaches at the level the policy already picked. It sits where the policy currently makes its fixed level 2 and level 3 choice. It never changes the level, the full solution, the 15-turn cap or what a help button promises.
- Partial progress currently switches to the other approach at the same level. Decide whether the bandit or this rule wins at that moment, and write the choice down.
- The new level 1 and level 4 moves each need a reply-writer instruction, a fallback text, a matching help amount (assistance) in the policy and the frontend copy of that table, and answer-leak tests.
- The decision log is a new SQL migration. Update `docs/schema.md`, apply it with `python -m backend.scripts.migrate --apply`, and add a new policy version label.
- Follow the paid-AI budget rules in `AGENTS.md`. The bandit itself must make no AI calls, and all tests use the fake AI.
- Update the backend guide diagram and its "What changed" list in the same piece of work.

## 10. Open questions

1. How many students do we expect before the evaluation? This decides how far Phases 4–5 get.
2. Is it acceptable to use the Marker's recorded mistake descriptions (no names, no images) in the simulated-student prompts?
3. Budget for Phase 3: confirm the pilot first, then the full batch.

## References

- Wood, Bruner & Ross (1976) on scaffolding, and Wood & Middleton (1975) on contingent tutoring (adjust help to the learner).
- Baker et al., gaming the system and learning. https://learninganalytics.upenn.edu/ryanbaker/PSCS-gaming-v6.pdf
- Help abuse (LearnLab). https://learnlab.org/research/wiki/index.php/Help_abuse
- Shih, Koedinger & Scheines (2008), bottom-out hints as worked examples. https://www.cmu.edu/dietrich/philosophy/docs/scheines/Shih_Koedinger_Scheines_2008_EDM.pdf
- D'Mello et al., confusion can be beneficial for learning. https://home.cs.colorado.edu/~mozer/Teaching/syllabi/TopicsInCognitiveScience/DMelloConfusion-Reprint.pdf
- Kalyuga (2007), Expertise Reversal Effect and Its Implications. https://link.springer.com/article/10.1007%2Fs10648-007-9054-3
- Renkl, Atkinson and colleagues, fading worked examples. https://faculty.engineering.asu.edu/mre/wp-content/uploads/sites/31/2020/02/Exp_Rev_LI06.pdf
- Nye, Graesser & Hu (2014), AutoTutor review (pump, hint, prompt, assertion). https://www.doi.org/10.1007/S40593-014-0029-5
- Zhang, Agarwal, Daumé III, Langford & Negahban (2019), Warm-starting Contextual Bandits. https://proceedings.mlr.press/v97/zhang19b.html
- Simulated Students in Tutoring Dialogues: Substance or Illusion? (2026 preprint). https://arxiv.org/abs/2601.04025v1
- Simulating Students or Sycophantic Problem Solving? (2026 preprint). https://arxiv.org/pdf/2605.12748
- Towards Valid Student Simulation with Large Language Models (2026 preprint). https://arxiv.org/html/2601.05473v1
- Clément et al. (2015), Multi-Armed Bandits for Intelligent Tutoring Systems. https://arxiv.org/abs/1310.3174
- Rafferty, Ying & Williams (2019), Statistical Consequences of using Multi-armed Bandits in Educational Experiments. https://jedm.educationaldatamining.org/index.php/JEDM/article/view/357
- Doroudi, Aleven & Brunskill (2019), Where's the Reward? https://dx.doi.org/10.1007/s40593-019-00187-x
- Beck, Chang, Mostow & Corbett (2008), Does Help Help? https://www.ri.cmu.edu/?p=10023
