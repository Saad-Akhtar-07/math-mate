import { useEffect, useState } from 'react'
import { getSolutionImageUrl } from '../api/submissions.js'

// Viewing links last 15 minutes on the server. Reuse one for 10 so reopening a
// question does not ask for a new link and download the same page again.
const LINK_LIFETIME_MS = 10 * 60 * 1000
const links = new Map()

function freshLink(fileId) {
  const cached = links.get(fileId)
  return cached && cached.expires > Date.now() ? cached.url : ''
}

async function loadLink(fileId) {
  const data = await getSolutionImageUrl(fileId)
  links.set(fileId, { url: data.url, expires: Date.now() + LINK_LIFETIME_MS })
  return data.url
}

export default function SolutionImage({ fileId, filename, pageNumber }) {
  const [url, setUrl] = useState(() => freshLink(fileId))
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let cancelled = false
    setError('')
    const cached = freshLink(fileId)
    setUrl(cached)
    if (cached) return undefined
    loadLink(fileId).then((link) => { if (!cancelled) setUrl(link) })
      .catch((failure) => { if (!cancelled) setError(failure.message) })
    return () => { cancelled = true }
  }, [fileId, retry])
  // The page stays visible after its link expires; get a new one before opening it.
  const open = (event) => {
    if (freshLink(fileId)) return
    event.preventDefault()
    const tab = window.open('', '_blank')
    if (tab) tab.opener = null
    loadLink(fileId).then((link) => {
      if (tab) tab.location = link
      setUrl(link)
    }).catch((failure) => {
      tab?.close()
      setError(failure.message)
    })
  }
  const failed = () => {
    links.delete(fileId)
    setError('The image could not be loaded. Please try again.')
  }
  return <div className="solution-page-preview">
    {error ? <p role="alert">{error} <button type="button" onClick={() => setRetry((current) => current + 1)}>Retry image</button></p>
      : url ? <a href={url} target="_blank" rel="noopener noreferrer" aria-label={`Open page ${pageNumber}: ${filename}`} onClick={open}>
        <img src={url} alt={`Page ${pageNumber}: ${filename}`} onError={failed} />
      </a> : <p role="status">Loading page {pageNumber}…</p>}
  </div>
}
