export function secondsRemaining(deadline, now) {
  return Math.max(0, Math.ceil((deadline - now) / 1000))
}

export function formatPreviewTime(seconds) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export function previewReducer(session, action) {
  if (action.type === 'start') {
    return {
      deadline: action.now + action.minutes * 60_000,
      now: action.now,
      index: 0,
      answers: {},
      flagged: {},
      ended: null,
    }
  }
  if (action.type === 'reset') return null
  if (!session || session.ended) return session
  if (action.now >= session.deadline) return { ...session, now: session.deadline, ended: 'timeout' }

  switch (action.type) {
    case 'tick':
      return secondsRemaining(session.deadline, session.now) === secondsRemaining(session.deadline, action.now)
        ? session : { ...session, now: action.now }
    case 'navigate':
      return { ...session, index: action.index }
    case 'answer':
      return { ...session, answers: { ...session.answers, [action.id]: action.value } }
    case 'flag':
      return { ...session, flagged: { ...session.flagged, [action.id]: !session.flagged[action.id] } }
    case 'finish':
      return { ...session, now: action.now, ended: 'submitted' }
    default:
      return session
  }
}
