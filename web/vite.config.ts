import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Khi phát triển: chạy server ở cổng 8080 và `npm run dev:web` (cổng 5173); /api được chuyển tiếp sang server.
// changeOrigin: false để giữ nguyên Host (localhost:5173) cho khớp với Origin của trình duyệt — server chặn
// mọi request thay đổi dữ liệu có Origin khác Host (chống CSRF). Dạng viết tắt chuỗi của Vite tự bật changeOrigin.
const backend = { target: 'http://localhost:8080', changeOrigin: false };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/api': backend,
      '/uploads': backend,
    },
  },
  build: { outDir: 'dist', emptyOutDir: true },
});
