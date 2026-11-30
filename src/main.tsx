import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import UpdatePill from './components/UpdatePill';
import { initPwaUpdates } from './lib/pwaUpdate';
import { devOn, loadDev } from './features/dev/flag';
import './index.css';

initPwaUpdates();

// iOS Safari ignores maximum-scale; block its page pinch-zoom so the reader chrome never scales.
// (PDF zoom is handled inside the PDF reader.)
document.addEventListener('gesturestart', (e) => e.preventDefault());

// 2.1.2: developer mode loads only when it's on (no listeners, no chunk otherwise)
if (devOn()) void loadDev();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
    <UpdatePill />
  </StrictMode>,
);
