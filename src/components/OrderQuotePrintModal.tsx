import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  FileText,
  MessageCircle,
  Printer,
  X,
} from 'lucide-react';
import {
  FACEBOOK_PAGE_URL,
  ORDER_STAGES,
  getProfileTypeLabel,
} from '../data/tools.ts';
import type { WorkshopOrder } from '../types.ts';

interface OrderQuotePrintModalProps {
  order: WorkshopOrder | null;
  onClose: () => void;
}

type DocumentType = 'quote' | 'receipt';

function normalizeWhatsAppPhone(phone: string): string | null {
  const digits = phone.replace(/[^\d]/g, '');
  if (!digits) return null;
  if (digits.startsWith('00')) return digits.slice(2);
  if (digits.startsWith('20') && digits.length >= 11) return digits;
  if (digits.startsWith('0') && digits.length === 11) return `2${digits}`;
  if (digits.length >= 10) return digits;
  return null;
}

export const OrderQuotePrintModal: React.FC<OrderQuotePrintModalProps> = ({
  order,
  onClose,
}) => {
  const [docType, setDocType] = useState<DocumentType>('quote');
  const [warrantyNote, setWarrantyNote] = useState(
    'يشمل السعر الخامات الأصلية والإكسسوارات المعتمدة والتركيب بالموقع، مع ضمان صيانة ومتابعة ما بعد التسليم.'
  );
  const [validityDays, setValidityDays] = useState(15);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!order) return;
    setDocType(order.paidDeposit > 0 ? 'receipt' : 'quote');
    setCopied(false);
  }, [order]);

  useEffect(() => {
    return () => {
      document.body.classList.remove('printing-quote-sheet');
    };
  }, []);

  if (!order) return null;

  const remaining = Math.max(0, (order.totalCost || 0) - (order.paidDeposit || 0));
  const stageLabel =
    ORDER_STAGES.find((s) => s.id === order.stage)?.label || order.stage;
  const profileLabel = getProfileTypeLabel(order.profileType);
  const issueDate = new Intl.DateTimeFormat('ar-EG', {
    dateStyle: 'long',
  }).format(new Date());

  const documentTitle =
    docType === 'receipt'
      ? 'إيصال استلام عربون وفاتورة أمر شغل'
      : 'عرض سعر ومقايسة فنية رسمية';

  const summaryText = [
    `ورشة ماجدتال للألومنيوم وUPVC والمطابخ`,
    `${documentTitle}`,
    `رقم الأمر: ${order.code}`,
    `التاريخ: ${issueDate}`,
    `العميل: ${order.clientName}`,
    order.clientPhone ? `الهاتف: ${order.clientPhone}` : null,
    `المشروع: ${order.projectType}`,
    `القطاع: ${profileLabel}${order.profileSystem ? ` — ${order.profileSystem}` : ''}`,
    order.dimensionsNote ? `المقاسات والملاحظات: ${order.dimensionsNote}` : null,
    `الإجمالي: ${order.totalCost.toLocaleString('en-US')} ج.م`,
    `المدفوع / العربون: ${order.paidDeposit.toLocaleString('en-US')} ج.م`,
    `المتبقي عند التسليم: ${remaining.toLocaleString('en-US')} ج.م`,
    `المرحلة الحالية: ${stageLabel}`,
    warrantyNote ? `ملاحظات الضمان: ${warrantyNote}` : null,
  ]
    .filter(Boolean)
    .join('\n');

  const waPhone = normalizeWhatsAppPhone(order.clientPhone || '');
  const whatsappUrl = waPhone
    ? `https://wa.me/${waPhone}?text=${encodeURIComponent(summaryText)}`
    : `https://wa.me/?text=${encodeURIComponent(summaryText)}`;

  const handlePrintPdf = () => {
    document.body.classList.add('printing-quote-sheet');
    window.print();
    setTimeout(() => {
      document.body.classList.remove('printing-quote-sheet');
    }, 300);
  };

  const handleCopySummary = async () => {
    try {
      await navigator.clipboard.writeText(summaryText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 dark:bg-black/75 backdrop-blur-xs overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quote-print-modal-title"
    >
      <div className="w-full max-w-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl overflow-hidden my-auto max-h-[94vh] flex flex-col">
        {/* Top Modal Controls (hidden during print) */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 shrink-0">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-blue-700 dark:text-blue-400" />
            <h2
              id="quote-print-modal-title"
              className="text-sm font-bold text-slate-900 dark:text-slate-100"
            >
              إصدار عرض سعر / فاتورة PDF — {order.code}
            </h2>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex p-0.5 bg-slate-200 dark:bg-slate-800 rounded-lg text-xs">
              <button
                type="button"
                onClick={() => setDocType('quote')}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                  docType === 'quote'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                عرض سعر
              </button>
              <button
                type="button"
                onClick={() => setDocType('receipt')}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                  docType === 'receipt'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                إيصال عربون / فاتورة
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white rounded-md"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Preview & Editable Print Options */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 bg-slate-100 dark:bg-slate-950/60">
          {/* Quick Options Strip */}
          <div className="no-print grid grid-cols-1 sm:grid-cols-12 gap-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
            <div className="sm:col-span-9">
              <label
                htmlFor="quote-warranty-note"
                className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
              >
                شروط الضمان والتسليم (تظهر في المستند المطبوع)
              </label>
              <input
                id="quote-warranty-note"
                type="text"
                value={warrantyNote}
                onChange={(e) => setWarrantyNote(e.target.value)}
                className="w-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div className="sm:col-span-3">
              <label
                htmlFor="quote-validity-days"
                className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
              >
                صلاحية العرض (أيام)
              </label>
              <input
                id="quote-validity-days"
                type="number"
                min={1}
                max={90}
                value={validityDays}
                onChange={(e) =>
                  setValidityDays(Math.max(1, Number(e.target.value) || 15))
                }
                className="w-full px-3 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          {/* Printable Branded A4 Sheet */}
          <div
            dir="rtl"
            className="magedtal-print-sheet bg-white text-slate-900 border border-slate-200 rounded-xl p-6 sm:p-8 shadow-sm space-y-6"
          >
            {/* Brand Header */}
            <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b-2 border-slate-900">
              <div className="flex items-center gap-3.5">
                <img
                  src="/assets/aistudio/image_3de2cff6.png"
                  alt="شعار ماجدتال"
                  className="w-16 h-16 rounded-xl object-contain border border-slate-200 p-1 bg-white shrink-0"
                />
                <div>
                  <h3 className="text-xl font-bold text-slate-900">
                    ورشة ماجدتال للألومنيوم وUPVC والمطابخ
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    تصميم ثلاثي الأبعاد 3D · تخصيم هندسي · تصنيع وتركيب احترافي
                  </p>
                  <p className="text-[11px] font-mono text-slate-500 mt-1" dir="ltr">
                    maged-tal.vercel.app
                  </p>
                </div>
              </div>

              <div className="text-left sm:text-left space-y-1">
                <span className="inline-block px-3 py-1 text-xs font-bold bg-slate-900 text-white rounded-md">
                  {documentTitle}
                </span>
                <p className="text-xs font-mono font-bold text-slate-800 pt-1">
                  رقم المرجع: {order.code}
                </p>
                <p className="text-xs text-slate-600">التاريخ: {issueDate}</p>
              </div>
            </div>

            {/* Client & Project Info Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
                <p className="text-[11px] font-bold text-slate-500 uppercase">
                  بيانات العميل
                </p>
                <p className="text-sm font-bold text-slate-900">
                  {order.clientName}
                </p>
                <p className="text-xs text-slate-700 font-mono tabular-nums">
                  الهاتف: {order.clientPhone || 'غير مسجل'}
                </p>
                <p className="text-xs text-slate-600">
                  مصدر الطلب:{' '}
                  {order.source === 'facebook'
                    ? 'صفحة فيسبوك'
                    : order.source === 'shop'
                    ? 'زيارة المعرض / المحل'
                    : 'طلب مباشر'}
                </p>
              </div>

              <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
                <p className="text-[11px] font-bold text-slate-500 uppercase">
                  المواصفات الفنية
                </p>
                <p className="text-sm font-bold text-slate-900">
                  {order.projectType}
                </p>
                <p className="text-xs text-slate-700">
                  نوع القطاع: <strong>{profileLabel}</strong>
                  {order.profileSystem ? ` — ${order.profileSystem}` : ''}
                </p>
                <p className="text-xs text-slate-600">
                  المرحلة الحالية: <strong>{stageLabel}</strong>
                </p>
              </div>
            </div>

            {/* Dimensions & Technical Notes */}
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-900 text-white text-xs font-bold">
                تفاصيل الأعمال والمقاسات المعتمدة
              </div>
              <div className="p-4 text-xs text-slate-800 leading-relaxed whitespace-pre-line min-h-[72px]">
                {order.dimensionsNote ||
                  'تُعتمد المقاسات النهائية بناءً على المعاينة الهندسية في الموقع وقائمة التخصيم.'}
              </div>
            </div>

            {/* Financial Summary Table */}
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <table className="w-full text-right border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100 text-slate-700 border-b border-slate-200">
                    <th className="py-2.5 px-4 font-bold">البيان المالي</th>
                    <th className="py-2.5 px-4 font-bold text-left">القيمة (ج.م)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  <tr>
                    <td className="py-3 px-4 font-medium text-slate-800">
                      إجمالي قيمة التنفيذ والتركيب ({order.projectType})
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums font-bold text-slate-900 text-left">
                      {order.totalCost.toLocaleString('en-US')} ج.م
                    </td>
                  </tr>
                  <tr>
                    <td className="py-3 px-4 font-medium text-emerald-800">
                      العربون / الدفعة المسددة
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums font-bold text-emerald-700 text-left">
                      {order.paidDeposit.toLocaleString('en-US')} ج.م
                    </td>
                  </tr>
                  <tr className="bg-slate-50">
                    <td className="py-3.5 px-4 font-bold text-slate-900 text-sm">
                      المتبقي المستحق عند التسليم
                    </td>
                    <td className="py-3.5 px-4 font-mono tabular-nums font-bold text-blue-800 text-sm text-left">
                      {remaining.toLocaleString('en-US')} ج.م
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Terms & Signature Footer */}
            <div className="pt-2 space-y-4">
              {warrantyNote && (
                <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 leading-relaxed">
                  <strong className="text-slate-900">شروط التنفيذ والضمان: </strong>
                  {warrantyNote}
                  {docType === 'quote' && (
                    <span>
                      {' '}
                      (يسري عرض السعر لمدة {validityDays} يوماً من تاريخ الإصدار).
                    </span>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-6 pt-4 border-t border-slate-200 text-xs text-slate-600">
                <div>
                  <p className="font-bold text-slate-900 mb-6">
                    توقيع وختم ورشة ماجدتال
                  </p>
                  <div className="border-b border-dashed border-slate-400 w-44" />
                </div>
                <div>
                  <p className="font-bold text-slate-900 mb-6">
                    توقيع العميل بالموافقة والاستلام
                  </p>
                  <div className="border-b border-dashed border-slate-400 w-44" />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Action Bar (hidden during print) */}
        <div className="no-print flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-800 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-900 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 rounded-lg transition-colors"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>إرسال للعميل على واتساب</span>
            </a>

            <button
              type="button"
              onClick={() => void handleCopySummary()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  <span>تم النسخ لماسنجر / واتساب</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>نسخ الملخص</span>
                </>
              )}
            </button>

            <a
              href={FACEBOOK_PAGE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="hidden sm:inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 px-2"
            >
              صفحة فيسبوك
            </a>
          </div>

          <button
            type="button"
            onClick={handlePrintPdf}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 rounded-lg transition-colors"
          >
            <Printer className="w-4 h-4" />
            <span>طباعة / حفظ كـ PDF</span>
          </button>
        </div>
      </div>
    </div>
  );
};
