import { createContext, useContext, useEffect, useState, useCallback, useRef } from "react";
import api from "@/lib/api";
import i18n from "@/i18n";
import { cacheClear } from "@/lib/apiCache";
import { trackEvent } from "@/hooks/usePageTracking";

const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  // Paczka 16 A1: every sign-in/out bumps this. A slower session check started earlier
  // (e.g. stale token → /me 401 → refresh) must never overwrite a fresh login.
  const epoch = useRef(0);

  const fetchMe = useCallback(async () => {
    const token = localStorage.getItem("sharago_token");
    if (!token) { setLoading(false); return; }
    const mine = epoch.current;
    try {
      const { data } = await api.get("/auth/me");
      if (epoch.current === mine) setUser(data);
    } catch (e) {
      if (e?.response?.status === 503) { if (epoch.current === mine) setUser(null); return; } // Paczka 26: site off → keep the token
      if (epoch.current === mine && localStorage.getItem("sharago_token") === token) {
        localStorage.removeItem("sharago_token");
        setUser(null);
      }
    } finally {
      if (epoch.current === mine) setLoading(false);
    }
  }, []);

  // One path for every sign-in (e-mail, Google, demo, register, reset): store the token,
  // hydrate the full user from /me, mark the session ready — only then may the caller navigate.
  const establishSession = useCallback(async (token, fallbackUser = null) => {
    epoch.current += 1;
    const mine = epoch.current;
    localStorage.setItem("sharago_token", token);
    cacheClear();
    let me = fallbackUser;
    try { me = (await api.get("/auth/me", { headers: { Authorization: `Bearer ${token}` } })).data; } catch (e) { if (!fallbackUser) throw e; }
    if (epoch.current === mine) { setUser(me); setLoading(false); }
    return me;
  }, []);

  useEffect(() => { fetchMe(); }, [fetchMe]);

  // Iter 40: silent token refresh — checks every hour whether the JWT is
  // approaching expiry (<24h left) and if so, calls POST /api/auth/refresh
  // to rotate it. Users returning to a tab that was open for days won't get
  // randomly logged out mid-action.
  useEffect(() => {
    const CHECK_INTERVAL_MS = 60 * 60 * 1000;    // 1h
    const REFRESH_THRESHOLD_MS = 24 * 60 * 60 * 1000; // <24h left → refresh

    const readExp = () => {
      const token = localStorage.getItem("sharago_token");
      if (!token) return null;
      const parts = token.split(".");
      if (parts.length !== 3) return null;
      try {
        const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
        const pad = "=".repeat((4 - (b64.length % 4)) % 4);
        const payload = JSON.parse(atob(b64 + pad));
        return payload.exp ? payload.exp * 1000 : null;
      } catch { return null; }
    };

    const tick = async () => {
      const expMs = readExp();
      if (!expMs) return;
      const remaining = expMs - Date.now();
      // Refresh proactively if we're inside the threshold, OR already expired
      // but within the server's grace window (7 days) — the endpoint decides.
      if (remaining < REFRESH_THRESHOLD_MS) {
        try {
          const before = localStorage.getItem("sharago_token");
          const { data } = await api.post("/auth/refresh");
          if (data?.token && localStorage.getItem("sharago_token") === before) localStorage.setItem("sharago_token", data.token);
        } catch {
          // Silent — if refresh fails, existing token stays until it truly
          // expires; the next protected call will then trigger normal 401.
        }
      }
    };

    tick(); // fire once on mount
    const id = setInterval(tick, CHECK_INTERVAL_MS);
    return () => clearInterval(id);
  }, []);

  const login = async (email, password) => {
    localStorage.removeItem("sharago_verify_banner_dismissed");
    const { data } = await api.post("/auth/login", { email, password });
    const me = await establishSession(data.token, data.user);
    trackEvent("login", { method: "email" });
    return me;
  };

  const register = async (payload) => {
    const { data } = await api.post("/auth/register", payload);
    const me = await establishSession(data.token, data.user);
    trackEvent("sign_up", { method: "email" });
    return me;
  };

  const loginWithGoogleSession = async (sessionId) => {
    const { data } = await api.post("/auth/google/session", null, {
      headers: { "X-Session-ID": sessionId },
    });
    await establishSession(data.token, data.user);
    trackEvent("login", { method: "google" });
    if (data?.user?.created_at && Date.now() - new Date(data.user.created_at).getTime() < 5 * 60 * 1000) trackEvent("sign_up", { method: "google" });
    return data.user;
  };

  // Used by /auth/callback after our own Google OAuth round-trip: the
  // backend mints a JWT and forwards it via ?token=. We just persist it
  // and hydrate the user from /auth/me.
  const adoptToken = async (token) => {
    if (!token) throw new Error("Missing token");
    const data = await establishSession(token);
    trackEvent("login", { method: "google" });
    if (data?.created_at && Date.now() - new Date(data.created_at).getTime() < 5 * 60 * 1000) trackEvent("sign_up", { method: "google" });
    return data;
  };

  const updateProfile = async (payload) => {
    const { data } = await api.put("/auth/me", payload);
    setUser(data);
    return data;
  };

  // Paczka 24B: one demo per click — a second click (or another demo button) while it's being created reuses the same request.
  const demoInflight = useRef(null);
  const loginAsDemo = () => {
    if (demoInflight.current) return demoInflight.current;
    demoInflight.current = (async () => {
      const { data } = await api.post("/auth/demo", null, { headers: { "X-UI-Lang": (i18n.language || "pl").slice(0, 2) } });
      const me = await establishSession(data.token, data.user);
      trackEvent("demo_start");
      return me;
    })().finally(() => { demoInflight.current = null; });
    return demoInflight.current;
  };

  const logout = () => {
    // Server-side: bumps token_version → every session of this user is invalidated.
    const tok = localStorage.getItem("sharago_token");
    if (tok) api.post("/auth/logout", null, { headers: { Authorization: `Bearer ${tok}` } }).catch(() => {});
    epoch.current += 1;
    localStorage.removeItem("sharago_token");
    cacheClear(); // Iter 41: drop cached GETs from previous session
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, loading, establishSession, login, register, loginWithGoogleSession, adoptToken, loginAsDemo, updateProfile, logout, refresh: fetchMe }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
