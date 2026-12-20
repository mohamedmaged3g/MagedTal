import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  ImagePlus,
  Images,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import type { PortfolioCategory, PortfolioItem } from '../types.ts';

interface PortfolioManagerViewProps {
  items: PortfolioItem[];
  onSaveItem: (payload: {
    id?: string;
    filter: PortfolioCategory;
    title: string;
    category: string;
    formInterest: string;
    specs: string;
    details: string;
    image: string;
  }) => Promise<void>;
  onDeleteItem: (id: string) => Promise<void>;
  onResetDefaults: () => Promise<void>;
}

const FILTER_OPTIONS: { id: PortfolioCategory; label: string; defaultInterest: string }[] = [
  { id: 'kitchens', label: 'مطابخ', defaultInterest: 'مطبخ كلادينج / ألوميتال' },
  { id: 'windows', label: 'شبابيك', defaultInterest: 'شبابيك وأبواب ألومنيوم' },
  { id: 'facades', label: 'واجهات والتصنيع', defaultInterest: 'تجهيز واجهة أو شقة كاملة' },
];

async function compressImageFileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر قراءة ملف الصورة.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('ملف الصورة غير صالح.'));
      img.onload = () => {
        const maxWidth = 960;
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const targetW = Math.max(1, Math.round(img.width * scale));
        const targetH = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('تعذر معالجة الصورة في المتصفح.'));
          return;
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);
        let quality = 0.78;
        let dataUrl = canvas.toDataURL('image/jpeg', quality);
        while (dataUrl.length > 280_000 && quality > 0.35) {
          quality -= 0.12;
          dataUrl = canvas.toDataURL('image/jpeg', quality);
        }
        if (dataUrl.length > 340_000) {
          reject(new Error('حجم الصورة كبير جداً بعد الضغط، يرجى اختيار صورة أصغر.'));
          return;
        }
        resolve(dataUrl);
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export const PortfolioManagerView: React.FC<PortfolioManagerViewProps> = ({
  items,
  onSaveItem,
  onDeleteItem,
  onResetDefaults,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [filter, setFilter] = useState<PortfolioCategory>('kitchens');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('مطابخ كلادينج');
  const [formInterest, setFormInterest] = useState('مطبخ كلادينج / ألوميتال');
  const [specs, setSpecs] = useState('');
  const [details, setDetails] = useState('');
  const [image, setImage] = useState('');
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const openCreateForm = () => {
    setEditingId(null);
    setFilter('kitchens');
    setTitle('');
    setCategory('مطابخ كلادينج');
    setFormInterest('مطبخ كلادينج / ألوميتال');
    setSpecs('');
    setDetails('');
    setImage('');
    setError(null);
    setSuccessMsg(null);
    setFormOpen(true);
  };

  const openEditForm = (item: PortfolioItem) => {
    setEditingId(item.id);
    setFilter(item.filter);
    setTitle(item.title);
    setCategory(item.category);
    setFormInterest(item.formInterest);
    setSpecs(item.specs);
    setDetails(item.details);
    setImage(item.image);
    setError(null);
    setSuccessMsg(null);
    setFormOpen(true);
  };

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('يرجى اختيار ملف صورة (JPG / PNG / WebP).');
      return;
    }
    setError(null);
    try {
      const compressed = await compressImageFileToDataUrl(file);
      setImage(compressed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل الصورة.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    if (!title.trim() || !category.trim() || !image.trim()) {
      setError('يرجى إدخال عنوان المشروع والتصنيف ورفع صورة أو إدخال رابطها.');
      return;
    }
    setSaving(true);
    try {
      await onSaveItem({
        ...(editingId ? { id: editingId } : {}),
        filter,
        title: title.trim(),
        category: category.trim(),
        formInterest: formInterest.trim() || category.trim(),
        specs: specs.trim() || 'تنفيذ ورشة ماجدتال بخامات معتمدة',
        details: details.trim() || title.trim(),
        image: image.trim(),
      });
      setFormOpen(false);
      setEditingId(null);
      setSuccessMsg(
        editingId
          ? 'تم تحديث العمل بنجاح وظهر التعديل في معرض الموقع الرئيسي.'
          : 'تمت إضافة المشروع بنجاح وظهر فوراً في معرض أعمال الموقع الرئيسي.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ المشروع.');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setResetting(true);
    setError(null);
    setSuccessMsg(null);
    try {
      await onResetDefaults();
      setSuccessMsg('تمت استعادة نماذج المعرض الافتراضية بنجاح.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر استعادة المعرض الافتراضي.');
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-900 flex items-center justify-center text-blue-700 dark:text-blue-400 shrink-0">
            <Images className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              إدارة معرض الأعمال (الموقع الرئيسي)
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              أضف صور مشاريعك الحقيقية (مطابخ، شبابيك ألومنيوم وUPVC، واجهات) لتظهر تلقائياً في صفحة أعمالنا بالموقع.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleReset()}
            disabled={resetting}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 rounded-lg transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>استعادة الافتراضي</span>
          </button>

          <button
            type="button"
            onClick={openCreateForm}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 rounded-lg transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>إضافة مشروع جديد</span>
          </button>
        </div>
      </div>

      {successMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {error && !formOpen && (
        <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Add / Edit Form Panel */}
      {formOpen && (
        <form
          onSubmit={handleSubmit}
          className="bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-900 rounded-xl p-5 space-y-4 shadow-sm"
        >
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              {editingId ? 'تعديل مشروع في المعرض' : 'إضافة مشروع جديد للمعرض'}
            </h2>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white rounded-md"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            <div className="md:col-span-5 space-y-3">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                صورة المشروع
              </label>

              <div className="aspect-[4/3] rounded-lg border-2 border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 overflow-hidden flex items-center justify-center relative">
                {image ? (
                  <img
                    src={image}
                    alt={title || 'معاينة المشروع'}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="text-center p-4 text-slate-400">
                    <ImagePlus className="w-8 h-8 mx-auto mb-2 opacity-60" />
                    <p className="text-xs">ارفع صورة من جهازك أو أدخل رابط صورة</p>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleFilePick}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 rounded-lg transition-colors"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  <span>رفع صورة من الجهاز</span>
                </button>
                {image && (
                  <button
                    type="button"
                    onClick={() => setImage('')}
                    className="px-2.5 py-2 text-xs text-red-600 dark:text-red-400 hover:underline"
                  >
                    إزالة الصورة
                  </button>
                )}
              </div>

              <div>
                <label
                  htmlFor="portfolio-image-url"
                  className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1"
                >
                  أو رابط صورة مباشر (https://...) — يُحفظ سحابياً على Firebase تلقائياً
                </label>
                <input
                  id="portfolio-image-url"
                  type="text"
                  dir="ltr"
                  value={image.startsWith('data:') ? '' : image}
                  onChange={(e) => setImage(e.target.value)}
                  placeholder="https://..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>

            <div className="md:col-span-7 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="portfolio-title"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    عنوان المشروع *
                  </label>
                  <input
                    id="portfolio-title"
                    type="text"
                    required
                    maxLength={140}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="مثال: مطبخ خشمونيوم بيج في التجمع الخامس"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div>
                  <label
                    htmlFor="portfolio-filter"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    القسم في الفلتر *
                  </label>
                  <select
                    id="portfolio-filter"
                    value={filter}
                    onChange={(e) => {
                      const nextFilter = e.target.value as PortfolioCategory;
                      setFilter(nextFilter);
                      const opt = FILTER_OPTIONS.find((f) => f.id === nextFilter);
                      if (opt && !editingId) {
                        setFormInterest(opt.defaultInterest);
                      }
                    }}
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    {FILTER_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="portfolio-category"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    اسم القطاع / التصنيف *
                  </label>
                  <input
                    id="portfolio-category"
                    type="text"
                    required
                    maxLength={80}
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    placeholder="مثال: شبابيك UPVC وينتك / مطابخ كلادينج"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div>
                  <label
                    htmlFor="portfolio-specs"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    ملخص المواصفات (سطر واحد)
                  </label>
                  <input
                    id="portfolio-specs"
                    type="text"
                    maxLength={200}
                    value={specs}
                    onChange={(e) => setSpecs(e.target.value)}
                    placeholder="زجاج دبل 24 مم · عزل صوت · إكسسوار تركي"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="portfolio-details"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  تفاصيل التنفيذ (تظهر عند تكبير الصورة للعميل)
                </label>
                <textarea
                  id="portfolio-details"
                  rows={3}
                  maxLength={600}
                  value={details}
                  onChange={(e) => setDetails(e.target.value)}
                  placeholder="صف الخامات واللون ونوع الزجاج والإكسسوارات المستخدمة في هذا المشروع..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600 resize-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-50 rounded-lg transition-colors"
                >
                  {saving ? 'جاري الحفظ...' : editingId ? 'حفظ التعديلات' : 'نشر في المعرض'}
                </button>
              </div>
            </div>
          </div>
        </form>
      )}

      {/* Current Portfolio Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
        {items.map((item) => (
          <article
            key={item.id}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col"
          >
            <div className="aspect-[4/3] bg-slate-100 dark:bg-slate-800 overflow-hidden relative">
              <img
                src={item.image}
                alt={item.alt}
                className="w-full h-full object-cover"
              />
              <span className="absolute top-2 right-2 px-2 py-0.5 text-[11px] font-semibold bg-slate-900/80 text-white rounded-md">
                {FILTER_OPTIONS.find((f) => f.id === item.filter)?.label || item.filter}
              </span>
            </div>
            <div className="p-4 flex-1 flex flex-col justify-between gap-3">
              <div>
                <p className="text-[11px] font-mono text-blue-700 dark:text-blue-400">
                  {item.category}
                </p>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5 leading-snug">
                  {item.title}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 line-clamp-2">
                  {item.specs}
                </p>
              </div>

              <div className="flex items-center justify-end gap-1.5 pt-2.5 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => openEditForm(item)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md transition-colors"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>تعديل</span>
                </button>
                <button
                  type="button"
                  onClick={() => void onDeleteItem(item.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 hover:bg-red-100 dark:hover:bg-red-950/70 rounded-md transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>حذف</span>
                </button>
              </div>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
};
