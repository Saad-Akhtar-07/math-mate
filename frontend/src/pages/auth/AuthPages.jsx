import { ArrowRight, Eye, EyeOff } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../auth/AuthContext.jsx'
import { supabase } from '../../auth/supabase.js'
import ThemeToggle from '../../components/ThemeToggle.jsx'
import './AuthPages.css'

function AuthBrand() {
  return <Link className="auth-brand" to="/" aria-label="Math Mate home">
    <span className="auth-brand-mark" aria-hidden="true">m²</span>
    <span>Math Mate</span>
  </Link>
}

function AuthShell({ eyebrow = 'Student account', title, subtitle, children }) {
  return <main className="auth-page" id="main-content" tabIndex="-1">
    <aside className="auth-intro" aria-label="About Math Mate">
      <AuthBrand />
      <div className="auth-intro-copy">
        <p className="auth-intro-kicker">O Level Mathematics practice</p>
        <p className="auth-intro-title">Learn maths one step at a time.</p>
        <p>Work through real exam questions, get feedback on your method, and know what to practise next.</p>
      </div>
      <ol className="auth-steps" aria-label="How Math Mate helps">
        <li><span>01</span><strong>Write your working</strong></li>
        <li><span>02</span><strong>Check each step</strong></li>
        <li><span>03</span><strong>Build your progress</strong></li>
      </ol>
    </aside>
    <section className="auth-main">
      <div className="auth-topbar"><div className="auth-mobile-brand"><AuthBrand /></div><ThemeToggle /></div>
      <div className="auth-card">
        <header className="auth-heading">
          <p className="auth-eyebrow">{eyebrow}</p>
          <h1>{title}</h1>
          {subtitle && <p className="auth-subtitle">{subtitle}</p>}
        </header>
        {children}
      </div>
      <p className="auth-footnote">Your answers, feedback and progress stay together in your account.</p>
    </section>
  </main>
}

function PasswordField({ label, action, ...inputProps }) {
  const generatedId = useId()
  const [visible, setVisible] = useState(false)
  const id = inputProps.id || generatedId
  return <div className="auth-field">
    <span className="auth-label-row"><label htmlFor={id}>{label}</label>{action}</span>
    <span className="auth-password-input">
      <input {...inputProps} id={id} type={visible ? 'text' : 'password'} />
      <button type="button" onClick={() => setVisible(!visible)} aria-label={`${visible ? 'Hide' : 'Show'} ${label.toLowerCase()}`} aria-pressed={visible}>
        {visible ? <EyeOff size={19} aria-hidden="true" /> : <Eye size={19} aria-hidden="true" />}
      </button>
    </span>
  </div>
}

function AuthForm({ mode }) {
  const signUp = mode === 'signup'
  const navigate = useNavigate()
  const location = useLocation()
  const { session, configured } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)

  if (session) return <Navigate to={location.state?.from?.pathname || '/'} replace />
  if (!configured) return <AuthShell eyebrow="Setup required" title="Sign-in is not configured"><p className="auth-error">Add the Supabase URL and publishable key to the frontend environment.</p></AuthShell>

  const submit = async (event) => {
    event.preventDefault()
    setError('')
    if (signUp && password !== confirmPassword) {
      setError('Passwords do not match.')
      return
    }
    setBusy(true)
    try {
      if (signUp) {
        const { data, error: authError } = await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: `${window.location.origin}/auth/callback` },
        })
        if (authError) throw authError
        if (data.session) navigate('/', { replace: true })
        else setSent(true)
      } else {
        const { error: authError } = await supabase.auth.signInWithPassword({ email, password })
        if (authError) throw authError
        navigate(location.state?.from?.pathname || '/', { replace: true })
      }
    } catch (authError) {
      setError(authError.message || 'Authentication failed. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  if (sent) return <AuthShell eyebrow="Almost there" title="Check your email" subtitle={`We sent a verification link to ${email}.`}>
    <p className="auth-note">Open the link to verify your email, then Math Mate will sign you in.</p>
    <Link className="auth-primary" to="/sign-in">Back to sign in<ArrowRight size={18} aria-hidden="true" /></Link>
  </AuthShell>

  return <AuthShell eyebrow={signUp ? 'Start practising' : 'Student account'} title={signUp ? 'Create your account' : 'Welcome back'} subtitle={signUp ? 'Save your answers, feedback and progress as you learn.' : 'Sign in to pick up where you left off.'}>
    <form className="auth-form" onSubmit={submit}>
      <label className="auth-field" htmlFor="auth-email">
        <span className="auth-label-row"><span>Email address</span></span>
        <input id="auth-email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
      </label>
      <PasswordField id="auth-password" label="Password"
        action={!signUp && <Link to="/forgot-password">Forgot password?</Link>}
        autoComplete={signUp ? 'new-password' : 'current-password'} minLength="8" value={password} onChange={(event) => setPassword(event.target.value)} required />
      {signUp && <>
        <PasswordField id="auth-confirm-password" label="Confirm password" autoComplete="new-password" minLength="8" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} required />
        <p className="auth-password-note">Use at least 8 characters.</p>
      </>}
      {error && <p className="auth-error" role="alert">{error}</p>}
      <button className="auth-primary" type="submit" disabled={busy}>
        <span>{busy ? 'Please wait...' : signUp ? 'Create account' : 'Sign in'}</span>
        {!busy && <ArrowRight size={18} aria-hidden="true" />}
      </button>
    </form>
    <p className="auth-switch">{signUp ? 'Already have an account?' : 'New to Math Mate?'} <Link to={signUp ? '/sign-in' : '/sign-up'}>{signUp ? 'Sign in' : 'Create an account'}</Link></p>
  </AuthShell>
}

export function SignInPage() { return <AuthForm mode="signin" /> }
export function SignUpPage() { return <AuthForm mode="signup" /> }

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const submit = async (event) => {
    event.preventDefault()
    setError('')
    const { error: authError } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/reset-password` })
    if (authError) setError(authError.message)
    else setMessage('If that email has an account, a reset link is on its way.')
  }
  return <AuthShell eyebrow="Account recovery" title="Reset your password" subtitle="We will email you a secure reset link.">
    <form className="auth-form" onSubmit={submit}>
      <label className="auth-field" htmlFor="recovery-email"><span className="auth-label-row"><span>Email address</span></span><input id="recovery-email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
      {error && <p className="auth-error" role="alert">{error}</p>}
      {message && <p className="auth-success" role="status">{message}</p>}
      <button className="auth-primary" type="submit"><span>Send reset link</span><ArrowRight size={18} aria-hidden="true" /></button>
    </form>
    <Link className="auth-link" to="/sign-in">Back to sign in</Link>
  </AuthShell>
}

export function ResetPasswordPage() {
  const navigate = useNavigate()
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState('')
  const submit = async (event) => {
    event.preventDefault()
    if (password !== confirmPassword) return setError('Passwords do not match.')
    const { error: authError } = await supabase.auth.updateUser({ password })
    if (authError) setError(authError.message)
    else navigate('/', { replace: true })
  }
  return <AuthShell eyebrow="Account recovery" title="Choose a new password" subtitle="Choose something memorable that you do not use elsewhere.">
    <form className="auth-form" onSubmit={submit}>
      <PasswordField id="new-password" label="New password" autoComplete="new-password" minLength="8" value={password} onChange={(event) => setPassword(event.target.value)} required />
      <PasswordField id="confirm-new-password" label="Confirm password" autoComplete="new-password" minLength="8" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} required />
      {error && <p className="auth-error" role="alert">{error}</p>}
      <button className="auth-primary" type="submit"><span>Save new password</span><ArrowRight size={18} aria-hidden="true" /></button>
    </form>
  </AuthShell>
}

export function AuthCallbackPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    const finish = async () => {
      const code = searchParams.get('code')
      const result = code ? await supabase.auth.exchangeCodeForSession(code) : await supabase.auth.getSession()
      if (!active) return
      if (result.error) setError(result.error.message)
      else if (result.data.session) navigate('/', { replace: true })
      else setError('The verification link is invalid or expired. Please sign in or request another email.')
    }
    finish()
    return () => { active = false }
  }, [navigate, searchParams])
  return <AuthShell eyebrow="Email verification" title="Verifying your email">
    {error ? <><p className="auth-error" role="alert">{error}</p><Link className="auth-primary" to="/sign-in">Go to sign in<ArrowRight size={18} aria-hidden="true" /></Link></> : <p className="auth-note" role="status">Please wait...</p>}
  </AuthShell>
}

