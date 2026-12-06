# Student frontend guide

The frontend is a Vite + React application. It authenticates students with Supabase Auth and calls FastAPI for question content, saved work, uploads, marking and tutoring. It never connects directly to PostgreSQL and never receives backend secrets.

## Runtime flow

1. `main.jsx` creates the React app, installs the auth provider and starts background question preloading.
2. `App.jsx` owns route protection and lazy-loads student pages.
3. Modules in `src/api/` make HTTP requests. Authenticated requests use the current Supabase access token.
4. Hooks in `src/hooks/` turn API data and browser capabilities into state used by pages.
5. Pages compose reusable components; they do not query Supabase PostgreSQL directly.

## Tutor voice

Tutor voice is a progressive browser feature and does not use a MathMate backend endpoint. In current Chrome, the microphone hook prefers an installed on-device English recognition pack and offers a separate one-time offline setup instead of delaying the student's first recording with a download. If local recognition is unavailable, Chrome may use its own speech service; the voice settings identify the active mode. Recognition runs in continuous mode for up to 60 seconds, so a pause to think does not end it. Recognised words, including Chrome's in-progress guess, are written straight into the tutor message box after anything already typed. The box is read-only while listening; Stop hands it back for editing, Discard or Escape restores the text from before dictation, and Enter sends exactly what is shown. Nothing is sent until the student sends the message.

Read-aloud uses the device's installed English voices. Plain replies are prepared immediately. For replies containing `$...$` LaTeX, KaTeX first produces MathML and the Apache-2.0 Speech Rule Engine converts that structure to ClearSpeak or MathSpeak. The engine and packaged English rules are dynamically loaded only when mathematical speech is requested, conversions are cached for the browser session, and no CDN or paid provider is contacted. Each line of the reply ends with a spoken pause, so separate lines of working are not run together, and sentences are only split where whitespace follows a full stop, so decimals stay whole. KaTeX runs with the same tolerance as the on-screen renderer; notation it cannot parse is read approximately ("1 over 2") without reading markup aloud, and the student is told to check the reply on screen.

Playback works around Chrome's speech bugs: segments are at most 160 characters, online voices get a pause-and-resume keep-alive against Chrome's roughly 15-second cut-off, a watchdog moves on if Chrome never reports the end of a segment, and an utterance Chrome drops right after `cancel()` is retried once. The default voice prefers an English voice installed on the device.

Voice tests mock Chrome recognition and device speech. A small local semantic test runs the packaged speech rules against nested synthetic LaTeX; it makes no network or paid-AI request.

## Layout and navigation

`components/AppNav.jsx` is the navigation for every screen except the practice workspace, which keeps its own slim header. It is a sidebar from 1100px, a narrow rail of icons with labels from 721px to 1099px, and a top bar with three bottom tabs on phones. It holds the three destinations, the practice streak and an account menu with the theme switch and sign out.

Colours, strand colours for topics, the streak colour and the filled "next thing to do" panel are tokens in `theme.css`. `ui.css` holds the shared loading and motion pieces: the skeleton (`.sk`), the content entrance (`.rise`), the page loader, typing dots and the indeterminate progress line. A loading placeholder mirrors the layout it stands for, and all movement stops under `prefers-reduced-motion`.

## All-topics summary, streak and cached progress

`hooks/useOverview.js` loads `GET /me/overview`: progress for every topic, the days practised and repeated mistakes. Home opens the topic practised most recently and shows the syllabus map and a mistake to watch; the navigation shows the streak; Progress shows the streak calendar, totals across topics and the mistakes. `utils/streak.js` works the streak out from the practised days, and `utils/topics.js` holds the topic helpers. When the summary cannot be loaded the hook returns `null` and each screen falls back to what one topic can tell it: Home opens the first topic with questions, and the streak and totals are left out rather than guessed.

`api/progressCache.js` keeps the last progress responses in memory for the tab. A screen shows the saved copy at once and refreshes it in the background, so moving between Home, Practice and Progress does not show placeholders each time. The copy is dropped when the signed-in account changes and is never written to disk.

## Skill levels and suggestions

The dashboard response includes the backend learner model's skill estimates for the topic: one per syllabus outcome and one per subtopic. The browser never computes mastery itself. `utils/progress.js` uses the estimates to choose the focus area (the weakest trusted skill, otherwise the lowest average mark) and a suggested question whose parts' `outcomeCodes` include that skill. A level is shown only once the backend sends one; before that the page says "Too early to tell".

`localStorage` is only a recovery copy for unsaved answer text and small UI preferences. Confirmed answers, submissions, images, tutor turns and progress live in Supabase through the backend.

## Source layout

```text
frontend/src/
  api/                    Backend clients and transport helpers
  auth/                   Supabase browser client and session context
  components/
    question-renderer/    Structured maths, graph and diagram rendering
    workspace/            Practice workspace building blocks
    notes/                Shared tutor rich-text and maths rendering
  data/                   Syllabus metadata and local draft recovery
  hooks/                  Reusable state and browser behavior
  pages/                  Route-level screens and their page styles
    auth/                 Sign-in, sign-up and account recovery screens
  utils/                  Pure formatting, progress and workspace rules
```

`src/data/questionBanks.js` is a test-only adapter over curated JSON in the root `data/` directory. The running app gets questions from FastAPI; this adapter exists so rendering and question-import assumptions can be checked without a database.

## Routes

| Route | Page | Purpose |
| --- | --- | --- |
| `/sign-in`, `/sign-up` | Auth pages | Account access and email verification |
| `/forgot-password`, `/reset-password` | Auth pages | Password recovery |
| `/` | Home | Continue work, suggestions, the week and the syllabus map |
| `/practice` | Redirect | Opens the first topic containing questions |
| `/topic/:topicNumber` | Practice | Topic overview and subtopic progress |
| `/topic/:topicNumber/:subtopicNumber` | Subtopic | Filtered question list |
| `/topic/:topicNumber/practice` | Question practice | Answers, uploads, marking and tutor workspace |
| `/progress` | Progress | Streak, totals, mistakes to watch, then one topic's results, skill levels and recent attempts |

All student routes require a valid Supabase session. Vercel rewrites direct browser requests to `index.html`, and React Router chooses the screen.

## Where changes belong

- Add or change an endpoint call in `src/api/`, then expose reusable state through a hook when more than one screen needs it.
- Keep route pages focused on screen state and composition. Move repeated UI into `components/` and pure calculations into `utils/`.
- Keep structured question visuals in `components/question-renderer/`; there is only one renderer implementation.
- Put global tokens and resets in `theme.css` and `index.css`. Keep screen-specific rules beside the page and workspace-specific rules in the existing workspace styles.
- Never add database passwords, Supabase secret keys or paid-AI keys to `frontend/.env` or any `VITE_` variable.

## Checks

From `frontend/` run:

```powershell
npm test
npm run test:voice
npm run test:questions
npm run build
```

These checks use local data and mocks. They do not call a paid AI provider.
