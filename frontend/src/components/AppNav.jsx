import { BarChart3, BookOpen, BookOpenCheck, Bookmark, Calculator, ChevronsUpDown, ClipboardList, Flame, LayoutDashboard, LogOut, Menu, MessageCircle, Moon, NotebookPen, Sun, UserRound, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext.jsx'
import useOverview from '../hooks/useOverview.js'
import useMediaQuery from '../hooks/useMediaQuery.js'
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
  const openAtEnd = useRef(false)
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
    const items = menuRef.current?.querySelectorAll('[role="menuitem"]')
    items?.[openAtEnd.current ? items.length - 1 : 0]?.focus()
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

  return <div className="nv-account" ref={wrapRef} onBlur={(event) => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false)
  }}>
    <button ref={buttonRef} type="button" className="nv-account-button" aria-label="Account" title={email}
      aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined}
      onClick={() => { openAtEnd.current = false; setOpen(!open) }}
      onKeyDown={(event) => {
        if (open || !['ArrowDown', 'ArrowUp'].includes(event.key)) return
        event.preventDefault()
        openAtEnd.current = event.key === 'ArrowUp'
        setOpen(true)
      }}>
      <span className="nv-avatar" aria-hidden="true">{(email.trim()[0] || '?').toUpperCase()}</span>
      <span className="nv-wide nv-account-copy"><strong>Profile &amp; settings</strong><span className="nv-account-email">{email}</span></span>
      <ChevronsUpDown className="nv-wide nv-account-chevron" size={16} aria-hidden="true" />
    </button>
    {open && <div className="nv-menu" id={menuId} role="menu" aria-label="Account" ref={menuRef} onKeyDown={moveFocus}>
      <p className="nv-menu-who"><UserRound size={18} aria-hidden="true" /><span>Signed in as<strong>{email}</strong></span></p>
      <button type="button" role="menuitem" tabIndex="-1" onClick={toggleTheme}>
        {theme === 'light' ? <Moon size={18} aria-hidden="true" /> : <Sun size={18} aria-hidden="true" />}
        {theme === 'light' ? 'Dark mode' : 'Light mode'}
      </button>
      <button type="button" role="menuitem" tabIndex="-1" onClick={leave}><LogOut size={18} aria-hidden="true" />Sign out</button>
    </div>}
  </div>
}

const groups = [
  { label: 'Study', items: [
    { label: 'Dashboard', to: '/', Icon: LayoutDashboard },
    { label: 'Learn', to: '/learn', Icon: BookOpen },
    { label: 'Practice', to: '/practice', Icon: BookOpenCheck },
    { label: 'AI Tutor', Icon: MessageCircle },
    { label: 'Mock Exams', to: '/mock-exams', Icon: ClipboardList },
  ] },
  { label: 'Review', items: [
    { label: 'My Progress', to: '/progress', Icon: BarChart3 },
    { label: 'Saved Questions', to: '/saved-questions', Icon: Bookmark },
    { label: 'Mistake Notebook', to: '/mistake-notebook', Icon: NotebookPen },
    { label: 'Formula Library', to: '/formula-library', Icon: Calculator },
  ] },
]

function NavigationLinks({ onNavigate }) {
  const { pathname } = useLocation()
  const inPractice = pathname === '/practice' || pathname.startsWith('/topic/')
  const linkClass = ({ isActive }) => `nv-link${isActive ? ' is-active' : ''}`

  return <nav className="nv-links" aria-label="Main">
    {groups.map(({ label, items }) => <div className="nv-group" key={label}>
      <p className="nv-group-title">{label}</p>
      <ul>
        {items.map(({ label: name, to, Icon }) => {
          const content = <><Icon size={18} aria-hidden="true" /><span>{name}</span></>
          return <li key={name}>
            {!to ? <span className="nv-link is-planned" aria-disabled="true">{content}<span className="nv-planned-label">Planned</span></span>
              : to === '/practice' ? <Link to={to} className={linkClass({ isActive: inPractice })} aria-current={inPractice ? 'page' : undefined} onClick={onNavigate}>{content}</Link>
                : <NavLink to={to} end={to === '/'} className={linkClass} onClick={onNavigate}>{content}</NavLink>}
          </li>
        })}
      </ul>
    </div>)}
  </nav>
}

export default function AppNav() {
  const desktop = useMediaQuery('(min-width: 1100px)')
  const location = useLocation()
  const dialogRef = useRef(null)
  const triggerRef = useRef(null)
  const closeRef = useRef(null)
  const drawerId = useId()
  const [drawerOpen, setDrawerOpen] = useState(false)

  useEffect(() => {
    if (dialogRef.current?.open) dialogRef.current.close()
  }, [desktop, location])

  useEffect(() => {
    if (drawerOpen && dialogRef.current?.open) closeRef.current?.focus()
  }, [drawerOpen])

  return (
    <header className="nv">
      <button ref={triggerRef} type="button" className="nv-icon-button nv-drawer-trigger" aria-label="Open navigation" aria-haspopup="dialog"
        aria-expanded={drawerOpen} aria-controls={drawerId} onClick={() => {
          dialogRef.current.showModal()
          setDrawerOpen(true)
        }}><Menu size={22} aria-hidden="true" /></button>
      <Link className="nv-brand" to="/" aria-label="Math Mate home">
        <span className="nv-mark" aria-hidden="true">m²</span>
        <span className="nv-brand-copy"><span className="nv-name">Math Mate</span><span className="nv-course">O Level Mathematics</span></span>
      </Link>
      <div className="nv-sidebar"><NavigationLinks /></div>
      <div className="nv-foot">
        <StreakBadge />
        <AccountMenu />
      </div>
      <dialog id={drawerId} className="nv-drawer" aria-label="Math Mate navigation" ref={dialogRef}
        onClose={() => {
          setDrawerOpen(false)
          if (!desktop) triggerRef.current?.focus()
        }} onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close()
        }}>
        {drawerOpen && <div className="nv-drawer-body">
          <div className="nv-drawer-head">
            <span className="nv-name">Math Mate</span>
            <button ref={closeRef} type="button" className="nv-icon-button" aria-label="Close navigation" onClick={() => dialogRef.current.close()}><X size={22} aria-hidden="true" /></button>
          </div>
          <NavigationLinks onNavigate={() => dialogRef.current.close()} />
        </div>}
      </dialog>
    </header>
  )
}
