import React, { useEffect, useState } from 'react';
import { MessageSquare, Eye, EyeOff, Loader2 } from 'lucide-react';
import { usePhone } from '../utils/overlay';

/**
 * Sign in and reset password. Phones get a plain column that fits above the
 * keyboard (styles/dialogs.css), desktop the card with the glow behind it.
 */

// Phones write labels in sentence case, like the rest of the app there.
function useWording() {
    const phone = usePhone();
    return (text) => (phone ? text.charAt(0) + text.slice(1).toLowerCase() : text);
}

// The page shrinks after the keyboard has opened (utils/viewport.js), which
// can leave the field that is typed in below its edge.
function useFieldInView() {
    const phone = usePhone();
    useEffect(() => {
        const vv = window.visualViewport;
        if (!phone || !vv) return undefined;
        const show = () => requestAnimationFrame(() => {
            const el = document.activeElement;
            if (el && el.matches('.auth-form input')) el.scrollIntoView({ block: 'center' });
        });
        vv.addEventListener('resize', show);
        return () => vv.removeEventListener('resize', show);
    }, [phone]);
}

function AuthPage({ title, subtitle, error, success, centerGlow, children }) {
    useFieldInView();
    return (
        <div className="auth-page min-h-screen flex items-center justify-center relative overflow-hidden">
            <div className="auth-glow absolute top-[10%] left-[10%] w-[400px] h-[400px] rounded-full blur-[100px] pointer-events-none animate-pulse-subtle" />
            <div className="auth-glow absolute bottom-[10%] right-[10%] w-[350px] h-[350px] rounded-full blur-[100px] pointer-events-none animate-pulse-subtle" style={{ opacity: 0.5 }} />
            {centerGlow && <div className="auth-glow absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] rounded-full blur-[120px] pointer-events-none" style={{ opacity: 0.3 }} />}

            <div className="auth-column w-full max-w-[420px] mx-4 relative z-10 animate-in">
                <div className="auth-head text-center mb-8">
                    <div className="auth-mark inline-flex items-center justify-center w-16 h-16 rounded-2xl mb-4 shadow-lg">
                        <MessageSquare className="w-8 h-8 text-white" />
                    </div>
                    <h1 className="text-3xl font-bold text-gradient mb-1">{title}</h1>
                    <p className="text-sm">{subtitle}</p>
                </div>

                <div className="auth-card glass-card p-8">
                    {error && (
                        <div role="alert" className="auth-note is-error mb-6 p-4 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-sm animate-slide-down">
                            {error}
                        </div>
                    )}
                    {success && (
                        <div role="status" className="auth-note is-ok mb-6 p-4 rounded-xl bg-green-500/10 border border-green-500/20 text-green-400 text-sm animate-slide-down">
                            {success}
                        </div>
                    )}
                    {children}
                </div>
            </div>
        </div>
    );
}

/** `canShow` adds the eye that shows a password. */
function Field({ id, label, type = 'text', canShow, onChange, ...input }) {
    const [shown, setShown] = useState(false);
    const box = (
        <input
            id={id}
            type={shown ? 'text' : type}
            onChange={(e) => onChange(e.target.value)}
            className={`input-field w-full${canShow ? ' pr-12' : ''}`}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            {...input}
        />
    );
    return (
        <div>
            <label htmlFor={id} className="auth-label block text-sm font-medium mb-2">{label}</label>
            {canShow ? (
                <div className="relative">
                    {box}
                    <button
                        type="button"
                        onClick={() => setShown(!shown)}
                        aria-label={shown ? 'Hide password' : 'Show password'}
                        className="tap pw-eye absolute right-3 top-1/2 -translate-y-1/2 transition-colors"
                    >
                        {shown ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                    </button>
                </div>
            ) : box}
        </div>
    );
}

function Submit({ busy, busyText, disabled, className, children }) {
    return (
        <button type="submit" disabled={busy || disabled} className={`auth-submit btn-primary w-full ${className} text-base flex items-center justify-center gap-2`}>
            {busy ? <><Loader2 className="w-5 h-5 animate-spin" />{busyText}</> : children}
        </button>
    );
}

export function LoginForm({ onLogin, error, loading, onShowResetPassword }) {
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const t = useWording();

    const handleSubmit = (e) => {
        e.preventDefault();
        onLogin(username, password);
    };

    return (
        <AuthPage title="Model Chat" subtitle="Sign in to continue" error={error} centerGlow>
            <form onSubmit={handleSubmit} className="auth-form">
                <Field id="username" label="Username" value={username} onChange={setUsername} placeholder="Enter your username" autoComplete="username" enterKeyHint="next" disabled={loading} autoFocus />
                <Field id="password" label="Password" type="password" canShow value={password} onChange={setPassword} placeholder="Enter your password" autoComplete="current-password" enterKeyHint="go" disabled={loading} />
                <Submit busy={loading} busyText="Signing in..." disabled={!username || !password} className="py-3.5">{t('Sign In')}</Submit>
            </form>
            <div className="auth-more mt-4 text-center">
                <button type="button" onClick={onShowResetPassword} className="auth-link is-accent text-sm transition-colors hover:underline">
                    {t('Forgot Password?')}
                </button>
            </div>
        </AuthPage>
    );
}

export function PasswordResetForm({ onBack, onSuccess }) {
    const [username, setUsername] = useState('');
    const [email, setEmail] = useState('');
    const [currentPassword, setCurrentPassword] = useState('');
    const [newPassword, setNewPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [success, setSuccess] = useState(false);
    const t = useWording();

    const handleSubmit = async (e) => {
        e.preventDefault();
        setError('');

        if (newPassword !== confirmPassword) {
            setError('New passwords do not match');
            return;
        }

        if (newPassword.length < 8) {
            setError('New password must be at least 8 characters');
            return;
        }

        setLoading(true);
        try {
            const response = await fetch('/api/auth/reset-password', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username, email, currentPassword, newPassword }),
            });

            if (response.ok) {
                setSuccess(true);
                setTimeout(() => {
                    onSuccess?.();
                    onBack();
                }, 2000);
            } else {
                const data = await response.json();
                setError(data.error || 'Password reset failed');
            }
        } catch (err) {
            setError('Network error. Please try again.');
        } finally {
            setLoading(false);
        }
    };

    const locked = loading || success;
    return (
        <AuthPage
            title={t('Reset Password')}
            subtitle="Enter your credentials to reset"
            error={error}
            success={success && 'Password reset successfully! Redirecting...'}
        >
            <form onSubmit={handleSubmit} className="auth-form is-long">
                <Field id="reset-username" label="Username" value={username} onChange={setUsername} autoComplete="username" placeholder="Enter your username" enterKeyHint="next" disabled={locked} autoFocus />
                <Field id="reset-email" label="Email" type="email" value={email} onChange={setEmail} autoComplete="email" placeholder="Enter your email" enterKeyHint="next" disabled={locked} />
                <Field id="reset-current" label={t('Current Password')} type="password" canShow value={currentPassword} onChange={setCurrentPassword} autoComplete="current-password" placeholder="Enter current password" enterKeyHint="next" disabled={locked} />
                <Field id="reset-new" label={t('New Password')} type="password" canShow value={newPassword} onChange={setNewPassword} autoComplete="new-password" placeholder="Enter new password (min 8 chars)" enterKeyHint="next" disabled={locked} />
                <Field id="reset-confirm" label={t('Confirm New Password')} type="password" value={confirmPassword} onChange={setConfirmPassword} autoComplete="new-password" placeholder="Confirm new password" enterKeyHint="go" disabled={locked} />
                <Submit busy={loading} busyText="Resetting..." disabled={success || !username || !email || !currentPassword || !newPassword || !confirmPassword} className="py-3">{t('Reset Password')}</Submit>
                <button type="button" onClick={onBack} disabled={loading} className="auth-link w-full py-2 text-sm transition-colors">
                    {t('Back to Sign In')}
                </button>
            </form>
        </AuthPage>
    );
}
