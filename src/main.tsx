import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {VoicePlaybackProvider} from './lib/voicePlayback.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <VoicePlaybackProvider>
    <App />
  </VoicePlaybackProvider>
);
