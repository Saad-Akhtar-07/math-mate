import { ArrowRight, Bookmark } from 'lucide-react'
import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import ReviewFilters from '../components/ReviewFilters.jsx'
import './Dashboard.css'
import './Review.css'

export default function SavedQuestionsPage() {
  useEffect(() => {
    document.title = 'Saved Questions | Math Mate'
    window.scrollTo(0, 0)
  }, [])

  return <main className="db-page" id="main-content" tabIndex="-1">
    <div className="db-inner">
      <header className="db-head"><div className="db-head-text">
        <h1>Saved Questions</h1>
        <p>Keep practice questions you want to revisit in one place.</p>
      </div></header>
      <section className="db-section" aria-labelledby="saved-collection">
        <h2 id="saved-collection" className="db-section-title">Your bookmark collection</h2>
        <ReviewFilters disabled />
        <div className="db-empty rv-empty">
          <Bookmark size={25} aria-hidden="true" />
          <h3>Bookmarks are not available yet</h3>
          <p>Saving questions and filtering bookmarks require account storage. Collections and notes are also pending.</p>
          <Link to="/practice" className="db-button">Browse practice<ArrowRight size={17} aria-hidden="true" /></Link>
        </div>
      </section>
    </div>
  </main>
}
