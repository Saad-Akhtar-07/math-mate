import { lazy, Suspense } from 'react'
import { matchPath, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { useAuth } from './auth/AuthContext.jsx'
import AppNav from './components/AppNav.jsx'
import { useAvailableTopics } from './hooks/useQuestionContent.js'
import { AuthCallbackPage, ForgotPasswordPage, ResetPasswordPage, SignInPage, SignUpPage } from './pages/auth/AuthPages.jsx'

const HomePage = lazy(() => import('./pages/HomePage.jsx'))
const LearnPage = lazy(() => import('./pages/LearnPage.jsx'))
const PracticePage = lazy(() => import('./pages/PracticePage.jsx'))
const ProgressPage = lazy(() => import('./pages/ProgressPage.jsx'))
const SavedQuestionsPage = lazy(() => import('./pages/SavedQuestionsPage.jsx'))
const MistakeNotebookPage = lazy(() => import('./pages/MistakeNotebookPage.jsx'))
const FormulaLibraryPage = lazy(() => import('./pages/FormulaLibraryPage.jsx'))
const MockExamsPage = lazy(() => import('./pages/MockExamsPage.jsx'))
const SubtopicPage = lazy(() => import('./pages/SubtopicPage.jsx'))
const QuestionPracticePage = lazy(() => import('./pages/QuestionPracticePage.jsx'))
const NotFound = lazy(() => import('./pages/NotFound.jsx'))

function RouteLoadingState() {
  return (
    <main className="route-loading" id="main-content" tabIndex="-1">
      <div role="status">
        <span className="route-mark" aria-hidden="true">m²</span>
        <p>Loading page…</p>
      </div>
    </main>
  )
}

// /practice opens the first topic that has questions.
function PracticeRedirect() {
  const { firstTopic, loading } = useAvailableTopics()
  if (loading) return <RouteLoadingState />
  return <Navigate to={`/topic/${firstTopic?.number || '1'}`} replace />
}

function AuthenticatedApp() {
  // The practice workspace has its own slim header so the question and tutor get the full height.
  const inWorkspace = Boolean(matchPath('/topic/:topicNumber/practice', useLocation().pathname))
  return (
    <div className={`app-shell${inWorkspace ? '' : ' has-nav'}`}>
      <a className="skip-link" href="#main-content">Skip to main content</a>
      {!inWorkspace && <AppNav />}
      <Suspense fallback={<RouteLoadingState />}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/learn/:topicNumber?/:subtopicCode?" element={<LearnPage />} />
          <Route path="/practice" element={<PracticeRedirect />} />
          <Route path="/progress" element={<ProgressPage />} />
          <Route path="/saved-questions" element={<SavedQuestionsPage />} />
          <Route path="/mistake-notebook" element={<MistakeNotebookPage />} />
          <Route path="/formula-library" element={<FormulaLibraryPage />} />
          <Route path="/mock-exams" element={<MockExamsPage />} />
          <Route path="/topic/:topicNumber" element={<PracticePage />} />
          <Route path="/topic/:topicNumber/questions" element={<SubtopicPage />} />
          <Route path="/topic/:topicNumber/practice" element={<QuestionPracticePage />} />
          <Route path="/topic/:topicNumber/:subtopicNumber" element={<SubtopicPage />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
    </div>
  )
}

function RequireAuth({ children }) {
  const auth = useAuth()
  const location = useLocation()
  if (auth.loading) return <RouteLoadingState />
  if (!auth.configured) return <Navigate to="/sign-in" replace />
  if (!auth.session) return <Navigate to="/sign-in" state={{ from: location }} replace />
  return children
}

export default function App() {
  return <Suspense fallback={<RouteLoadingState />}>
    <Routes>
      <Route path="/sign-in" element={<SignInPage />} />
      <Route path="/sign-up" element={<SignUpPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/auth/callback" element={<AuthCallbackPage />} />
      <Route path="*" element={<RequireAuth><AuthenticatedApp /></RequireAuth>} />
    </Routes>
  </Suspense>
}
