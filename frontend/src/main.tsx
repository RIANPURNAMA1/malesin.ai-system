import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'react-hot-toast';
import App from './App';
import { registerServiceWorker } from './pwa';
import { useAuthStore } from './store/auth.store';
import './index.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 1000 * 30, retry: 1, refetchOnWindowFocus: false },
    mutations: { retry: 0 },
  },
});

// Ganti akun / logout: buang cache supaya data akun sebelumnya (mis. kanal milik admin)
// tidak tampil di akun berikutnya (mis. agent).
useAuthStore.subscribe((state, prev) => {
  if (prev.user && state.user?.id !== prev.user.id) queryClient.clear();
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <QueryClientProvider client={queryClient}>
        <App />
        <Toaster
          position="top-right"
          toastOptions={{
            duration: 3000,
            style: { fontSize: '14px', borderRadius: '10px' },
          }}
        />
      </QueryClientProvider>
    </BrowserRouter>
  </React.StrictMode>
);

registerServiceWorker();
