import { StrictMode, lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './session'
import App from './App.jsx'

// Müşterinin girişsiz takip sayfası; uygulamanın geri kalanı yüklenmeden açılır
const PublicTrackView = lazy(() => import('./components/PublicTrackView'))
const trackToken = window.location.pathname.match(/^\/takip\/([^/]+)\/?$/)?.[1]

createRoot(document.getElementById('root')).render(
  <StrictMode>
    {trackToken ? <Suspense fallback={null}><PublicTrackView token={trackToken} /></Suspense> : <App />}
  </StrictMode>,
)
