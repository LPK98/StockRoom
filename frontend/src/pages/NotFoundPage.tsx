import { Link } from 'react-router-dom'

export function NotFoundPage() {
  return (
    <section>
      <h2>Page not found</h2>
      <p>
        <Link to="/">Back to system status</Link>
      </p>
    </section>
  )
}
