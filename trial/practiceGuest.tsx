import { configureTrial } from './settings';
import { createRoot } from 'react-dom/client';
import { TrialApp } from './TrialApp';
import type { RoomTransport } from './room';

declare global {
  interface Window {
    practiceRequest: RoomTransport;
    practiceImages: Record<string, string>;
  }
}
configureTrial();
createRoot(document.getElementById('root')!).render(
  <TrialApp token="practice" localRoom={window.practiceRequest} />
);
