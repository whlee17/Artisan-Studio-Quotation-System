import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Coins,
  Download,
  FileSpreadsheet,
  Filter,
  HardHat,
  Search,
  ShieldCheck,
  Table,
  X,
} from 'lucide-react';
import {
  DOrder,
  EngineeringTeam,
  Quotation,
  QuotationStatus,
  UserAccount,
} from '../types';
import {
  AuditExportDeps,
  AuditExportMainFinancials,
  AuditExportOptions,
  AuditExportVOFinancials,
  POST_SIGNED_STATUSES,
  buildAuditReportData,
  exportAOrderAuditExcel,
} from '../lib/aOrderAuditExport';

interface AOrderAuditExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  quotations: Quotation[];
  dOrders: DOrder[];
  accountsList: UserAccount[];
  engineeringTeams: EngineeringTeam[];
  publicHolidaysMap: Record<string, string>;
  currentUserDisplayName?: string;
  getQuoteFinancials: (q: Quotation) => AuditExportMainFinancials;
  getCombinedVOFinancials: (q: Quotation) => AuditExportVOFinancials;
  migrateQuotation: (q: Quotation) => Quotation;
  checkStageOverdue: (q: Quotation, idx: number) => { isOverdue: boolean; dueDate?: string };
  getStagePaymentDate: (stage: unknown) => string;
  getStatusLabel: (status: QuotationStatus) => string;
  onExportSuccess?: (filename: string, count: number) => void;
  onExportError?: (msg: string) => void;
}

const STATUS_BADGE_MAP: Record<QuotationStatus, string> = {
  pending: 'bg-slate-100 text-slate-700 border-slate-200',
  quoted: 'bg-amber-100 text-amber-800 border-amber-200',
  signed: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  constructing: 'bg-blue-100 text-blue-800 border-blue-200',
  finished: 'bg-indigo-100 text-indigo-800 border-indigo-200',
  completed: 'bg-purple-100 text-purple-800 border-purple-200',
  cancelled: 'bg-rose-100 text-rose-800 border-rose-200',
};

export const AOrderAuditExportModal: React.FC<AOrderAuditExportModalProps> = ({
  isOpen,
  onClose,
  quotations,
  dOrders,
  accountsList,
  engineeringTeams,
  publicHolidaysMap,
  currentUserDisplayName,
  getQuoteFinancials,
  getCombinedVOFinancials,
  migrateQuotation,
  checkStageOverdue,
  getStagePaymentDate,
  getStatusLabel,
  onExportSuccess,
  onExportError,
}) => {
  const [selectedStatuses, setSelectedStatuses] = useState<QuotationStatus[]>([
    ...POST_SIGNED_STATUSES,
  ]);
  const [onlyANumber, setOnlyANumber] = useState<boolean>(false);
  const [includeArchived, setIncludeArchived] = useState<boolean>(true);
  const [includeVO, setIncludeVO] = useState<boolean>(true);
  const [includeHorizontalSheet, setIncludeHorizontalSheet] = useState<boolean>(true);
  const [enableAutoFilter, setEnableAutoFilter] = useState<boolean>(true);
  const [previewTab, setPreviewTab] = useState<'contracts' | 'stages' | 'engineering'>('contracts');
  const [previewQuery, setPreviewQuery] = useState<string>('');
  const [isExporting, setIsExporting] = useState<boolean>(false);

  const options: AuditExportOptions = useMemo(
    () => ({
      statuses: selectedStatuses,
      onlyANumber,
      includeArchived,
      includeVO,
      includeHorizontalSheet,
      enableAutoFilter,
      exportedBy: currentUserDisplayName || '',
    }),
    [
      selectedStatuses,
      onlyANumber,
      includeArchived,
      includeVO,
      includeHorizontalSheet,
      enableAutoFilter,
      currentUserDisplayName,
    ]
  );

  const deps: AuditExportDeps = useMemo(
    () => ({
      quotations,
      dOrders,
      accountsList,
      engineeringTeams,
      publicHolidaysMap,
      getQuoteFinancials,
      getCombinedVOFinancials,
      migrateQuotation,
      checkStageOverdue,
      getStagePaymentDate,
      getStatusLabel,
    }),
    [
      quotations,
      dOrders,
      accountsList,
      engineeringTeams,
      publicHolidaysMap,
      getQuoteFinancials,
      getCombinedVOFinancials,
      migrateQuotation,
      checkStageOverdue,
      getStagePaymentDate,
      getStatusLabel,
    ]
  );

  const summary = useMemo(() => {
    if (!isOpen) return null;
    return buildAuditReportData(deps, options);
  }, [isOpen, deps, options]);

  const filteredRecords = useMemo(() => {
    if (!summary) return [];
    const q = previewQuery.trim().toLowerCase();
    if (!q) return summary.records;
    return summary.records.filter(
      (r) =>
        r.orderNo.toLowerCase().includes(q) ||
        r.systemId.toLowerCase().includes(q) ||
        (r.migrated.customerName || '').toLowerCase().includes(q) ||
        (r.migrated.address || '').toLowerCase().includes(q) ||
        r.assignedName.toLowerCase().includes(q)
    );
  }, [summary, previewQuery]);

  const filteredStageRows = useMemo(() => {
    return filteredRecords.flatMap((r) => r.stageRows);
  }, [filteredRecords]);

  if (!isOpen || !summary) return null;

  const toggleStatus = (status: QuotationStatus) => {
    setSelectedStatuses((prev) =>
      prev.includes(status)
        ? prev.filter((s) => s !== status)
        : [...prev, status]
    );
  };

  const handleDownloadExcel = () => {
    if (summary.totalContracts === 0) {
      onExportError?.('目前篩選條件下沒有符合的 A單合約記錄，請調整篩選條件後再試。');
      return;
    }
    setIsExporting(true);
    try {
      const filename = exportAOrderAuditExcel(summary, options, getStatusLabel);
      onExportSuccess?.(filename, summary.totalContracts);
    } catch (err) {
      console.error('A-Order audit export error:', err);
      onExportError?.('匯出 Excel 審計報告時發生錯誤！');
    } finally {
      setIsExporting(false);
    }
  };

  const formatHKD = (n: number) =>
    `HK$${(Number(n) || 0).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4 animate-fade-in"
      onClick={onClose}
    >
      <div
        className="bg-white w-full max-w-[1220px] max-h-[94vh] rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden text-left"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between gap-3 shrink-0 border-b border-slate-800">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-black text-white flex items-center gap-2 truncate">
                <span>A單會計 Audit 審計報告匯出 (Excel .xlsx)</span>
                <span className="hidden sm:inline-flex px-2 py-0.5 text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 rounded-md">
                  多工作表可篩選排序
                </span>
              </h3>
              <p className="text-[11px] text-slate-300 truncate">
                完整涵蓋所有已簽約之後階段（已簽約、施工中、施工完成、完工結清），含單號、總銀碼、每期收款明細及工程進度
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors cursor-pointer shrink-0"
            title="關閉視窗"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scope & Options Bar */}
        <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 space-y-3 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Status checkboxes */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-black text-slate-600 flex items-center gap-1">
                <Filter className="w-3.5 h-3.5 text-amber-600" />
                <span>納入合約階段：</span>
              </span>
              {POST_SIGNED_STATUSES.map((st) => {
                const checked = selectedStatuses.includes(st);
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => toggleStatus(st)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 ${
                      checked
                        ? `${STATUS_BADGE_MAP[st]} shadow-3xs`
                        : 'bg-white text-slate-400 border-slate-200 hover:text-slate-600'
                    }`}
                  >
                    <span
                      className={`w-3.5 h-3.5 rounded flex items-center justify-center text-[10px] font-black border ${
                        checked
                          ? 'bg-slate-800 text-white border-slate-800'
                          : 'bg-white border-slate-300 text-transparent'
                      }`}
                    >
                      ✓
                    </span>
                    <span>{getStatusLabel(st)}</span>
                  </button>
                );
              })}
              {selectedStatuses.length < POST_SIGNED_STATUSES.length && (
                <button
                  type="button"
                  onClick={() => setSelectedStatuses([...POST_SIGNED_STATUSES])}
                  className="text-[11px] font-extrabold text-amber-700 hover:underline cursor-pointer ml-1"
                >
                  全選已簽約後所有步驟
                </button>
              )}
            </div>

            {/* Order number scope toggle */}
            <div className="inline-flex bg-white p-0.5 rounded-lg border border-slate-200 text-xs font-bold">
              <button
                type="button"
                onClick={() => setOnlyANumber(false)}
                className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                  !onlyANumber
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                全部已簽約合約
              </button>
              <button
                type="button"
                onClick={() => setOnlyANumber(true)}
                className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                  onlyANumber
                    ? 'bg-amber-600 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                僅限單號含「A」
              </button>
            </div>
          </div>

          {/* Second row: Accounting switches & Search */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-200/70">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs font-bold text-slate-700">
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeArchived}
                  onChange={(e) => setIncludeArchived(e.target.checked)}
                  className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                />
                <span>包含已封存合約</span>
              </label>

              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeVO}
                  onChange={(e) => setIncludeVO(e.target.checked)}
                  className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                />
                <span>包含後加工程 (VO)</span>
              </label>

              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeHorizontalSheet}
                  onChange={(e) => setIncludeHorizontalSheet(e.target.checked)}
                  className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                />
                <span>附帶每期銀碼橫向對照表</span>
              </label>

              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={enableAutoFilter}
                  onChange={(e) => setEnableAutoFilter(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                <span>自動開啟 Excel 篩選器 (AutoFilter)</span>
              </label>
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={previewQuery}
                onChange={(e) => setPreviewQuery(e.target.value)}
                placeholder="預覽搜尋單號 / 客戶 / 地址..."
                className="w-full pl-8 pr-7 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-amber-500 font-medium"
              />
              {previewQuery && (
                <button
                  type="button"
                  onClick={() => setPreviewQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* KPI Summary Strip */}
        <div className="px-5 py-3 bg-white border-b border-slate-200 grid grid-cols-2 lg:grid-cols-5 gap-2.5 shrink-0">
          <div className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200/80">
            <div className="text-[10px] font-bold text-slate-500">納入 A單總數</div>
            <div className="text-base font-black text-slate-900 font-mono">
              {summary.totalContracts} <span className="text-xs font-bold text-slate-500">份</span>
            </div>
          </div>

          <div className="px-3 py-2 rounded-xl bg-amber-50/60 border border-amber-200/80">
            <div className="text-[10px] font-bold text-amber-700">合約總銀碼 (含後加)</div>
            <div className="text-base font-black text-amber-900 font-mono truncate" title={formatHKD(summary.totalCombinedGrandTotal)}>
              {formatHKD(summary.totalCombinedGrandTotal)}
            </div>
          </div>

          <div className="px-3 py-2 rounded-xl bg-emerald-50/70 border border-emerald-200/80">
            <div className="text-[10px] font-bold text-emerald-700 flex items-center justify-between">
              <span>累計已實收 (含訂金)</span>
              <span className="font-mono">{summary.overallCollectionRate}%</span>
            </div>
            <div className="text-base font-black text-emerald-800 font-mono truncate" title={formatHKD(summary.totalCollected)}>
              {formatHKD(summary.totalCollected)}
            </div>
          </div>

          <div className="px-3 py-2 rounded-xl bg-rose-50/60 border border-rose-200/80">
            <div className="text-[10px] font-bold text-rose-700">尚欠未收尾款</div>
            <div className="text-base font-black text-rose-700 font-mono truncate" title={formatHKD(summary.totalUncollected)}>
              {formatHKD(summary.totalUncollected)}
            </div>
          </div>

          <div className="col-span-2 lg:col-span-1 px-3 py-2 rounded-xl bg-indigo-50/60 border border-indigo-200/80">
            <div className="text-[10px] font-bold text-indigo-700">收款期數 / 平均工程進度</div>
            <div className="text-sm font-black text-indigo-900 font-mono flex items-center justify-between mt-0.5">
              <span>
                {summary.paidStagesCount}/{summary.totalStagesCount} 期
                {summary.overdueStagesCount > 0 && (
                  <span className="ml-1 text-[10px] text-rose-600">({summary.overdueStagesCount}逾期)</span>
                )}
              </span>
              <span className="text-indigo-700">{summary.avgEngineeringProgress}%</span>
            </div>
          </div>
        </div>

        {/* Preview Worksheet Tabs */}
        <div className="px-5 pt-2.5 bg-slate-50/70 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5 overflow-x-auto">
            <button
              type="button"
              onClick={() => setPreviewTab('contracts')}
              className={`px-3 py-2 text-xs font-extrabold border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 shrink-0 ${
                previewTab === 'contracts'
                  ? 'border-amber-600 text-amber-700 bg-white rounded-t-lg'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Table className="w-3.5 h-3.5" />
              <span>1. A單合約總表 ({filteredRecords.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setPreviewTab('stages')}
              className={`px-3 py-2 text-xs font-extrabold border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 shrink-0 ${
                previewTab === 'stages'
                  ? 'border-emerald-600 text-emerald-700 bg-white rounded-t-lg'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Coins className="w-3.5 h-3.5" />
              <span>2. 每期收款明細 Audit ({filteredStageRows.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setPreviewTab('engineering')}
              className={`px-3 py-2 text-xs font-extrabold border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 shrink-0 ${
                previewTab === 'engineering'
                  ? 'border-indigo-600 text-indigo-700 bg-white rounded-t-lg'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <HardHat className="w-3.5 h-3.5" />
              <span>3. 工程進度明細 ({filteredRecords.length})</span>
            </button>
          </div>
          <span className="hidden md:inline text-[11px] text-slate-400 font-bold pb-1.5">
            Excel 內所有金額均為純數字格式，可直接 SUM / 排序 / 樞紐分析
          </span>
        </div>

        {/* Scrollable Preview Table */}
        <div className="flex-1 overflow-auto bg-white">
          {filteredRecords.length === 0 ? (
            <div className="py-16 text-center text-slate-400 space-y-2">
              <ShieldCheck className="w-10 h-10 mx-auto text-slate-300" />
              <p className="text-sm font-bold text-slate-600">沒有符合條件的 A單合約記錄</p>
              <p className="text-xs">請嘗試勾選更多合約狀態或關閉「僅限單號含 A」篩選。</p>
            </div>
          ) : previewTab === 'contracts' ? (
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-100 text-slate-600 font-bold sticky top-0 z-10 border-b border-slate-200">
                <tr>
                  <th className="p-2.5 whitespace-nowrap">A單 / 單號</th>
                  <th className="p-2.5 whitespace-nowrap">狀態</th>
                  <th className="p-2.5 whitespace-nowrap">客戶 / 地址</th>
                  <th className="p-2.5 text-right whitespace-nowrap">總銀碼(含VO)</th>
                  <th className="p-2.5 text-right whitespace-nowrap">累計已實收</th>
                  <th className="p-2.5 text-right whitespace-nowrap">尚欠尾款</th>
                  <th className="p-2.5 text-center whitespace-nowrap">收款期數</th>
                  <th className="p-2.5 min-w-[260px]">每期銀碼及收款詳情</th>
                  <th className="p-2.5 whitespace-nowrap min-w-[160px]">工程進度</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRecords.map((rec) => (
                  <tr key={rec.systemId} className="hover:bg-slate-50/80 align-top">
                    <td className="p-2.5 whitespace-nowrap">
                      <div className="font-mono font-black text-slate-900">{rec.orderNo}</div>
                      {rec.orderNo !== rec.systemId && (
                        <div className="text-[10px] text-slate-400 font-mono">{rec.systemId}</div>
                      )}
                      {rec.linkedDOrderNo && (
                        <div className="text-[10px] text-indigo-600 font-bold">D單: {rec.linkedDOrderNo}</div>
                      )}
                    </td>
                    <td className="p-2.5 whitespace-nowrap">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-black border ${
                          STATUS_BADGE_MAP[rec.migrated.status]
                        }`}
                      >
                        {rec.statusLabel}
                      </span>
                      {rec.migrated.isArchived && (
                        <span className="block mt-1 text-[10px] text-purple-700 font-bold">已封存</span>
                      )}
                    </td>
                    <td className="p-2.5 max-w-[200px]">
                      <div className="font-bold text-slate-800 truncate">{rec.migrated.customerName || '-'}</div>
                      <div className="text-[11px] text-slate-500 truncate" title={rec.migrated.address}>
                        {rec.migrated.address || '無地址'}
                      </div>
                    </td>
                    <td className="p-2.5 text-right font-mono font-black text-slate-900 whitespace-nowrap">
                      {formatHKD(rec.combinedGrandTotal)}
                      {rec.voTotal > 0 && (
                        <div className="text-[10px] text-amber-600 font-bold">
                          含VO {formatHKD(rec.voTotal)}
                        </div>
                      )}
                    </td>
                    <td className="p-2.5 text-right font-mono font-black text-emerald-700 whitespace-nowrap">
                      {formatHKD(rec.combinedCollected)}
                      <div className="text-[10px] text-emerald-600 font-bold">{rec.collectionRate}%</div>
                    </td>
                    <td className="p-2.5 text-right font-mono font-bold text-rose-600 whitespace-nowrap">
                      {formatHKD(rec.combinedUncollected)}
                    </td>
                    <td className="p-2.5 text-center font-mono whitespace-nowrap">
                      <span className="font-black text-slate-800">
                        {rec.paidStagesCount}/{rec.totalStagesCount}
                      </span>
                      {rec.overdueStagesCount > 0 && (
                        <span className="block text-[10px] text-rose-600 font-bold">
                          {rec.overdueStagesCount} 期逾期
                        </span>
                      )}
                    </td>
                    <td className="p-2.5 text-[11px] text-slate-600 leading-relaxed max-w-[340px]">
                      {rec.stagesSummaryText || '-'}
                    </td>
                    <td className="p-2.5">
                      <div className="flex items-center gap-1.5">
                        <div className="w-16 bg-slate-100 h-1.5 rounded-full overflow-hidden shrink-0">
                          <div
                            className="bg-indigo-600 h-full rounded-full"
                            style={{ width: `${rec.engineeringProgressPercent}%` }}
                          />
                        </div>
                        <span className="font-mono font-black text-indigo-700">
                          {rec.engineeringProgressPercent}%
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-500 mt-0.5">{rec.engineeringStatusText}</div>
                      <div className="text-[10px] text-slate-400 truncate max-w-[180px]" title={rec.currentStepText}>
                        {rec.currentStepText}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : previewTab === 'stages' ? (
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-100 text-slate-600 font-bold sticky top-0 z-10 border-b border-slate-200">
                <tr>
                  <th className="p-2.5 whitespace-nowrap">A單 / 單號</th>
                  <th className="p-2.5 whitespace-nowrap">客戶</th>
                  <th className="p-2.5 whitespace-nowrap">來源</th>
                  <th className="p-2.5 whitespace-nowrap">期數名稱</th>
                  <th className="p-2.5 text-right whitespace-nowrap">原本銀碼</th>
                  <th className="p-2.5 text-right whitespace-nowrap">應收銀碼</th>
                  <th className="p-2.5 text-center whitespace-nowrap">收款狀態</th>
                  <th className="p-2.5 text-right whitespace-nowrap">實收金額</th>
                  <th className="p-2.5 text-right whitespace-nowrap">未收金額</th>
                  <th className="p-2.5 whitespace-nowrap">收款日 / 預計日</th>
                  <th className="p-2.5 min-w-[200px]">詳細情況及備註</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredStageRows.map((row, idx) => (
                  <tr key={`${row.systemId}-${row.sourceType}-${row.stageNo}-${idx}`} className="hover:bg-slate-50/80">
                    <td className="p-2.5 font-mono font-bold text-slate-900 whitespace-nowrap">
                      {row.orderNo}
                    </td>
                    <td className="p-2.5 text-slate-700 font-semibold max-w-[140px] truncate">
                      {row.customerName}
                    </td>
                    <td className="p-2.5 whitespace-nowrap">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                          row.sourceType === '後加工程(VO)'
                            ? 'bg-amber-100 text-amber-800'
                            : row.sourceType === '前期已扣訂金'
                            ? 'bg-purple-100 text-purple-800'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {row.sourceType}
                      </span>
                    </td>
                    <td className="p-2.5 font-bold text-slate-800 whitespace-nowrap">
                      {row.stageName} ({row.percent}%)
                    </td>
                    <td className="p-2.5 text-right font-mono text-slate-500 whitespace-nowrap">
                      {formatHKD(row.originalAmount)}
                    </td>
                    <td className="p-2.5 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                      {formatHKD(row.dueAmount)}
                    </td>
                    <td className="p-2.5 text-center whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-black ${
                          row.paymentStatus === '已收款'
                            ? 'bg-emerald-100 text-emerald-800'
                            : row.paymentStatus === '逾期未收'
                            ? 'bg-rose-100 text-rose-700'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {row.paymentStatus}
                      </span>
                    </td>
                    <td className="p-2.5 text-right font-mono font-black text-emerald-700 whitespace-nowrap">
                      {formatHKD(row.receivedAmount)}
                    </td>
                    <td className="p-2.5 text-right font-mono font-bold text-rose-600 whitespace-nowrap">
                      {formatHKD(row.uncollectedAmount)}
                    </td>
                    <td className="p-2.5 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                      {row.actualPaymentDate || (row.expectedDueDate ? `預計 ${row.expectedDueDate}` : '-')}
                    </td>
                    <td className="p-2.5 text-[11px] text-slate-500 max-w-[260px] truncate" title={row.remark}>
                      {row.remark || '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-100 text-slate-600 font-bold sticky top-0 z-10 border-b border-slate-200">
                <tr>
                  <th className="p-2.5 whitespace-nowrap">A單 / 單號</th>
                  <th className="p-2.5 whitespace-nowrap">合約狀態</th>
                  <th className="p-2.5 whitespace-nowrap">客戶 / 地址</th>
                  <th className="p-2.5 whitespace-nowrap">開工 ~ 預計完工</th>
                  <th className="p-2.5 text-center whitespace-nowrap">工程進度</th>
                  <th className="p-2.5 whitespace-nowrap">目前施工工序</th>
                  <th className="p-2.5 min-w-[280px]">各工序明細</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRecords.map((rec) => (
                  <tr key={rec.systemId} className="hover:bg-slate-50/80 align-top">
                    <td className="p-2.5 font-mono font-black text-slate-900 whitespace-nowrap">
                      {rec.orderNo}
                    </td>
                    <td className="p-2.5 whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-black border ${
                          STATUS_BADGE_MAP[rec.migrated.status]
                        }`}
                      >
                        {rec.statusLabel}
                      </span>
                    </td>
                    <td className="p-2.5 max-w-[200px]">
                      <div className="font-bold text-slate-800 truncate">{rec.migrated.customerName}</div>
                      <div className="text-[11px] text-slate-500 truncate">{rec.migrated.address || '-'}</div>
                    </td>
                    <td className="p-2.5 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                      {rec.scheduleStartDate || '--'} ~ {rec.scheduleEndDate || '--'}
                      {rec.totalWorkingDays > 0 && (
                        <div className="text-[10px] text-slate-400">共 {rec.totalWorkingDays} 工作天</div>
                      )}
                    </td>
                    <td className="p-2.5 text-center whitespace-nowrap">
                      <span className="font-mono font-black text-indigo-700">
                        {rec.engineeringProgressPercent}%
                      </span>
                      <div className="text-[10px] text-slate-500">
                        {rec.totalStepsCount > 0
                          ? `${rec.doneStepsCount}/${rec.totalStepsCount} 項`
                          : '-'}
                      </div>
                    </td>
                    <td className="p-2.5 text-xs font-bold text-slate-700 max-w-[220px]">
                      {rec.currentStepText}
                    </td>
                    <td className="p-2.5 text-[11px] text-slate-600 leading-relaxed max-w-[360px]">
                      {rec.stepsSummaryText}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-slate-500 font-semibold flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              Excel 檔案包含：<strong className="text-slate-700">合約總表、每期收款明細(Audit)、橫向對照表、工程進度明細、VO彙總及會計摘要</strong>
            </span>
          </div>

          <div className="flex items-center gap-2.5 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold transition-colors cursor-pointer"
            >
              關閉
            </button>
            <button
              type="button"
              disabled={isExporting || summary.totalContracts === 0}
              onClick={handleDownloadExcel}
              className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white text-xs font-black shadow-md transition-all cursor-pointer active:scale-95 flex items-center gap-2"
            >
              <Download className="w-4 h-4" />
              <span>
                {isExporting
                  ? '正在產生 Excel...'
                  : `匯出 Excel 審計報告 (${summary.totalContracts} 份 A單)`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
