import { defineConfig } from 'vite';

// ==============================================================================
// [CODE CŨ - OLD CODE] (Giữ lại nguyên bản để đối chiếu)
// ==============================================================================
// export default defineConfig({
//   server: {
//     host: '0.0.0.0',
//     proxy: {
//       '/ws': { target: 'http://127.0.0.1:8000', ws: true },
//       '/health': 'http://127.0.0.1:8000'
//     }
//   }
// });

// ==============================================================================
// [CODE MỚI - TRỎ PROXY VỀ CỔNG 9000 KHỚP VỚI `server/app/main.py`]
// ==============================================================================
const backendTarget = process.env.VITE_BACKEND_URL || 'http://127.0.0.1:9000';

export default defineConfig({
  server: {
    host: '0.0.0.0',
    proxy: {
      '/ws': { target: backendTarget, ws: true },
      '/sim/ws': { target: backendTarget, ws: true },
      '/health': backendTarget
    }
  }
});
