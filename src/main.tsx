import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import UpdateToast from './components/UpdateToast';
import { initPwaUpdates } from './lib/pwaUpdate';
import './index.css';

initPwaUpdates();

// iOS Safari ignores maximum-scale; block its page pinch-zoom so the reader chrome never scales.
// (PDF zoom is handled inside the PDF reader.)
document.addEventListener('gesturestart', (e) => e.preventDefault());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
    <UpdateToast />
  </StrictMode>,
);
