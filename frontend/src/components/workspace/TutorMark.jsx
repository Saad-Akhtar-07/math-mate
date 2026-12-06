// The tutor's own mark: a speech bubble with a friendly face and a small antenna,
// so it reads as "a helper you talk to" and is clearly not the app's m² logo.
// Drawn on a 24-unit grid with the same stroke as the other icons. While `busy`,
// the eyes move from side to side as if reading (see .tutor-mark in Workspace.css).
export default function TutorMark({ size = 20, busy = false }) {
  return <svg className={`tutor-mark${busy ? ' is-busy' : ''}`} width={size} height={size} viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d="M6 6h12a3 3 0 0 1 3 3v6.5a3 3 0 0 1-3 3h-7.2L6 22v-3.5a3 3 0 0 1-3-3V9a3 3 0 0 1 3-3z" />
    <path d="M12 6V3.6" />
    <circle cx="12" cy="2.5" r="1.3" fill="currentColor" stroke="none" />
    <g className="tutor-mark-eyes" fill="currentColor" stroke="none">
      <circle cx="9" cy="11.5" r="1.2" />
      <circle cx="15" cy="11.5" r="1.2" />
    </g>
    <path d="M9.5 14.7c.72.62 1.55.95 2.5.95s1.78-.33 2.5-.95" />
  </svg>
}
