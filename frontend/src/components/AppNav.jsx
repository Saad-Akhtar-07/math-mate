import { BarChart3, BookOpen, ChevronsUpDown, Flame, Home, LogOut, Moon, Sun } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext.jsx'
import useOverview from '../hooks/useOverview.js'
import { streakFrom, streakMessage } from '../utils/streak.js'
import { useTheme } from './ThemeToggle.jsx'
import './AppNav.css'

// The streak is shown only when the all-topics summary loaded: a streak guessed
// from one topic would be wrong.
function StreakBadge() {
  const { overview } = useOverview()
  if (!overview) return null
  const streak = streakFrom(overview.activity.map((item) => item.day))
  const state = !streak.current ? '' : streak.practisedToday ? ' is-on is-done' : ' is-on'
  return <Link className={`nv-streak${state}`} to="/progress" aria-label={`${streak.current}-day streak. ${streakMessage(streak)}.`}>
    <span className="nv-streak-icon" aria-hidden="true"><Flame size={20} /></span>
    <span className="nv-streak-text">
      <strong>{streak.current}<span className="nv-wide">-day streak</span></strong>
      <span className="nv-wide nv-streak-note">{!streak.current ? 'Practise today to start' : streak.practisedToday ? 'Done for today' : 'Practise today to keep it'}</span>
    </span>
  </Link>
}

// Account button with a small menu: the theme switch and sign out live here so the
// navigation itself only holds places to go.
function AccountMenu() {
  const { user, signOut } = useAuth()
  const navigate = useNavigate()
  const { theme, toggleTheme } = useTheme()
  const [open, setOpen] = useState(false)
  const wrapRef = useRef(null)
  const buttonRef = useRef(null)
  const menuRef = useRef(null)
  const menuId = useId()
  const email = user?.email || ''

  useEffect(() => {
    if (!open) return undefined
    const onPointer = (event) => { if (!wrapRef.current?.contains(event.target)) setOpen(false) }
    const onKey = (event) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      buttonRef.current?.focus()
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    menuRef.current?.querySelector('[role="menuitem"]')?.focus()
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const moveFocus = (event) => {
    const items = [...menuRef.current.querySelectorAll('[role="menuitem"]')]
    const index = items.indexOf(document.activeElement)
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: items.length - 1 }[event.key]
    if (next === undefined) return
    event.preventDefault()
    items[(next + items.length) % items.length]?.focus()
  }

  const leave = async () => {
    setOpen(false)
    await signOut()
    navigate('/sign-in', { replace: true })
  }

  return <div className="nv-account" ref={wrapRef}>
    <button ref={buttonRef} type="button" className="nv-account-button" aria-label="Account" title={email}
      aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={() => setOpen(!open)}>
      <span className="nv-avatar" aria-hidden="true">{(email.trim()[0] || '?').toUpperCase()}</span>
      <span className="nv-wide nv-account-email">{email}</span>
      <ChevronsUpDown className="nv-wide nv-account-chevron" size={16} aria-hidden="true" />
    </button>
    {open && <div className="nv-menu" id={menuId} role="menu" aria-label="Account" ref={menuRef} onKeyDown={moveFocus}>
      <p className="nv-menu-who">Signed in as<strong>{email}</strong></p>
      <button type="button" role="menuitem" onClick={toggleTheme}>
        {theme === 'light' ? <Moon size={18} aria-hidden="true" /> : <Sun size={18} aria-hidden="true" />}
        {theme === 'light' ? 'Dark mode' : 'Light mode'}
      </button>
      <button type="button" role="menuitem" onClick={leave}><LogOut size={18} aria-hidden="true" />Sign out</button>
    </div>}
  </div>
}

// Navigation for every screen except the practice workspace: a sidebar on wide screens,
// a narrow rail on tablets, and a top bar with bottom tabs on phones (see AppNav.css).
export default function AppNav() {
  const { pathname } = useLocation()
  const inPractice = pathname === '/practice' || pathname.startsWith('/topic/')
  const linkClass = ({ isActive }) => `nv-link${isActive ? ' is-active' : ''}`
  return (
    <header className="nv">
      <Link className="nv-brand" to="/" aria-label="Math Mate home">
        <span className="nv-mark" aria-hidden="true">m²</span>
        <span className="nv-name">Math Mate</span>
      </Link>
      <nav className="nv-links" aria-label="Main">
        <NavLink to="/" end className={linkClass}><Home size={20} aria-hidden="true" /><span>Home</span></NavLink>
        {/* Practice covers /practice and every topic and subtopic page, so its state is set here. */}
        <Link to="/practice" className={linkClass({ isActive: inPractice })} aria-current={inPractice ? 'page' : undefined}>
          <BookOpen size={20} aria-hidden="true" /><span>Practice</span>
        </Link>
        <NavLink to="/progress" className={linkClass}><BarChart3 size={20} aria-hidden="true" /><span>Progress</span></NavLink>
      </nav>
      <div className="nv-foot">
        <StreakBadge />
        <AccountMenu />
      </div>
    </header>
  )
}
