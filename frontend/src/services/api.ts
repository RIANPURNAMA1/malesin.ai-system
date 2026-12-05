import axios from 'axios';

const BASE_URL = import.meta.env.VITE_API_URL || '/api';

const api = axios.create({
  baseURL: BASE_URL,
});

// Endpoint auth tidak boleh memicu refresh-token / redirect otomatis.
// Contoh: login dengan password salah mengembalikan 401, itu bukan berarti
// sesi lama harus di-refresh.
const AUTH_PATHS = ['/auth/login', '/auth/register', '/auth/refresh'];

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('accessToken');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

/**
 * Satu proses refresh untuk semua request yang gagal bersamaan. Tanpa ini,
 * setelah lama idle beberapa request 401 sekaligus memanggil /auth/refresh
 * paralel dan salah satunya bisa gagal lalu memaksa logout.
 */
let refreshing: Promise<string> | null = null;

/** Error dari refresh yang memang berarti sesi tidak berlaku lagi (bukan gangguan jaringan / server). */
class SessionExpiredError extends Error {}

function refreshAccessToken(): Promise<string> {
  if (!refreshing) {
    refreshing = (async () => {
      // Ambil dari localStorage: tab lain mungkin sudah memperbarui token.
      const refreshToken = localStorage.getItem('refreshToken');
      if (!refreshToken) throw new SessionExpiredError('No refresh token available');
      try {
        const { data } = await axios.post(`${BASE_URL}/auth/refresh`, { refreshToken });
        const accessToken = data.data.accessToken as string;
        const newRefreshToken = data.data.refreshToken as string;

        // Sinkronkan ke store, kalau tidak socket.io tetap memakai token lama
        // yang sudah expired sehingga event realtime tidak pernah diterima.
        const { useAuthStore } = await import('../store/auth.store');
        useAuthStore.getState().setTokens(accessToken, newRefreshToken);
        return accessToken;
      } catch (err: any) {
        const status = err?.response?.status;
        if (status === 401 || status === 403) throw new SessionExpiredError('Session expired');
        throw err; // backend mati / restart / jaringan putus: sesi tetap disimpan
      }
    })().finally(() => { refreshing = null; });
  }
  return refreshing;
}

api.interceptors.response.use(
  (res) => res,
  async (error) => {
    const original = error.config;
    const status = error.response?.status;
    const url: string = original?.url || '';
    const isAuthRequest = AUTH_PATHS.some((path) => url.includes(path));

    if (status === 401 && original && !original._retry && !isAuthRequest) {
      original._retry = true;
      try {
        const accessToken = await refreshAccessToken();
        original.headers = original.headers || {};
        original.headers.Authorization = `Bearer ${accessToken}`;
        return api(original);
      } catch (err) {
        // Logout paksa HANYA kalau server menolak sesi (logout di tempat lain,
        // ganti password, akun nonaktif). Gangguan jaringan tidak me-logout.
        if (err instanceof SessionExpiredError) {
          const { useAuthStore } = await import('../store/auth.store');
          useAuthStore.getState().clearSession();
          if (window.location.pathname !== '/login') {
            window.location.href = '/login';
          }
        }
      }
    }

    return Promise.reject(error);
  }
);

export default api;
