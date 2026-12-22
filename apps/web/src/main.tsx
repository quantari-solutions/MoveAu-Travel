import { lazy, StrictMode, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { shareIdFromHash } from './liveShare';
import './styles.css';

// Only a shared-location link needs this screen and its map: it is fetched then, not at every start.
const SharedLocation = lazy(() => import('./views/SharedLocation').then((module) => ({ default: module.SharedLocation })));

/** A shared live location link (#share/<id>) opens the map of that person; everything else is the app. */
function Root() {
  const [shareId, setShareId] = useState(() => shareIdFromHash(location.hash));
  useEffect(() => {
    const onHash = () => setShareId(shareIdFromHash(location.hash));
    addEventListener('hashchange', onHash);
    return () => removeEventListener('hashchange', onHash);
  }, []);
  return shareId ? (
    <Suspense fallback={null}>
      <SharedLocation id={shareId} />
    </Suspense>
  ) : (
    <App />
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
