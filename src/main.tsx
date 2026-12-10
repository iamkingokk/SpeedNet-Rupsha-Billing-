import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import {installClientSecurityGuard} from './utils/securityGuard';

installClientSecurityGuard();
registerSW({immediate: true});

createRoot(document.getElementById('root')!).render(<App />);
