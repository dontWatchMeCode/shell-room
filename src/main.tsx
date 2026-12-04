import { createRoot } from 'react-dom/client';
import App from './App.js';
import './styles.css';
import { initializeTheme } from './theme.js';

initializeTheme();

const rootElement = document.getElementById('root');
if (rootElement === null) {
  throw new Error('Root element is missing');
}

createRoot(rootElement).render(<App />);
