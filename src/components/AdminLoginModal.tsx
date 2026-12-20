import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  Eye,
  EyeOff,
  ShieldCheck,
  X,
} from 'lucide-react';

interface AdminLoginModalProps {
  isOpen: boolean;
  usingDefaultPassword?: boolean;
  passwordSource?: 'dashboard' | 'env' | 'default';
  onClose: () => void;
  onLogin: (password: string) => Promise<void>;
  onGoogleAdminLogin?: () => Promise<void>;
}

const GoogleMark: React.FC<{ className?: string }> = ({
  className = 'w-4 h-4',
}) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
    <path
      fill="#4285F4"
      d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65z"
    />
    <path
      fill="#34A853"
      d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.29v3.1A12 12 0 0 0 12 24z"
    />
    <path
      fill="#FBBC05"
      d="M5.28 14.29A7.2 7.2 0 0 1 4.9 12c0-.8.14-1.57.38-2.29V6.61H1.29A12 12 0 0 0 0 12c0 1.94.46 3.77 1.29 5.39l3.99-3.1z"
    />
    <path
      fill="#EA4335"
      d="M12 4.76c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0 7.31 0 3.25 2.69 1.29 6.61l3.99 3.1c.95-2.84 3.6-4.95 6.72-4.95z"
    />
  </svg>
);

export const AdminLoginModal: React.FC<AdminLoginModalProps> = ({
  isOpen,
  usingDefaultPassword,
  passwordSource,
  onClose,
  onLogin,
  onGoogleAdminLogin,
}) => {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setError(null);
      setShowPassword(false);
      setCapsLockOn(false);
      setGoogleSubmitting(false);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const hasArabicChars = /[\u0600-\u06FF]/.test(password);
  const isDomainError = Boolean(
    error && /Authorized domains|النطاقات المصرح بها/i.test(error)
  );

  const handleKeyCheck = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (typeof e.getModifierState === 'function') {
      setCapsLockOn(e.getModifierState('CapsLock'));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!password.trim()) {
      setError('يرجى إدخال كلمة مرور الإدارة.');
      return;
    }

    setSubmitting(true);
    try {
      await onLogin(password);
      setPassword('');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'تعذر تسجيل الدخول، حاول مرة أخرى.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleClick = async () => {
    if (!onGoogleAdminLogin) return;
    setError(null);
    setGoogleSubmitting(true);
    try {
      await onGoogleAdminLogin();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'تعذر تسجيل الدخول بحساب جوجل.';
      if (msg) {
        setError(msg);
      }
    } finally {
      setGoogleSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/55 dark:bg-black/75 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-login-title"
    >
      <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <img
              src="/assets/aistudio/image_3de2cff6.png"
              alt="شعار ماجدتال"
              className="w-10 h-10 rounded-lg bg-white p-0.5 object-contain border border-slate-200 dark:border-slate-700 shrink-0"
            />
            <div>
              <h2
                id="admin-login-title"
                className="text-sm font-bold text-slate-900 dark:text-slate-100"
              >
                دخول بوابة إدارة الورشة
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                منطقة محمية لإدارة أوامر الشغل ورسائل العملاء
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق نافذة تسجيل الدخول"
            className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div className="p-3 text-xs font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg leading-relaxed space-y-2">
              <p>{error}</p>
              {isDomainError && (
                <a
                  href="https://console.firebase.google.com/project/august-bond-448621-a2/authentication/settings"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-md"
                >
                  <span>فتح إعدادات النطاقات في Firebase</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          )}

          {onGoogleAdminLogin && (
            <>
              <button
                type="button"
                onClick={() => void handleGoogleClick()}
                disabled={googleSubmitting || submitting}
                className="w-full inline-flex items-center justify-center gap-2.5 px-4 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors"
              >
                <GoogleMark className="w-4 h-4 shrink-0" />
                <span>
                  {googleSubmitting
                    ? 'جاري التحقق من حساب المدير...'
                    : 'دخول المدير السريع بحساب جوجل'}
                </span>
              </button>

              <div className="relative flex items-center justify-center">
                <div className="border-t border-slate-200 dark:border-slate-800 w-full" />
                <span className="px-3 text-[11px] text-slate-400 dark:text-slate-500 bg-white dark:bg-slate-900 shrink-0">
                  أو الدخول بكلمة المرور
                </span>
                <div className="border-t border-slate-200 dark:border-slate-800 w-full" />
              </div>
            </>
          )}

          <div>
            <label
              htmlFor="admin-password-input"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              كلمة مرور الإدارة
            </label>
            <div className="relative">
              <input
                id="admin-password-input"
                type={showPassword ? 'text' : 'password'}
                dir="ltr"
                autoComplete="current-password"
                autoFocus
                required
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (error) setError(null);
                }}
                onKeyDown={handleKeyCheck}
                onKeyUp={handleKeyCheck}
                placeholder="أدخل كلمة مرور لوحة التحكم"
                className="w-full pl-3.5 pr-10 py-2.5 text-sm text-right bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white dark:focus:bg-slate-950"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={
                  showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'
                }
                className="absolute inset-y-0 right-2 flex items-center px-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
              >
                {showPassword ? (
                  <EyeOff className="w-4 h-4" />
                ) : (
                  <Eye className="w-4 h-4" />
                )}
              </button>
            </div>

            {(hasArabicChars || capsLockOn) && (
              <div className="mt-2 space-y-1">
                {hasArabicChars && (
                  <p className="flex items-center gap-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      لوحة المفاتيح تكتب باللغة العربية حالياً — تأكد من التحويل للغة الإنجليزية إذا كانت كلمة المرور بحروف أو أرقام إنجليزية.
                    </span>
                  </p>
                )}
                {capsLockOn && (
                  <p className="flex items-center gap-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>مفتاح الأحرف الكبيرة (Caps Lock) مفعل حالياً.</span>
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="flex items-start gap-2 p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
            <ShieldCheck className="w-4 h-4 text-blue-700 dark:text-blue-400 shrink-0 mt-0.5" />
            <span>
              {passwordSource === 'dashboard' ? (
                <>
                  يتم التحقق باستخدام كلمة المرور التي قمت بتعيينها من داخل{' '}
                  <strong>لوحة المدير &larr; الأمان وكلمة المرور</strong>.
                </>
              ) : usingDefaultPassword === false ? (
                <>
                  كلمة المرور المفعّلة حالياً مأخوذة من متغير{' '}
                  <code className="font-mono text-slate-800 dark:text-slate-200">
                    ADMIN_PASSWORD
                  </code>{' '}
                  ويمكنك أيضاً الدخول السريع بحساب المدير على جوجل.
                </>
              ) : (
                <>
                  يتم التحقق عبر الخادم مع جلسة آمنة، ويمكنك الدخول مباشرة بحساب المدير على جوجل أو تغيير كلمة المرور من داخل{' '}
                  <strong>لوحة المدير &larr; الأمان وكلمة المرور</strong>.
                </>
              )}
            </span>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={submitting || googleSubmitting}
              className="px-5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-50 rounded-lg transition-colors"
            >
              {submitting ? 'جاري التحقق...' : 'دخول لوحة الإدارة'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
