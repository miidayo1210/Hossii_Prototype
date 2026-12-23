import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// Separate build. Never bundle VITE_* variables from a checkout's .env files.
export default defineConfig({
  plugins:[react()],envDir:false,envPrefix:'TRIAL_PUBLIC_',
  build:{outDir:'dist-trial',rollupOptions:{input:'trial.html'}},
});
