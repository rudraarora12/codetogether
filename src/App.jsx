import React, { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { getApiBaseUrl, hostedBeta } from './services/config';
import { apiFetch } from './services/apiFetch';
import ToastContainer from './components/Toast';
import LandingPage from './pages/LandingPage';
import LoginPage from './pages/LoginPage';
import SignupPage from './pages/SignupPage';
import DashboardPage from './pages/DashboardPage';
import EditorPage from './pages/EditorPage';
import ProfilePage from './pages/ProfilePage';

function HostedGate({ children }) {
  const { user, loading, logout } = useAuth();
  const location = useLocation();
  const [session, setSession] = useState(null);

  useEffect(() => {
    if (!hostedBeta || !user?.isFirebase) return;
    const controller = new AbortController();
    const userId = user.id;
    apiFetch(`${getApiBaseUrl()}/session`, { signal: controller.signal }).then(response => {
      if (!controller.signal.aborted) setSession({
        userId,
        approved: response.ok,
        message: response.status === 401 ? 'Sign in again with a verified email that has access to this site.'
          : 'The beta server is unavailable. Reload to try again.'
      });
    }).catch(() => {
      if (!controller.signal.aborted) setSession({ userId, approved: false, message: 'Could not reach the beta server. Reload to try again.' });
    });
    return () => controller.abort();
  }, [user?.id, user?.isFirebase]);

  if (!hostedBeta) return children;
  if (loading) return <p className="p-8" role="status">Checking sign-in…</p>;
  if (!user?.isFirebase) return <Navigate to="/login" replace state={{ returnTo: location.pathname + location.search }} />;
  if (session?.userId !== user.id) return <p className="p-8" role="status">Checking beta access…</p>;
  if (!session.approved) return (
    <main className="space-y-4 p-8">
      <p role="alert">{session.message}</p>
      <button type="button" onClick={logout} className="action-secondary">Use another account</button>
    </main>
  );
  return children;
}

function AnimatedRoutes() {
  const location = useLocation();
  const [displayedLocation, setDisplayedLocation] = useState(location);
  const page = useRef(null);
  const transition = useRef(null);

  useEffect(() => {
    if (location === displayedLocation) return;
    if (location.pathname === displayedLocation.pathname && location.search === displayedLocation.search) {
      setDisplayedLocation(location);
      return;
    }
    if (!document.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setDisplayedLocation(location);
      window.scrollTo(0, 0);
      return;
    }

    transition.current?.skipTransition();
    let cancelled = false;
    transition.current = document.startViewTransition(() => {
      if (cancelled) return;
      flushSync(() => setDisplayedLocation(location));
      window.scrollTo(0, 0);
    });

    return () => { cancelled = true; };
  }, [location, displayedLocation]);

  useEffect(() => {
    if (displayedLocation.key !== 'default') page.current?.focus({ preventScroll: true });
  }, [displayedLocation.pathname, displayedLocation.search]);

  return (
    <div ref={page} className="route-page" tabIndex={-1}>
      <div className="route-content" key={displayedLocation.pathname + displayedLocation.search}>
        <Routes location={displayedLocation}>
          <Route path="/" element={<LandingPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/signup" element={<SignupPage />} />
          <Route path="/register" element={<SignupPage />} />
          <Route path="/dashboard" element={<HostedGate><DashboardPage /></HostedGate>} />
          <Route path="/room/:roomId" element={<HostedGate><EditorPage /></HostedGate>} />
          <Route path="/profile" element={<HostedGate><ProfilePage /></HostedGate>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AnimatedRoutes />
      <ToastContainer />
    </AuthProvider>
  );
}
