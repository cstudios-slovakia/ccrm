// MUST stay the first import: it replaces localStorage/sessionStorage with an
// in-memory stand-in when the browser forbids them (iOS Safari with "Block All
// Cookies" throws a SecurityError on access), and module evaluation order is
// what guarantees it runs before anything else touches storage.
import './utils/safeStorage'
// Second: listens for `beforeinstallprompt`, which can fire before React renders.
import './utils/pwaInstall'
// Third: a request of this tab that bumps a record on the server drops the tab's version of it (utils/recordVersionsTap.ts).
import { installRecordVersionTap } from './utils/recordVersionsTap'
installRecordVersionTap()
import { normalizeLaunchUrl } from './utils/launchIntent'
import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/inter/700.css'
import '@fontsource/inter/800.css'
import '@fontsource/newsreader/400-italic.css'
import './index.css'
import App from './App.tsx'
import { ErrorBoundary } from './components/ErrorBoundary.tsx'

// A page opened by the installed app's share target arrives as `/?ccrm_share_*=…`;
// turn it into `#tasks?newTask=…` before the router reads the address.
normalizeLaunchUrl()

// Dev-only gallery of the layout primitives: `/#ui-gallery`. Tree-shaken from production builds.
const UiGallery = import.meta.env.DEV && window.location.hash.startsWith('#ui-gallery')
  ? lazy(() => import('./dev/UiGallery.tsx'))
  : null

const DevAgentation = import.meta.env.DEV && !(typeof navigator !== 'undefined' && navigator.webdriver)
  ? lazy(() => import('agentation').then((m) => ({ default: m.Agentation })))
  : null

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      {UiGallery ? (
        <Suspense fallback={null}>
          <UiGallery />
        </Suspense>
      ) : (
        <App />
      )}
    </ErrorBoundary>
    {DevAgentation && (
      <Suspense fallback={null}>
        <DevAgentation endpoint="http://localhost:4747" />
      </Suspense>
    )}
  </StrictMode>,
)
