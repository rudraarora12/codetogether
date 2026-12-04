import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { hostedBeta } from './services/config';
import ToastContainer from './components/Toast';
import LandingPage from './pages/LandingPage';

const LoginPage = lazy(() => import('./pages/LoginPage'));
const SignupPage = lazy(() => import('./pages/SignupPage'));
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const EditorPage = lazy(() => import('./pages/EditorPage'));
const ProfilePage = lazy(() => import('./pages/ProfilePage'));

function RequireHostedSignIn({ children }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  const returnTo = location.pathname + location.search;
  const redirectState = useMemo(() => ({ returnTo }), [returnTo]);

  if (!hostedBeta) return children;
  if (loading) return <p className="p-8" role="status">Checking sign-in…</p>;
  if (!user?.isFirebase) return <Navigate to="/login" replace state={redirectState} />;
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
    // The browser can skip the animation when another navigation supersedes it.
    transition.current.ready.catch(() => {});

    return () => { cancelled = true; };
  }, [location, displayedLocation]);

  useEffect(() => {
    if (displayedLocation.key !== 'default') page.current?.focus({ preventScroll: true });
  }, [displayedLocation.pathname, displayedLocation.search]);

  return (
    <div ref={page} className="route-page" tabIndex={-1}>
      <div className="route-content" key={displayedLocation.pathname + displayedLocation.search}>
        <Suspense fallback={<p className="p-8" role="status">Loading page…</p>}>
          <Routes location={displayedLocation}>
            <Route path="/" element={<LandingPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/signup" element={<SignupPage />} />
            <Route path="/register" element={<SignupPage />} />
            <Route path="/dashboard" element={<RequireHostedSignIn><DashboardPage /></RequireHostedSignIn>} />
            <Route path="/room/:roomId" element={<RequireHostedSignIn><EditorPage /></RequireHostedSignIn>} />
            <Route path="/profile" element={<RequireHostedSignIn><ProfilePage /></RequireHostedSignIn>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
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
