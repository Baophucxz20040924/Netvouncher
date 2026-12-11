import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router';
import { AdminApp } from './admin/AdminApp.tsx';
import './index.css';
import { PlayerApp } from './player/PlayerApp.tsx';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/admin/*" element={<AdminApp />} />
        <Route path="/*" element={<PlayerApp />} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
