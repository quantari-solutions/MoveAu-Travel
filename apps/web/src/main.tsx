import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { shareIdFromHash } from './liveShare';
import { SharedLocation } from './views/SharedLocation';
import './styles.css';

/** A shared live location link (#share/<id>) opens the map of that person; everything else is the app. */
function Root() {
  const [shareId, setShareId] = useState(() => shareIdFromHash(location.hash));
  useEffect(() => {
    const onHash = () => setShareId(shareIdFromHash(location.hash));
    addEventListener('hashchange', onHash);
    return () => removeEventListener('hashchange', onHash);
  }, []);
  return shareId ? <SharedLocation id={shareId} /> : <App />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
