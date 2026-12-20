import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardPlus,
  ExternalLink,
  FileText,
  Globe,
  Heart,
  Inbox,
  Link2,
  Megaphone,
  MessageCircle,
  MessageSquare,
  RefreshCw,
  Send,
  Settings,
  Share2,
  Users,
} from 'lucide-react';
import {
  META_ASSET_ID,
  META_BUSINESS_ID,
  META_BUSINESS_SUITE_URL,
} from '../data/tools.ts';
import type { FacebookPostComment } from '../types.ts';

interface MetaPageProfile {
  id: string;
  name: string;
  category: string;
  about: string;
  fanCount: number | null;
  followersCount: number | null;
  link: string;
  pictureUrl?: string;
}

interface MetaPostItem {
  id: string;
  message: string;
  createdTime: string;
  permalinkUrl?: string;
  fullPicture?: string;
  likesCount: number | null;
  commentsCount: number | null;
  sharesCount: number | null;
}

interface MetaOverviewResponse {
  connected: boolean;
  pageId: string;
  page: MetaPageProfile | null;
  posts: MetaPostItem[];
  postsError?: string | null;
  error?: string | null;
}

interface MetaBusinessViewProps {
  authToken?: string | null;
  unreadInquiriesCount: number;
  onOpenLocalInbox: () => void;
  onConvertCommentToOrder?: (comment: {
    authorName: string;
    message: string;
    postSummary: string;
  }) => void;
}

interface MetaQuickCard {
  id: string;
  label: string;
  description: string;
  url: string;
  icon: React.ReactNode;
}

const META_QUICK_SECTIONS: MetaQuickCard[] = [
  {
    id: 'home',
    label: 'الرئيسية في ميتا',
    description: 'لوحة الأعمال العامة والإشعارات',
    url: META_BUSINESS_SUITE_URL,
    icon: <Globe className="w-4 h-4 shrink-0" />,
  },
  {
    id: 'inbox',
    label: 'صندوق وارد ماسنجر وإنستجرام',
    description: 'الرد المباشر وإدارة الرسائل القديمة',
    url: `https://business.facebook.com/latest/inbox/all?business_id=${META_BUSINESS_ID}&asset_id=${META_ASSET_ID}`,
    icon: <Inbox className="w-4 h-4 shrink-0" />,
  },
  {
    id: 'posts',
    label: 'المحتوى والمنشورات',
    description: 'جدولة المنشورات والريلز والقصص',
    url: `https://business.facebook.com/latest/posts/published_posts?business_id=${META_BUSINESS_ID}&asset_id=${META_ASSET_ID}`,
    icon: <FileText className="w-4 h-4 shrink-0" />,
  },
  {
    id: 'insights',
    label: 'الإحصائيات والوصول',
    description: 'أداء الصفحة ونمو المتابعين',
    url: `https://business.facebook.com/latest/insights/overview?business_id=${META_BUSINESS_ID}&asset_id=${META_ASSET_ID}`,
    icon: <BarChart3 className="w-4 h-4 shrink-0" />,
  },
  {
    id: 'ads',
    label: 'مركز الإعلانات',
    description: 'إدارة الحملات الممولة والنتائج',
    url: `https://business.facebook.com/latest/ad_center?business_id=${META_BUSINESS_ID}&asset_id=${META_ASSET_ID}`,
    icon: <Megaphone className="w-4 h-4 shrink-0" />,
  },
  {
    id: 'settings',
    label: 'إعدادات حافظة الأعمال',
    description: 'الصلاحيات والربط ومستخدمو النظام',
    url: `https://business.facebook.com/latest/settings?business_id=${META_BUSINESS_ID}&asset_id=${META_ASSET_ID}`,
    icon: <Settings className="w-4 h-4 shrink-0" />,
  },
];

function formatArabicDate(iso: string): string {
  if (!iso) return '';
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export const MetaBusinessView: React.FC<MetaBusinessViewProps> = ({
  authToken,
  unreadInquiriesCount,
  onOpenLocalInbox,
  onConvertCommentToOrder,
}) => {
  const [data, setData] = useState<MetaOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [postMessage, setPostMessage] = useState('');
  const [postLink, setPostLink] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [publishFeedback, setPublishFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Post Comments state
  const [openCommentsPostId, setOpenCommentsPostId] = useState<string | null>(null);
  const [commentsByPost, setCommentsByPost] = useState<
    Record<string, FacebookPostComment[]>
  >({});
  const [commentsLoadingPostId, setCommentsLoadingPostId] = useState<string | null>(
    null
  );
  const [commentsErrorByPost, setCommentsErrorByPost] = useState<
    Record<string, string | null>
  >({});
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [replyingCommentId, setReplyingCommentId] = useState<string | null>(null);
  const [replyFeedbackByComment, setReplyFeedbackByComment] = useState<
    Record<string, { type: 'success' | 'error'; text: string }>
  >({});

  const fetchPostComments = async (postId: string) => {
    setCommentsLoadingPostId(postId);
    setCommentsErrorByPost((prev) => ({ ...prev, [postId]: null }));
    try {
      const headers: Record<string, string> = {};
      if (authToken) {
        headers.Authorization = `Bearer ${authToken}`;
      }
      const res = await fetch(
        `/api/facebook/posts/${encodeURIComponent(postId)}/comments`,
        { headers }
      );
      const json = (await res.json()) as {
        comments?: FacebookPostComment[];
        error?: string;
      };
      if (!res.ok) {
        setCommentsErrorByPost((prev) => ({
          ...prev,
          [postId]: json.error || 'تعذر جلب التعليقات حالياً.',
        }));
      } else {
        setCommentsByPost((prev) => ({
          ...prev,
          [postId]: json.comments || [],
        }));
      }
    } catch {
      setCommentsErrorByPost((prev) => ({
        ...prev,
        [postId]: 'تعذر الاتصال بالخادم لجلب التعليقات.',
      }));
    } finally {
      setCommentsLoadingPostId(null);
    }
  };

  const handleTogglePostComments = (postId: string) => {
    if (openCommentsPostId === postId) {
      setOpenCommentsPostId(null);
      return;
    }
    setOpenCommentsPostId(postId);
    if (!commentsByPost[postId]) {
      void fetchPostComments(postId);
    }
  };

  const handleReplyToComment = async (comment: FacebookPostComment) => {
    const draft = (replyDrafts[comment.id] || '').trim();
    if (!draft) return;
    setReplyingCommentId(comment.id);
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (authToken) {
        headers.Authorization = `Bearer ${authToken}`;
      }
      const res = await fetch(
        `/api/facebook/comments/${encodeURIComponent(comment.id)}/reply`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ message: draft }),
        }
      );
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setReplyFeedbackByComment((prev) => ({
          ...prev,
          [comment.id]: {
            type: 'error',
            text: json.error || 'تعذر إرسال الرد على التعليق.',
          },
        }));
      } else {
        setReplyDrafts((prev) => ({ ...prev, [comment.id]: '' }));
        setReplyFeedbackByComment((prev) => ({
          ...prev,
          [comment.id]: {
            type: 'success',
            text: 'تم إرسال الرد بنجاح على تعليق العميل في فيسبوك.',
          },
        }));
      }
    } catch {
      setReplyFeedbackByComment((prev) => ({
        ...prev,
        [comment.id]: {
          type: 'error',
          text: 'تعذر الاتصال بالخادم لإرسال الرد.',
        },
      }));
    } finally {
      setReplyingCommentId(null);
    }
  };

  const loadMetaOverview = useCallback(async () => {
    setLoading(true);
    try {
      const headers: Record<string, string> = {};
      if (authToken) {
        headers.Authorization = `Bearer ${authToken}`;
      }
      const res = await fetch('/api/facebook/meta-overview', { headers });
      if (res.ok) {
        const json = (await res.json()) as MetaOverviewResponse;
        setData(json);
      } else {
        setData({
          connected: false,
          pageId: META_ASSET_ID,
          page: null,
          posts: [],
          error: 'تعذر تحميل بيانات صفحة ميتا حالياً.',
        });
      }
    } catch {
      setData({
        connected: false,
        pageId: META_ASSET_ID,
        page: null,
        posts: [],
        error: 'تعذر الاتصال بالخادم لجلب بيانات حساب ميتا.',
      });
    } finally {
      setLoading(false);
    }
  }, [authToken]);

  useEffect(() => {
    void loadMetaOverview();
  }, [loadMetaOverview]);

  const handlePublishPost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!postMessage.trim()) return;
    setPublishing(true);
    setPublishFeedback(null);
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (authToken) {
        headers.Authorization = `Bearer ${authToken}`;
      }
      const res = await fetch('/api/facebook/posts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          message: postMessage.trim(),
          ...(postLink.trim() ? { link: postLink.trim() } : {}),
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setPublishFeedback({
          type: 'error',
          text: json.error || 'تعذر نشر المنشور على الصفحة.',
        });
      } else {
        setPostMessage('');
        setPostLink('');
        setPublishFeedback({
          type: 'success',
          text: 'تم نشر المنشور بنجاح على صفحة ماجدتال في فيسبوك.',
        });
        void loadMetaOverview();
      }
    } catch {
      setPublishFeedback({
        type: 'error',
        text: 'حدث خطأ أثناء الاتصال بالخادم لنشر المنشور.',
      });
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Live Connected Meta Page Header */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            {data?.page?.pictureUrl ? (
              <img
                src={data.page.pictureUrl}
                alt={data.page.name}
                className="w-14 h-14 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
              />
            ) : (
              <div className="w-14 h-14 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-900 flex items-center justify-center text-blue-700 dark:text-blue-400 shrink-0">
                <Globe className="w-7 h-7" />
              </div>
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100 truncate">
                  {data?.page?.name || 'حساب ميتا للأعمال — ماجدتال'}
                </h1>
                {data?.connected && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900 rounded-md">
                    <CheckCircle2 className="w-3 h-3" />
                    متصل بـ Meta Graph API
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {data?.page?.category
                  ? `${data.page.category} · `
                  : ''}
                <span className="font-mono" dir="ltr">
                  Business ID: {META_BUSINESS_ID} · Page ID: {data?.pageId || META_ASSET_ID}
                </span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenLocalInbox}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 rounded-lg transition-colors"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>صندوق رسائل الورشة</span>
              {unreadInquiriesCount > 0 && (
                <span className="font-mono font-bold">({unreadInquiriesCount})</span>
              )}
            </button>

            <button
              type="button"
              onClick={() => void loadMetaOverview()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-60 rounded-lg transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>تحديث البيانات</span>
            </button>

            <a
              href={META_BUSINESS_SUITE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 rounded-lg transition-colors"
            >
              <span>فتح Meta Business Suite</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>

        {/* Live Stats Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-5 pt-5 border-t border-slate-200 dark:border-slate-800">
          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">المتابعون</p>
              <p className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                {loading
                  ? '...'
                  : data?.page?.followersCount !== null &&
                    data?.page?.followersCount !== undefined
                  ? data.page.followersCount.toLocaleString('en-US')
                  : '—'}
              </p>
            </div>
            <Users className="w-5 h-5 text-blue-600 dark:text-blue-400" />
          </div>

          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">الإعجابات</p>
              <p className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                {loading
                  ? '...'
                  : data?.page?.fanCount !== null &&
                    data?.page?.fanCount !== undefined
                  ? data.page.fanCount.toLocaleString('en-US')
                  : '—'}
              </p>
            </div>
            <Heart className="w-5 h-5 text-rose-600 dark:text-rose-400" />
          </div>

          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                آخر المنشورات المتاحة
              </p>
              <p className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                {loading ? '...' : data?.posts?.length ?? 0}
              </p>
            </div>
            <FileText className="w-5 h-5 text-slate-600 dark:text-slate-400" />
          </div>
        </div>

        {data?.error && (
          <div className="mt-4 p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700 dark:text-amber-400" />
            <span>{data.error}</span>
          </div>
        )}
      </section>

      {/* Direct Meta Business Suite Shortcuts (avoids Meta X-Frame-Options block) */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              أقسام Meta Business Suite المباشرة
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              لأن ميتا تمنع التضمين داخل الإطارات لأسباب أمنية، تفتح هذه البطاقات مباشرة على حسابك دون شاشة رفض الاتصال.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {META_QUICK_SECTIONS.map((section) => (
            <a
              key={section.id}
              href={section.url}
              target="_blank"
              rel="noopener noreferrer"
              className="group p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-500 dark:hover:border-blue-500 rounded-xl transition-colors flex items-start justify-between gap-3"
            >
              <div className="flex items-start gap-3 min-w-0">
                <div className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 group-hover:bg-blue-50 dark:group-hover:bg-blue-950/60 group-hover:text-blue-700 dark:group-hover:text-blue-400 transition-colors shrink-0">
                  {section.icon}
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 group-hover:text-blue-700 dark:group-hover:text-blue-400 transition-colors">
                    {section.label}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {section.description}
                  </p>
                </div>
              </div>
              <ExternalLink className="w-4 h-4 text-slate-400 group-hover:text-blue-600 dark:group-hover:text-blue-400 shrink-0 mt-0.5" />
            </a>
          ))}
        </div>
      </section>

      {/* Two-Column Live Page Management: Quick Post Composer + Recent Posts Feed */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Publish Quick Post */}
        <section className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col gap-4">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              نشر منشور جديد على صفحة فيسبوك
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              انشر تحديثاً أو عرضاً مباشراً على الصفحة من داخل لوحة الورشة.
            </p>
          </div>

          <form onSubmit={handlePublishPost} className="space-y-3">
            <div>
              <label
                htmlFor="meta-post-message"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                نص المنشور
              </label>
              <textarea
                id="meta-post-message"
                rows={4}
                required
                maxLength={2000}
                value={postMessage}
                onChange={(e) => setPostMessage(e.target.value)}
                placeholder="مثال: تنفيذ مطبخ ألومنيوم كلادينج بأعلى خامات العزل والإكسسوارات — احجز معاينة مجانية الآن من موقع ماجدتال..."
                className="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 resize-none"
              />
            </div>

            <div>
              <label
                htmlFor="meta-post-link"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                رابط مرفق (اختياري)
              </label>
              <div className="relative">
                <input
                  id="meta-post-link"
                  type="url"
                  dir="ltr"
                  value={postLink}
                  onChange={(e) => setPostLink(e.target.value)}
                  placeholder="https://maged-tal.vercel.app"
                  className="w-full pl-3 pr-9 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                <Link2 className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
            </div>

            {publishFeedback && (
              <div
                className={`p-3 rounded-lg text-xs border leading-relaxed ${
                  publishFeedback.type === 'success'
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200'
                    : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-700 dark:text-red-300'
                }`}
              >
                {publishFeedback.text}
              </div>
            )}

            <button
              type="submit"
              disabled={publishing || !postMessage.trim()}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-50 rounded-lg transition-colors"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{publishing ? 'جاري النشر على فيسبوك...' : 'نشر على الصفحة الآن'}</span>
            </button>
          </form>
        </section>

        {/* Recent Facebook Page Posts */}
        <section className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                أحدث منشورات الصفحة
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                عرض مباشر لآخر المنشورات والتفاعل عليها من Meta Graph API
              </p>
            </div>
            <a
              href={`https://business.facebook.com/latest/posts/published_posts?business_id=${META_BUSINESS_ID}&asset_id=${META_ASSET_ID}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline shrink-0"
            >
              <span>كل المنشورات</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>

          {data?.postsError && (
            <div className="p-3.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-900 dark:text-amber-200 leading-relaxed space-y-2.5">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                <p>{data.postsError}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={`https://business.facebook.com/latest/posts/published_posts?business_id=${META_BUSINESS_ID}&asset_id=${META_ASSET_ID}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-amber-200 dark:bg-amber-400 text-amber-950 hover:bg-amber-300 rounded-lg transition-colors"
                >
                  <span>فتح المنشورات في Meta Business Suite</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
                <a
                  href={`https://business.facebook.com/latest/settings/system_users?business_id=${META_BUSINESS_ID}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-800 hover:bg-amber-100/60 dark:hover:bg-amber-950/60 rounded-lg transition-colors"
                >
                  <span>إعدادات صلاحيات الرمز</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>
          )}

          {loading ? (
            <div className="space-y-3">
              {[1, 2, 3].map((n) => (
                <div
                  key={n}
                  className="h-24 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse"
                />
              ))}
            </div>
          ) : data?.posts && data.posts.length > 0 ? (
            <div className="space-y-3 max-h-[560px] overflow-y-auto pl-1">
              {data.posts.map((post) => {
                const isCommentsOpen = openCommentsPostId === post.id;
                const postComments = commentsByPost[post.id] || [];
                const postCommentsError = commentsErrorByPost[post.id];
                const isCommentsLoading = commentsLoadingPostId === post.id;

                return (
                  <article
                    key={post.id}
                    className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3"
                  >
                    <div className="flex gap-3">
                      {post.fullPicture && (
                        <img
                          src={post.fullPicture}
                          alt="صورة المنشور"
                          className="w-16 h-16 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                        />
                      )}
                      <div className="flex-1 min-w-0 space-y-2">
                        <p className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed line-clamp-3 whitespace-pre-line">
                          {post.message || 'منشور بدون نص'}
                        </p>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                          {post.likesCount !== null ||
                          post.commentsCount !== null ||
                          post.sharesCount !== null ? (
                            <div className="flex items-center gap-3 font-mono tabular-nums">
                              {post.likesCount !== null && (
                                <span className="inline-flex items-center gap-1">
                                  <Heart className="w-3 h-3" />
                                  {post.likesCount}
                                </span>
                              )}
                              {post.commentsCount !== null && (
                                <span className="inline-flex items-center gap-1">
                                  <MessageCircle className="w-3 h-3" />
                                  {post.commentsCount}
                                </span>
                              )}
                              {post.sharesCount !== null && (
                                <span className="inline-flex items-center gap-1">
                                  <Share2 className="w-3 h-3" />
                                  {post.sharesCount}
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-400 dark:text-slate-500">
                              منشور صفحة فيسبوك
                            </span>
                          )}

                          <div className="flex flex-wrap items-center gap-2">
                            {post.createdTime && (
                              <span>{formatArabicDate(post.createdTime)}</span>
                            )}
                            <button
                              type="button"
                              onClick={() => handleTogglePostComments(post.id)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 rounded-md transition-colors"
                            >
                              <MessageCircle className="w-3 h-3" />
                              <span>التعليقات والرد</span>
                              {isCommentsOpen ? (
                                <ChevronUp className="w-3 h-3" />
                              ) : (
                                <ChevronDown className="w-3 h-3" />
                              )}
                            </button>
                            {post.permalinkUrl && (
                              <a
                                href={post.permalinkUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:text-blue-700 dark:hover:text-blue-400 hover:underline font-medium"
                              >
                                <span>فتح</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Expandable Comments Manager Drawer */}
                    {isCommentsOpen && (
                      <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300">
                            تعليقات العملاء على هذا المنشور
                          </span>
                          <button
                            type="button"
                            onClick={() => void fetchPostComments(post.id)}
                            disabled={isCommentsLoading}
                            className="inline-flex items-center gap-1 text-[11px] text-blue-700 dark:text-blue-400 hover:underline"
                          >
                            <RefreshCw
                              className={`w-3 h-3 ${isCommentsLoading ? 'animate-spin' : ''}`}
                            />
                            <span>تحديث التعليقات</span>
                          </button>
                        </div>

                        {postCommentsError && (
                          <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                            {postCommentsError}
                          </div>
                        )}

                        {isCommentsLoading ? (
                          <div className="h-14 rounded-lg bg-slate-200/70 dark:bg-slate-800 animate-pulse" />
                        ) : postComments.length > 0 ? (
                          <div className="space-y-2.5">
                            {postComments.map((comment) => {
                              const feedback = replyFeedbackByComment[comment.id];
                              return (
                                <div
                                  key={comment.id}
                                  className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2"
                                >
                                  <div className="flex flex-wrap items-start justify-between gap-2">
                                    <div>
                                      <p className="text-xs font-bold text-slate-900 dark:text-slate-100">
                                        {comment.authorName}
                                      </p>
                                      {comment.createdTime && (
                                        <p className="text-[10px] text-slate-400 dark:text-slate-500">
                                          {formatArabicDate(comment.createdTime)}
                                        </p>
                                      )}
                                    </div>

                                    {onConvertCommentToOrder && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onConvertCommentToOrder({
                                            authorName: comment.authorName,
                                            message: comment.message,
                                            postSummary: post.message.slice(0, 80),
                                          })
                                        }
                                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-emerald-800 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 rounded-md transition-colors"
                                      >
                                        <ClipboardPlus className="w-3 h-3" />
                                        <span>تحويل لأمر شغل</span>
                                      </button>
                                    )}
                                  </div>

                                  <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                                    {comment.message || '(تعليق بدون نص)'}
                                  </p>

                                  <div className="flex items-center gap-1.5 pt-1">
                                    <input
                                      type="text"
                                      value={replyDrafts[comment.id] || ''}
                                      onChange={(e) =>
                                        setReplyDrafts((prev) => ({
                                          ...prev,
                                          [comment.id]: e.target.value,
                                        }))
                                      }
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                          e.preventDefault();
                                          void handleReplyToComment(comment);
                                        }
                                      }}
                                      placeholder="اكتب ردك على هذا التعليق..."
                                      className="flex-1 px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => void handleReplyToComment(comment)}
                                      disabled={
                                        replyingCommentId === comment.id ||
                                        !(replyDrafts[comment.id] || '').trim()
                                      }
                                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-50 rounded-md transition-colors shrink-0"
                                    >
                                      <Send className="w-3 h-3" />
                                      <span>
                                        {replyingCommentId === comment.id
                                          ? 'إرسال...'
                                          : 'رد'}
                                      </span>
                                    </button>
                                  </div>

                                  {feedback && (
                                    <p
                                      className={`text-[11px] ${
                                        feedback.type === 'success'
                                          ? 'text-emerald-700 dark:text-emerald-300'
                                          : 'text-red-600 dark:text-red-400'
                                      }`}
                                    >
                                      {feedback.text}
                                    </p>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        ) : !postCommentsError ? (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 py-2">
                            لا توجد تعليقات على هذا المنشور حتى الآن.
                          </p>
                        ) : null}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          ) : !data?.postsError ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
              لا توجد منشورات معروضة حالياً — يمكنك إدارتها مباشرة عبر بطاقة «المحتوى والمنشورات» أعلاه.
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
};
