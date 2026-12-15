import { ArrowLeft, ArrowRight, Layers, Search, Shuffle } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import MathRenderer from '../components/notes/MathRenderer.jsx'
import { formulas } from '../data/formulas.js'
import { syllabus } from '../data/syllabus.js'
import { learnPath } from '../utils/paths.js'
import './Dashboard.css'
import './FormulaLibrary.css'

const topicOf = (card) => card.subtopic.split('.')[0]

function FormulaAnswer({ card }) {
  return <>
    <div className="fl-equation"><MathRenderer latex={card.latex} display /></div>
    <p>{card.description}</p>
    <dl className="fl-variables">{card.variables.map(([symbol, description]) => <div key={symbol}>
      <dt><MathRenderer latex={symbol} /></dt><dd>{description}</dd>
    </div>)}</dl>
    <div className="fl-application"><strong>Where to use it</strong><p>{card.application}</p></div>
  </>
}

function FormulaCard({ card, topic }) {
  const subtopic = topic.subtopics.find((item) => item.code === card.subtopic)
  return <li className="db-card fl-card">
    <span className="db-chip is-brand">{topic.title}</span>
    <h3>{card.title}</h3>
    <FormulaAnswer card={card} />
    <Link className="db-link fl-source" to={learnPath(topic.number, card.subtopic)}>Syllabus {card.subtopic} · {subtopic.title}<ArrowRight size={15} aria-hidden="true" /></Link>
  </li>
}

function shuffleDeck(deck, currentId) {
  const shuffled = [...deck]
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1))
    const selected = shuffled[swap]
    shuffled[swap] = shuffled[index]
    shuffled[index] = selected
  }
  // Show a different first card whenever the deck has a choice.
  if (shuffled[0].id === currentId) shuffled.push(shuffled.shift())
  return shuffled
}

function FlashcardStudy({ cards, onExit }) {
  const [deck, setDeck] = useState(cards)
  const [index, setIndex] = useState(0)
  const [revealed, setRevealed] = useState(false)
  const [ratings, setRatings] = useState({})
  const promptRef = useRef(null)
  const answerId = useId()
  const card = deck[index]
  const ratingsCount = Object.keys(ratings).length
  const known = Object.values(ratings).filter((rating) => rating === 'known').length

  useEffect(() => { promptRef.current?.focus() }, [card.id])

  function move(next) {
    setIndex(next)
    setRevealed(false)
  }

  function rate(rating) {
    setRatings((current) => ({ ...current, [card.id]: rating }))
    if (index < deck.length - 1) move(index + 1)
  }

  return <section className="fl-study" aria-labelledby="fl-study-heading">
    <div className="db-section-head">
      <div><h2 id="fl-study-heading" className="db-section-title">Flashcard study</h2>
        <p>Ratings are for this study session. They reset when you leave study mode or refresh.</p></div>
      <button type="button" className="db-button is-quiet" onClick={onExit}>Back to library</button>
    </div>
    <div className="db-card fl-flashcard">
      <div className="fl-study-controls">
        <p>Card {index + 1} of {deck.length}</p>
        <button type="button" className="db-button is-quiet" disabled={deck.length < 2} onClick={() => {
          setDeck(shuffleDeck(deck, card.id))
          move(0)
        }}><Shuffle size={17} aria-hidden="true" />Shuffle</button>
      </div>
      <div className="fl-prompt">
        <h3 tabIndex="-1" ref={promptRef}>{card.title}</h3>
        <p>Recall the formula or notation before you reveal it.</p>
      </div>
      <button type="button" className="db-button fl-reveal" aria-expanded={revealed} aria-controls={answerId} onClick={() => setRevealed(!revealed)}>
        {revealed ? 'Hide answer' : 'Reveal answer'}
      </button>
      <div id={answerId} hidden={!revealed} className="fl-study-answer">
        {revealed && <FormulaAnswer card={card} />}
      </div>
      {revealed && <div className="fl-rating">
        <button type="button" className="db-button is-quiet" aria-pressed={ratings[card.id] === 'learning'} onClick={() => rate('learning')}>Still learning</button>
        <button type="button" className="db-button is-quiet" aria-pressed={ratings[card.id] === 'known'} onClick={() => rate('known')}>Know this</button>
      </div>}
      <div className="fl-study-controls fl-pagination">
        <button type="button" className="db-button is-quiet" disabled={index === 0} onClick={() => move(index - 1)}><ArrowLeft size={16} aria-hidden="true" />Previous card</button>
        <button type="button" className="db-button is-quiet" disabled={index === deck.length - 1} onClick={() => move(index + 1)}>Next card<ArrowRight size={16} aria-hidden="true" /></button>
      </div>
    </div>
    <p className="db-muted" role="status">{ratingsCount} of {deck.length} rated this session · {known} know this · {ratingsCount - known} still learning</p>
  </section>
}

export default function FormulaLibraryPage() {
  const [params, setParams] = useSearchParams()
  const search = params.get('q') || ''
  const selectedTopic = syllabus.find((topic) => topic.number === params.get('topic'))
  const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const cards = formulas.filter((card) => {
    if (selectedTopic && selectedTopic.number !== topicOf(card)) return false
    const topic = syllabus.find((item) => item.number === topicOf(card))
    const subtopic = topic.subtopics.find((item) => item.code === card.subtopic)
    const haystack = [card.title, card.subtopic, card.source, card.description, card.application, card.latex,
      topic.title, subtopic.title, ...card.variables.flat()].join(' ').toLowerCase()
    return terms.every((term) => haystack.includes(term))
  })
  const study = params.get('mode') === 'study' && cards.length > 0

  useEffect(() => {
    document.title = 'Formula Library | Math Mate'
    window.scrollTo(0, 0)
  }, [])

  function updateParam(key, value) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
  }

  return <main className="db-page" id="main-content" tabIndex="-1">
    <div className="db-inner fl-inner">
      <header className="db-head">
        <div className="db-head-text">
          <h1>Formula Library</h1>
          <p>Review selected formulas and notation from the Cambridge 4024 syllabus.</p>
        </div>
      </header>
      {study ? <FlashcardStudy key={cards.map((card) => card.id).join(',')} cards={cards} onExit={() => updateParam('mode', '')} /> : <>
        <div className="db-card fl-toolbar">
          <label>Search formulas
            <span className="fl-search"><Search size={18} aria-hidden="true" /><input className="ui-input" type="search" value={search} placeholder="Formula name or topic" onChange={(event) => updateParam('q', event.target.value)} /></span>
          </label>
          <label>Topic
            <select className="ui-input" value={selectedTopic?.number || ''} onChange={(event) => updateParam('topic', event.target.value)}>
              <option value="">All topics</option>
              {syllabus.map((topic) => <option key={topic.number} value={topic.number}>{topic.title}</option>)}
            </select>
          </label>
          <button type="button" className="db-button" disabled={!cards.length} onClick={() => updateParam('mode', 'study')}>
            <Layers size={18} aria-hidden="true" />Study flashcards
          </button>
        </div>
        <p className="db-muted" role="status">{cards.length} {cards.length === 1 ? 'formula' : 'formulas'} found</p>
        {cards.length ? <section className="db-section" aria-labelledby="fl-results">
          <h2 id="fl-results" className="sr-only">Formula cards</h2>
          <ul className="fl-grid">{cards.map((card) => <FormulaCard key={card.id} card={card} topic={syllabus.find((topic) => topic.number === topicOf(card))} />)}</ul>
          <p className="db-muted">This selection uses the formulas explicitly written in the available syllabus content. Worked numerical examples are unavailable here.</p>
        </section> : <div className="db-empty">
          <h2>{selectedTopic && !formulas.some((card) => topicOf(card) === selectedTopic.number) ? 'No formulas available for this topic yet' : 'No formulas match your search'}</h2>
          <button type="button" className="db-button is-quiet" onClick={() => setParams({}, { replace: true })}>Clear filters</button>
        </div>}
      </>}
    </div>
  </main>
}
