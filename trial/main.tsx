import { configureTrial } from './settings';
import { createRoot } from 'react-dom/client';
import { TrialApp } from './TrialApp';
const key=location.hash.slice(1);
if (/^[a-zA-Z0-9_-]{20,60}$/.test(key)) {
  sessionStorage.setItem('trial.key',key);
  history.replaceState(null,'',location.pathname);
}
configureTrial();
createRoot(document.getElementById('root')!).render(<TrialApp token={sessionStorage.getItem('trial.key')??''}/>);
