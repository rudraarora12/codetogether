import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { 
  Code2, 
  Lock, 
  Mail, 
  Sparkles, 
  UserCheck, 
  AlertCircle, 
  Loader2, 
  ShieldCheck,
  Eye,
  EyeOff 
} from 'lucide-react';
import { useAuth, DEMO_USERS } from '../context/AuthContext';
import { showToast } from '../components/Toast';
import { hostedBeta } from '../services/config';

export default function LoginPage() {
  const { login, loginWithGoogle, quickLoginAs, isFirebaseConfigured } = useAuth();
  const navigate = useNavigate();
  const { state } = useLocation();
  const returnTo = /^\/(room\/[a-zA-Z0-9_-]+(?:\?invite=[a-zA-Z0-9_-]+)?|dashboard|profile)$/.test(state?.returnTo ?? '')
    ? state.returnTo : '/dashboard';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState(null);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!email || !password) return;
    setError(null);
    setLoading(true);

    try {
      await login(email, password);
      showToast('Signed in successfully!', 'success');
      navigate(returnTo, { replace: true });
    } catch (err) {
      setError(err.message || 'Failed to sign in.');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setGoogleLoading(true);
    try {
      await loginWithGoogle();
      showToast('Signed in with Google successfully!', 'success');
      navigate(returnTo, { replace: true });
    } catch (err) {
      setError(err.message || 'Google sign-in failed.');
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleQuickLogin = (demoUser) => {
    quickLoginAs(demoUser);
    showToast(`Signed in as ${demoUser.name}`);
    navigate('/dashboard');
  };

  return (
    <div className="auth-page min-h-screen bg-black text-gray-200 flex flex-col justify-center py-12 sm:px-6 lg:px-8 selection:bg-indigo-600/30 selection:text-cyan-200 relative overflow-hidden">
      {/* Background glow */}
      <div className="absolute top-1/3 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[500px] h-[300px] bg-indigo-600/15 blur-[120px] pointer-events-none rounded-full" />

      <div className="sm:mx-auto sm:w-full sm:max-w-md text-center">
        <Link to="/" className="inline-flex items-center space-x-2.5 group">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-indigo-500 to-cyan-400 p-[1px] shadow-lg shadow-indigo-500/20 group-hover:scale-105 transition-transform">
            <div className="w-full h-full bg-[#0d0d0d] rounded-[11px] flex items-center justify-center">
              <Code2 className="w-5 h-5 text-cyan-400" />
            </div>
          </div>
          <span className="font-bold text-xl tracking-tight text-white">CodeTogether</span>
        </Link>
        <h2 className="mt-6 text-2xl font-bold tracking-tight text-white">
          Sign in to your workspace
        </h2>
        {hostedBeta && <p className="mt-2 text-sm text-gray-400">Sign in with your approved beta email.</p>}
        <p className="mt-2 text-xs text-gray-400">
          Or{' '}
          <Link to="/signup" state={{ returnTo }} className="text-cyan-400 hover:text-cyan-300 font-medium">
            create a new developer account
          </Link>
        </p>

        {/* Live Firebase badge */}
        <div className="mt-3 flex justify-center">
          <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${
            isFirebaseConfigured
              ? 'bg-amber-950/40 text-amber-300 border-amber-800/40'
              : 'bg-gray-900 text-gray-400 border-gray-800'
          }`}>
            <ShieldCheck className="w-3 h-3 text-amber-400" />
            <span>{isFirebaseConfigured ? 'Firebase Authentication Connected' : 'Demo Auth Active'}</span>
          </span>
        </div>
      </div>

      <div className="mt-6 sm:mx-auto sm:w-full sm:max-w-md px-4">
        <div className="bg-[#0d0d0d] border border-gray-800 py-8 px-6 sm:px-10 rounded-2xl shadow-2xl space-y-5">
          
          {/* Error Banner */}
          {error && (
            <div className="p-3 bg-red-950/40 border border-red-800/50 rounded-xl flex items-start gap-2.5 text-xs text-red-300 animate-fade-in">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <p className="leading-relaxed">{error}</p>
            </div>
          )}

          {/* Google Sign In (if Firebase configured) */}
          {isFirebaseConfigured && (
            <>
              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={googleLoading || loading}
                className="w-full flex items-center justify-center gap-2.5 py-2.5 px-4 bg-gray-900 hover:bg-gray-800 border border-gray-700/80 hover:border-gray-600 rounded-xl text-xs font-semibold text-white transition-all shadow-sm disabled:opacity-50"
              >
                {googleLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
                ) : (
                  <svg className="w-4 h-4" viewBox="0 0 24 24">
                    <path
                      fill="#4285F4"
                      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                    />
                  </svg>
                )}
                <span>Continue with Google</span>
              </button>

              <div className="relative flex py-1 items-center">
                <div className="flex-grow border-t border-gray-800"></div>
                <span className="flex-shrink mx-3 text-[11px] text-gray-500 uppercase tracking-wider font-mono">or email</span>
                <div className="flex-grow border-t border-gray-800"></div>
              </div>
            </>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-gray-300">Email Address</label>
              <div className="mt-1 relative rounded-lg shadow-sm">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-gray-500">
                  <Mail className="w-4 h-4" />
                </div>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="block w-full pl-9 pr-3 py-2 bg-gray-950 border border-gray-800 rounded-lg text-xs text-white placeholder-gray-500 focus:outline-none focus:border-indigo-500 transition-colors"
                  placeholder="alex@company.com"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-gray-300">Password</label>
              <div className="mt-1 relative rounded-lg shadow-sm">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-gray-500">
                  <Lock className="w-4 h-4" />
                </div>
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="block w-full pl-9 pr-10 py-2 bg-gray-950 border border-gray-800 rounded-lg text-xs text-white placeholder-gray-500 focus:outline-none focus:border-indigo-500 transition-colors"
                  placeholder="••••••••"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-500 hover:text-gray-300 transition-colors"
                  tabIndex={-1}
                  aria-label="Toggle password visibility"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="action-primary w-full mt-2"
            >
              {loading ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Signing In...</span>
                </>
              ) : (
                <>
                  <span>Sign In</span>
                </>
              )}
            </button>
          </form>

          {/* Quick 1-Click Demo Profiles */}
          {!hostedBeta && <div className="pt-4 border-t border-gray-800/80">
            <div className="flex items-center space-x-1.5 text-xs font-semibold text-gray-400 mb-2.5">
              <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
              <span>Quick 1-Click Demo Logins</span>
            </div>

            <div className="space-y-1.5">
              {DEMO_USERS.map((demo) => (
                <button
                  key={demo.id}
                  onClick={() => handleQuickLogin(demo)}
                  className="w-full p-2 rounded-xl bg-gray-950 hover:bg-gray-900 border border-gray-800 hover:border-indigo-500/50 flex items-center justify-between text-left transition-all group"
                >
                  <div className="flex items-center space-x-2.5">
                    <img
                      src={demo.avatar}
                      alt={demo.name}
                      className="w-7 h-7 rounded-full object-cover ring-1 ring-cyan-500/30"
                    />
                    <div>
                      <p className="text-xs font-medium text-white group-hover:text-cyan-300 transition-colors">
                        {demo.name}
                      </p>
                      <p className="text-[10px] text-gray-500">{demo.role}</p>
                    </div>
                  </div>
                  <UserCheck className="w-3.5 h-3.5 text-gray-500 group-hover:text-cyan-400 transition-colors" />
                </button>
              ))}
            </div>
          </div>}
        </div>
      </div>
    </div>
  );
}
