import * as XLSX from 'xlsx';
import {
  DOrder,
  EngineeringTeam,
  PaymentStage,
  Quotation,
  QuotationStatus,
  UserAccount,
  VariationOrder,
} from '../types';
import {
  getStepAssignedTeamIds,
  resolveQuotationEngineeringTimeline,
  resolveStepAssignedTeams,
} from './engineeringSchedule';
import { getTodayDateString } from './calendarNotifications';

export const POST_SIGNED_STATUSES: QuotationStatus[] = [
  'signed',
  'constructing',
  'finished',
  'completed',
];

export interface AuditExportFinancialStage extends PaymentStage {
  originalVal: number;
  val: number;
  receivedVal: number | null;
  allocatedDeposit?: number;
  voId?: string;
  stageIdx?: number;
}

export interface AuditExportMainFinancials {
  subtotal: number;
  grandTotal: number;
  contractTotalBeforeDeposit: number;
  deductDeposit: number;
  depositVal: number;
  progressVal: number;
  balanceVal: number;
  stageValues: AuditExportFinancialStage[];
}

export interface AuditExportVOFinancials {
  subtotal: number;
  grandTotal: number;
  stageValues: AuditExportFinancialStage[];
}

export interface AuditExportOptions {
  statuses: QuotationStatus[];
  onlyANumber: boolean;
  includeArchived: boolean;
  includeVO: boolean;
  includeHorizontalSheet: boolean;
  enableAutoFilter: boolean;
  exportedBy?: string;
}

export interface AuditExportDeps {
  quotations: Quotation[];
  dOrders: DOrder[];
  accountsList: UserAccount[];
  engineeringTeams: EngineeringTeam[];
  publicHolidaysMap: Record<string, string>;
  getQuoteFinancials: (q: Quotation) => AuditExportMainFinancials;
  getCombinedVOFinancials: (q: Quotation) => AuditExportVOFinancials;
  getVOFinancials?: (vo: VariationOrder) => { subtotal: number; grandTotal: number; stageValues: AuditExportFinancialStage[] };
  migrateQuotation: (q: Quotation) => Quotation;
  checkStageOverdue: (q: Quotation, stageIndex: number) => { isOverdue: boolean; dueDate?: string };
  getStagePaymentDate: (stage: unknown) => string;
  getStatusLabel: (status: QuotationStatus) => string;
}

export interface AuditContractRecord {
  quote: Quotation;
  migrated: Quotation;
  orderNo: string;
  systemId: string;
  linkedDOrderNo: string;
  linkedDOrder?: DOrder;
  statusLabel: string;
  assignedName: string;
  designerName: string;
  mainSubtotal: number;
  mainDiscount: number;
  mainGrandTotal: number;
  deductDeposit: number;
  voCount: number;
  voTotal: number;
  combinedGrandTotal: number;
  mainCollected: number;
  voCollected: number;
  combinedCollected: number;
  combinedUncollected: number;
  collectionRate: number;
  paidStagesCount: number;
  totalStagesCount: number;
  overdueStagesCount: number;
  stagesSummaryText: string;
  // Engineering progress
  scheduleStartDate: string;
  scheduleEndDate: string;
  totalWorkingDays: number;
  doneStepsCount: number;
  totalStepsCount: number;
  engineeringProgressPercent: number;
  engineeringStatusText: string;
  currentStepText: string;
  stepsSummaryText: string;
  resolvedSteps: {
    stepIndex: number;
    stepName: string;
    isParallel: boolean;
    days: number;
    startDate: string;
    endDate: string;
    statusText: string;
    teamNamesText: string;
    leaderPhoneText: string;
  }[];
  stageRows: AuditStageDetailRow[];
  voSummaries: {
    voIndex: number;
    voId: string;
    title: string;
    date: string;
    subtotal: number;
    discount: number;
    grandTotal: number;
    collected: number;
    uncollected: number;
    stagesSummary: string;
    remarks: string;
  }[];
  updatedAtStr: string;
}

export interface AuditStageDetailRow {
  orderNo: string;
  systemId: string;
  statusLabel: string;
  customerName: string;
  address: string;
  assignedName: string;
  designerName: string;
  combinedGrandTotal: number;
  sourceType: '主合約' | '後加工程(VO)' | '前期已扣訂金';
  voTitle: string;
  stageNo: number;
  stageName: string;
  percent: number;
  originalAmount: number;
  allocatedDeposit: number;
  adjustmentAmount: number;
  dueAmount: number;
  paymentStatus: '已收款' | '逾期未收' | '待收款';
  receivedAmount: number;
  uncollectedAmount: number;
  varianceAmount: number;
  actualPaymentDate: string;
  expectedDueDate: string;
  isOverdueText: '是' | '否';
  remark: string;
  engineeringStatusText: string;
  engineeringProgressPercent: number;
}

export interface AuditReportSummary {
  records: AuditContractRecord[];
  totalContracts: number;
  totalCombinedGrandTotal: number;
  totalMainGrandTotal: number;
  totalVOGrandTotal: number;
  totalDeductDeposit: number;
  totalCollected: number;
  totalUncollected: number;
  overallCollectionRate: number;
  totalStagesCount: number;
  paidStagesCount: number;
  overdueStagesCount: number;
  avgEngineeringProgress: number;
  byStatus: Record<
    string,
    {
      status: QuotationStatus;
      label: string;
      count: number;
      grandTotal: number;
      collected: number;
      uncollected: number;
    }
  >;
}

const round2 = (n: number): number => Math.round((Number(n) || 0) * 100) / 100;

const cleanText = (str?: string): string => {
  if (!str) return '';
  return str
    .replace(/\[\/?(red|blue|green|amber|orange|purple|s|del|strike|b|br)\]/gi, '')
    .replace(/\[color=.*?\]/gi, '')
    .replace(/\[\/color\]/gi, '')
    .replace(/\*\*/g, '')
    .replace(/~~/g, '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};

const formatDateTime = (ts?: number, fallbackDate?: string): string => {
  if (!ts) return fallbackDate || '';
  const d = new Date(ts);
  if (isNaN(d.getTime())) return fallbackDate || '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}`;
};

const computeMainDiscount = (quote: Quotation): number => {
  if (quote.enableDiscounts) {
    if (Array.isArray(quote.discounts) && quote.discounts.length > 0) {
      return round2(quote.discounts.reduce((s, d) => s + (Number(d?.amount) || 0), 0));
    }
  }
  return round2(Number(quote.discount) || 0);
};

export const isAOrderCandidate = (
  quote: Quotation,
  options: Pick<AuditExportOptions, 'statuses' | 'onlyANumber' | 'includeArchived'>
): boolean => {
  if (!quote || !quote.id) return false;
  if (!options.statuses.includes(quote.status)) return false;
  if (!options.includeArchived && quote.isArchived) return false;
  if (options.onlyANumber) {
    const num = (quote.internalNumber || '').trim().toUpperCase();
    if (!num.includes('A')) return false;
  }
  return true;
};

export const buildAuditReportData = (
  deps: AuditExportDeps,
  options: AuditExportOptions
): AuditReportSummary => {
  const {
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
  } = deps;

  const todayStr = getTodayDateString();
  const teamsById: Record<string, EngineeringTeam> = {};
  engineeringTeams.forEach((t) => {
    if (t.id) teamsById[t.id] = t;
  });

  const matchingQuotes = quotations
    .filter((q) => isAOrderCandidate(q, options))
    .sort((a, b) => {
      const numA = (a.internalNumber || a.id || '').toUpperCase();
      const numB = (b.internalNumber || b.id || '').toUpperCase();
      return numB.localeCompare(numA);
    });

  const records: AuditContractRecord[] = [];
  const byStatus: AuditReportSummary['byStatus'] = {};
  POST_SIGNED_STATUSES.forEach((st) => {
    byStatus[st] = {
      status: st,
      label: getStatusLabel(st),
      count: 0,
      grandTotal: 0,
      collected: 0,
      uncollected: 0,
    };
  });

  let totalCombinedGrandTotal = 0;
  let totalMainGrandTotal = 0;
  let totalVOGrandTotal = 0;
  let totalDeductDeposit = 0;
  let totalCollected = 0;
  let totalUncollected = 0;
  let totalStagesAll = 0;
  let paidStagesAll = 0;
  let overdueStagesAll = 0;
  let engProgressSum = 0;

  matchingQuotes.forEach((rawQuote) => {
    const migrated = migrateQuotation(rawQuote);
    const mainFin = getQuoteFinancials(migrated);
    const voFin = getCombinedVOFinancials(migrated);
    const vos = Array.isArray(migrated.variationOrders) ? migrated.variationOrders : [];
    const hasAnyVO = options.includeVO && vos.length > 0;

    const orderNo = (migrated.internalNumber || '').trim() || migrated.id;
    const systemId = migrated.id;

    // Find linked D-Order if available
    const linkedDOrder = dOrders.find(
      (d) =>
        (d.quotationId && d.quotationId === migrated.id) ||
        (d.quotationNumber &&
          (d.quotationNumber === migrated.id ||
            (migrated.internalNumber && d.quotationNumber === migrated.internalNumber)))
    );
    const linkedDOrderNo = linkedDOrder?.orderNo || '';

    const assignedAcc = accountsList.find(
      (a) =>
        a.username === migrated.assignedTo ||
        a.displayName === migrated.assignedTo
    );
    const assignedName = assignedAcc?.displayName || migrated.assignedTo || '未分配';
    const designerName = (migrated.designer || '').trim() || '-';
    const statusLabel = getStatusLabel(migrated.status);

    // Engineering progress resolution
    const rawSteps = Array.isArray(migrated.scheduleSteps) ? migrated.scheduleSteps : [];
    const hasDatedSchedule =
      rawSteps.length > 0 &&
      (Boolean(migrated.scheduleStartDate || migrated.startDate) ||
        rawSteps.some((s) => Boolean(s.startDate && s.endDate)));

    let scheduleStartDate = migrated.scheduleStartDate || migrated.startDate || '';
    let scheduleEndDate = migrated.endDate || '';
    let totalWorkingDays = rawSteps.reduce((sum, s) => sum + (Number(s.days) || 0), 0);
    let doneStepsCount = 0;
    let totalStepsCount = rawSteps.length;
    let engineeringProgressPercent = 0;
    let engineeringStatusText = '';
    let currentStepText = '';
    let resolvedSteps: AuditContractRecord['resolvedSteps'] = [];

    if (hasDatedSchedule) {
      const timeline = resolveQuotationEngineeringTimeline(
        migrated,
        publicHolidaysMap,
        todayStr
      );
      scheduleStartDate = timeline.projectStartDate || scheduleStartDate;
      scheduleEndDate = timeline.projectEndDate || scheduleEndDate;
      doneStepsCount = timeline.doneStepsCount;
      totalStepsCount = timeline.totalStepsCount;
      engineeringProgressPercent = timeline.progressPercent;

      // Override or annotate when contract status is already finished / completed
      if (migrated.status === 'finished' || migrated.status === 'completed') {
        if (timeline.isAllDone) {
          engineeringStatusText = `${statusLabel} (${doneStepsCount}/${totalStepsCount}項 100%)`;
        } else {
          engineeringProgressPercent = 100;
          doneStepsCount = totalStepsCount;
          engineeringStatusText = `${statusLabel} (合約已完工，排期原至 ${scheduleEndDate})`;
        }
      } else if (timeline.isAllDone) {
        engineeringStatusText = `工序已全數完成 (${doneStepsCount}/${totalStepsCount}項 100%)`;
      } else if (timeline.activeTodaySteps.length > 0) {
        engineeringStatusText = `施工中 (${doneStepsCount}/${totalStepsCount}項 ${engineeringProgressPercent}%)`;
      } else if (scheduleStartDate && scheduleStartDate > todayStr) {
        engineeringStatusText = `待開工 (${scheduleStartDate} 開工，0/${totalStepsCount}項)`;
      } else {
        engineeringStatusText = `進行中 (${doneStepsCount}/${totalStepsCount}項 ${engineeringProgressPercent}%)`;
      }

      if (migrated.status === 'finished' || migrated.status === 'completed' || timeline.isAllDone) {
        currentStepText = '已全部完工';
      } else if (timeline.activeTodaySteps.length > 0) {
        currentStepText = timeline.activeTodaySteps
          .map((s) => `#${s.stepIndex + 1} ${s.stepName} (${s.startDate}~${s.endDate})`)
          .join('；');
      } else if (scheduleStartDate && scheduleStartDate > todayStr) {
        currentStepText = `待開工 (${scheduleStartDate})`;
      } else {
        const nextPending = timeline.steps.find((s) => !s.isDone);
        currentStepText = nextPending
          ? `下一工序: #${nextPending.stepIndex + 1} ${nextPending.stepName} (${nextPending.startDate})`
          : '-';
      }

      resolvedSteps = timeline.steps.map((st) => {
        const resolvedTeams = resolveStepAssignedTeams(st, teamsById);
        const teamNamesText = resolvedTeams.map((rt) => rt.name).join('、') || '未指派';
        const leaderPhoneText =
          resolvedTeams
            .map((rt) => [rt.team?.leaderName, rt.team?.phone].filter(Boolean).join(' '))
            .filter(Boolean)
            .join(' / ') || '-';
        const stepStatus =
          migrated.status === 'finished' || migrated.status === 'completed' || st.isDone
            ? '已完成'
            : st.isCurrent
            ? '進行中'
            : '待施工';
        return {
          stepIndex: st.stepIndex + 1,
          stepName: st.stepName,
          isParallel: st.isParallel,
          days: st.days,
          startDate: st.startDate,
          endDate: st.endDate,
          statusText: stepStatus,
          teamNamesText,
          leaderPhoneText,
        };
      });
    } else if (rawSteps.length > 0) {
      // Has steps configured but no dates yet
      const isDoneStatus = migrated.status === 'finished' || migrated.status === 'completed';
      doneStepsCount = isDoneStatus ? rawSteps.length : 0;
      engineeringProgressPercent = isDoneStatus ? 100 : 0;
      engineeringStatusText = isDoneStatus
        ? `${statusLabel} (${rawSteps.length}項工序)`
        : `待排定開工日 (已設定 ${rawSteps.length} 項工序)`;
      currentStepText = isDoneStatus ? '已全部完工' : '未設定開工日期';

      resolvedSteps = rawSteps.map((st, idx) => {
        const teamIds = getStepAssignedTeamIds(st);
        const resolvedTeams = resolveStepAssignedTeams(
          { ...st, teamIds },
          teamsById
        );
        const teamNamesText = resolvedTeams.map((rt) => rt.name).join('、') || '未指派';
        const leaderPhoneText =
          resolvedTeams
            .map((rt) => [rt.team?.leaderName, rt.team?.phone].filter(Boolean).join(' '))
            .filter(Boolean)
            .join(' / ') || '-';
        return {
          stepIndex: idx + 1,
          stepName: st.name,
          isParallel: idx > 0 && !!st.isParallel,
          days: Number(st.days) || 0,
          startDate: st.startDate || '',
          endDate: st.endDate || '',
          statusText: isDoneStatus ? '已完成' : '未排期',
          teamNamesText,
          leaderPhoneText,
        };
      });
    } else {
      const isDoneStatus = migrated.status === 'finished' || migrated.status === 'completed';
      engineeringProgressPercent = isDoneStatus ? 100 : 0;
      engineeringStatusText = isDoneStatus
        ? `${statusLabel} (無排期紀錄)`
        : migrated.status === 'constructing'
        ? '施工中 (未設定工序排期)'
        : '已簽約 (尚未設定工程排期)';
      currentStepText = isDoneStatus ? '已全部完工' : '未設定排期';
    }

    const stepsSummaryText =
      resolvedSteps.length > 0
        ? resolvedSteps
            .map((s) => `#${s.stepIndex} ${s.stepName}(${s.days}日:${s.statusText})`)
            .join(' | ')
        : '尚未設定工序';

    // Financial Totals
    const mainDiscount = computeMainDiscount(migrated);
    const mainSubtotal = round2(mainFin.subtotal);
    const mainGrandTotal = round2(mainFin.grandTotal);
    const deductDeposit = round2(mainFin.deductDeposit || 0);
    const voTotal = hasAnyVO ? round2(voFin.grandTotal) : 0;
    const combinedGrandTotal = round2(mainGrandTotal + voTotal);

    const mainStagesCollected = round2(
      mainFin.stageValues.reduce(
        (sum, s) => (s.isPaid ? sum + (s.receivedVal ?? s.val) : sum),
        0
      )
    );
    const mainCollected = round2(mainStagesCollected + deductDeposit);
    const voCollected = hasAnyVO
      ? round2(
          voFin.stageValues.reduce(
            (sum, s) => (s.isPaid ? sum + (s.receivedVal ?? s.val) : sum),
            0
          )
        )
      : 0;
    const combinedCollected = round2(mainCollected + voCollected);
    const combinedUncollected = round2(Math.max(0, combinedGrandTotal - combinedCollected));
    const collectionRate =
      combinedGrandTotal > 0
        ? Math.round((combinedCollected / combinedGrandTotal) * 1000) / 10
        : 0;

    // Build detailed stage rows
    const stageRows: AuditStageDetailRow[] = [];
    const summaryParts: string[] = [];
    let paidStagesCount = 0;
    let totalStagesCount = 0;
    let overdueStagesCount = 0;

    // If deductDeposit > 0, include a reconciling row in Sheet 2
    if (deductDeposit > 0) {
      const preDepositDate =
        linkedDOrder?.step5DepositDate ||
        linkedDOrder?.depositDate ||
        migrated.date ||
        '';
      const preDepositRemark = [
        '簽約前已收訂金並自合約分期應收額扣減',
        linkedDOrderNo ? `關聯D單: ${linkedDOrderNo}` : '',
        linkedDOrder?.step5DepositMethod
          ? `方式: ${linkedDOrder.step5DepositMethod}`
          : linkedDOrder?.depositMethod
          ? `方式: ${linkedDOrder.depositMethod}`
          : '',
      ]
        .filter(Boolean)
        .join('；');

      stageRows.push({
        orderNo,
        systemId,
        statusLabel,
        customerName: migrated.customerName || '',
        address: migrated.address || '',
        assignedName,
        designerName,
        combinedGrandTotal,
        sourceType: '前期已扣訂金',
        voTitle: '-',
        stageNo: 0,
        stageName: '前期已收訂金 (扣減總額)',
        percent:
          mainGrandTotal > 0
            ? Math.round((deductDeposit / mainGrandTotal) * 1000) / 10
            : 0,
        originalAmount: deductDeposit,
        allocatedDeposit: 0,
        adjustmentAmount: 0,
        dueAmount: deductDeposit,
        paymentStatus: '已收款',
        receivedAmount: deductDeposit,
        uncollectedAmount: 0,
        varianceAmount: 0,
        actualPaymentDate: preDepositDate,
        expectedDueDate: '',
        isOverdueText: '否',
        remark: preDepositRemark,
        engineeringStatusText,
        engineeringProgressPercent,
      });

      summaryParts.push(
        `[已扣訂金] 實收 ${deductDeposit.toLocaleString('en-US')}${preDepositDate ? ` (${preDepositDate})` : ''}`
      );
    }

    // Main Contract Stages
    mainFin.stageValues.forEach((stage, sIdx) => {
      totalStagesCount++;
      const overdueInfo = checkStageOverdue(migrated, sIdx);
      const isPaid = Boolean(stage.isPaid);
      const isOverdue = !isPaid && overdueInfo.isOverdue;
      if (isPaid) paidStagesCount++;
      if (isOverdue) overdueStagesCount++;

      const actualDate = isPaid
        ? stage.paymentDate || getStagePaymentDate(stage) || ''
        : '';
      const dueAmt = round2(stage.val);
      const origAmt = round2(stage.originalVal ?? stage.val);
      const recAmt = isPaid ? round2(stage.receivedVal ?? stage.val) : 0;
      const unpaidAmt = isPaid ? 0 : dueAmt;
      const varianceAmt = isPaid ? round2(recAmt - dueAmt) : 0;
      const statusText: AuditStageDetailRow['paymentStatus'] = isPaid
        ? '已收款'
        : isOverdue
        ? '逾期未收'
        : '待收款';

      stageRows.push({
        orderNo,
        systemId,
        statusLabel,
        customerName: migrated.customerName || '',
        address: migrated.address || '',
        assignedName,
        designerName,
        combinedGrandTotal,
        sourceType: '主合約',
        voTitle: '-',
        stageNo: sIdx + 1,
        stageName: stage.name || `第${sIdx + 1}期`,
        percent: Number(stage.percent) || 0,
        originalAmount: origAmt,
        allocatedDeposit: round2(stage.allocatedDeposit || 0),
        adjustmentAmount: round2(stage.adjustmentAmount || 0),
        dueAmount: dueAmt,
        paymentStatus: statusText,
        receivedAmount: recAmt,
        uncollectedAmount: unpaidAmt,
        varianceAmount: varianceAmt,
        actualPaymentDate: actualDate,
        expectedDueDate: overdueInfo.dueDate || '',
        isOverdueText: isOverdue ? '是' : '否',
        remark: cleanText(stage.remark),
        engineeringStatusText,
        engineeringProgressPercent,
      });

      const dateTag = isPaid
        ? actualDate
          ? `已付 ${actualDate}`
          : '已付'
        : isOverdue
        ? `逾期(預計 ${overdueInfo.dueDate || '--'})`
        : overdueInfo.dueDate
        ? `待收(預計 ${overdueInfo.dueDate})`
        : '待收';
      const amtTag = isPaid
        ? `實收 ${recAmt.toLocaleString('en-US')}`
        : `應收 ${dueAmt.toLocaleString('en-US')}`;
      summaryParts.push(
        `${sIdx + 1}.${stage.name}(${stage.percent}%): ${amtTag} [${dateTag}]`
      );
    });

    // Variation Order (VO) Summaries & Stages
    const voSummaries: AuditContractRecord['voSummaries'] = [];
    if (hasAnyVO) {
      let flatVoStageNo = 0;
      vos.forEach((vo, voIdx) => {
        const voItems = Array.isArray(vo.items) ? vo.items : [];
        const voSubtotal = round2(
          voItems.reduce(
            (s, item) =>
              s + (Number(item?.quantity) || 0) * (Number(item?.unitPrice) || 0),
            0
          )
        );
        const voDiscount = round2(Number(vo.discount) || 0);
        const voGrandTotal = round2(Math.max(0, voSubtotal - voDiscount));

        const matchedVoStages = voFin.stageValues.filter(
          (st) => st.voId === vo.id
        );
        let voCollectedThis = 0;
        const voStageDescParts: string[] = [];

        matchedVoStages.forEach((stage, localIdx) => {
          totalStagesCount++;
          flatVoStageNo++;
          const isPaid = Boolean(stage.isPaid);
          if (isPaid) paidStagesCount++;

          const actualDate = isPaid
            ? stage.paymentDate || getStagePaymentDate(stage) || ''
            : '';
          const dueAmt = round2(stage.val);
          const origAmt = round2(stage.originalVal ?? stage.val);
          const recAmt = isPaid ? round2(stage.receivedVal ?? stage.val) : 0;
          const unpaidAmt = isPaid ? 0 : dueAmt;
          const varianceAmt = isPaid ? round2(recAmt - dueAmt) : 0;
          voCollectedThis = round2(voCollectedThis + recAmt);

          const cleanStageName = (stage.name || `後加第${localIdx + 1}期`).replace(
            `[${vo.title}] `,
            ''
          );

          stageRows.push({
            orderNo,
            systemId,
            statusLabel,
            customerName: migrated.customerName || '',
            address: migrated.address || '',
            assignedName,
            designerName,
            combinedGrandTotal,
            sourceType: '後加工程(VO)',
            voTitle: vo.title || `後加工程 ${voIdx + 1}`,
            stageNo: flatVoStageNo,
            stageName: cleanStageName,
            percent: Number(stage.percent) || 0,
            originalAmount: origAmt,
            allocatedDeposit: 0,
            adjustmentAmount: round2(stage.adjustmentAmount || 0),
            dueAmount: dueAmt,
            paymentStatus: isPaid ? '已收款' : '待收款',
            receivedAmount: recAmt,
            uncollectedAmount: unpaidAmt,
            varianceAmount: varianceAmt,
            actualPaymentDate: actualDate,
            expectedDueDate: '',
            isOverdueText: '否',
            remark: cleanText(stage.remark),
            engineeringStatusText,
            engineeringProgressPercent,
          });

          const voStatusStr = isPaid
            ? `已付 ${actualDate || ''} 實收 ${recAmt.toLocaleString('en-US')}`.trim()
            : `待收 ${dueAmt.toLocaleString('en-US')}`;
          voStageDescParts.push(
            `${cleanStageName}(${stage.percent}%): ${voStatusStr}`
          );
          summaryParts.push(
            `[VO:${vo.title || voIdx + 1}] ${cleanStageName}(${stage.percent}%): ${
              isPaid
                ? `實收 ${recAmt.toLocaleString('en-US')} [${actualDate ? `已付 ${actualDate}` : '已付'}]`
                : `應收 ${dueAmt.toLocaleString('en-US')} [待收]`
            }`
          );
        });

        voSummaries.push({
          voIndex: voIdx + 1,
          voId: vo.id,
          title: vo.title || `後加工程 ${voIdx + 1}`,
          date: vo.date || migrated.date || '',
          subtotal: voSubtotal,
          discount: voDiscount,
          grandTotal: voGrandTotal,
          collected: voCollectedThis,
          uncollected: round2(Math.max(0, voGrandTotal - voCollectedThis)),
          stagesSummary: voStageDescParts.join(' | ') || '未設定期數',
          remarks: cleanText(vo.remarks),
        });
      });
    }

    const record: AuditContractRecord = {
      quote: rawQuote,
      migrated,
      orderNo,
      systemId,
      linkedDOrderNo,
      linkedDOrder,
      statusLabel,
      assignedName,
      designerName,
      mainSubtotal,
      mainDiscount,
      mainGrandTotal,
      deductDeposit,
      voCount: hasAnyVO ? vos.length : 0,
      voTotal,
      combinedGrandTotal,
      mainCollected,
      voCollected,
      combinedCollected,
      combinedUncollected,
      collectionRate,
      paidStagesCount,
      totalStagesCount,
      overdueStagesCount,
      stagesSummaryText: summaryParts.join(' | '),
      scheduleStartDate,
      scheduleEndDate,
      totalWorkingDays,
      doneStepsCount,
      totalStepsCount,
      engineeringProgressPercent,
      engineeringStatusText,
      currentStepText,
      stepsSummaryText,
      resolvedSteps,
      stageRows,
      voSummaries,
      updatedAtStr: formatDateTime(migrated.updatedAt, migrated.date),
    };

    records.push(record);

    // Accumulate Totals
    totalCombinedGrandTotal = round2(totalCombinedGrandTotal + combinedGrandTotal);
    totalMainGrandTotal = round2(totalMainGrandTotal + mainGrandTotal);
    totalVOGrandTotal = round2(totalVOGrandTotal + voTotal);
    totalDeductDeposit = round2(totalDeductDeposit + deductDeposit);
    totalCollected = round2(totalCollected + combinedCollected);
    totalUncollected = round2(totalUncollected + combinedUncollected);
    totalStagesAll += totalStagesCount;
    paidStagesAll += paidStagesCount;
    overdueStagesAll += overdueStagesCount;
    engProgressSum += engineeringProgressPercent;

    if (byStatus[migrated.status]) {
      byStatus[migrated.status].count += 1;
      byStatus[migrated.status].grandTotal = round2(
        byStatus[migrated.status].grandTotal + combinedGrandTotal
      );
      byStatus[migrated.status].collected = round2(
        byStatus[migrated.status].collected + combinedCollected
      );
      byStatus[migrated.status].uncollected = round2(
        byStatus[migrated.status].uncollected + combinedUncollected
      );
    }
  });

  const overallCollectionRate =
    totalCombinedGrandTotal > 0
      ? Math.round((totalCollected / totalCombinedGrandTotal) * 1000) / 10
      : 0;
  const avgEngineeringProgress =
    records.length > 0 ? Math.round(engProgressSum / records.length) : 0;

  return {
    records,
    totalContracts: records.length,
    totalCombinedGrandTotal,
    totalMainGrandTotal,
    totalVOGrandTotal,
    totalDeductDeposit,
    totalCollected,
    totalUncollected,
    overallCollectionRate,
    totalStagesCount: totalStagesAll,
    paidStagesCount: paidStagesAll,
    overdueStagesCount: overdueStagesAll,
    avgEngineeringProgress,
    byStatus,
  };
};

type ColFmtType = 'text' | 'currency' | 'number' | 'percent';

interface ColumnSpec {
  key: string;
  wch: number;
  fmt?: ColFmtType;
}

const applyExcelFormatting = (
  ws: XLSX.WorkSheet,
  specs: ColumnSpec[],
  rowCount: number,
  enableAutoFilter: boolean
) => {
  ws['!cols'] = specs.map((s) => ({ wch: s.wch }));

  if (rowCount > 0) {
    for (let r = 1; r <= rowCount; r++) {
      specs.forEach((spec, c) => {
        if (!spec.fmt || spec.fmt === 'text') return;
        const addr = XLSX.utils.encode_cell({ r, c });
        const cell = ws[addr];
        if (!cell || typeof cell.v !== 'number') return;
        if (spec.fmt === 'currency') {
          cell.z = '#,##0.00';
        } else if (spec.fmt === 'percent') {
          cell.z = '0.0';
        } else if (spec.fmt === 'number') {
          cell.z = '#,##0';
        }
      });
    }
    if (enableAutoFilter && ws['!ref']) {
      ws['!autofilter'] = { ref: ws['!ref'] };
    }
  }
};

export const exportAOrderAuditExcel = (
  summary: AuditReportSummary,
  options: AuditExportOptions,
  getStatusLabel: (status: QuotationStatus) => string
): string => {
  const wb = XLSX.utils.book_new();
  const { records } = summary;
  const todayStr = getTodayDateString();

  // =========================================================================
  // SHEET 1: A單合約總表 (1 row per contract — flat sortable table)
  // =========================================================================
  const sheet1Specs: ColumnSpec[] = [
    { key: 'A單/內部編號', wch: 16 },
    { key: '系統報價單號', wch: 18 },
    { key: '關聯D單號', wch: 14 },
    { key: '合約狀態', wch: 12 },
    { key: '是否已封存', wch: 11 },
    { key: '簽約/報價日期', wch: 14 },
    { key: '客戶姓名', wch: 16 },
    { key: '聯絡電話', wch: 14 },
    { key: '裝修地址', wch: 30 },
    { key: '負責人', wch: 14 },
    { key: '設計師', wch: 14 },
    { key: '主合約原價小計', wch: 16, fmt: 'currency' },
    { key: '主合約折扣', wch: 13, fmt: 'currency' },
    { key: '主合約淨總額', wch: 16, fmt: 'currency' },
    { key: '前期已扣訂金', wch: 15, fmt: 'currency' },
    { key: '後加工程(VO)份數', wch: 15, fmt: 'number' },
    { key: '後加工程(VO)總額', wch: 16, fmt: 'currency' },
    { key: '合約總銀碼(含後加)', wch: 18, fmt: 'currency' },
    { key: '主合約已收(含已扣訂金)', wch: 20, fmt: 'currency' },
    { key: '後加工程已收', wch: 15, fmt: 'currency' },
    { key: '累計已實收總額', wch: 16, fmt: 'currency' },
    { key: '尚欠未收餘額', wch: 16, fmt: 'currency' },
    { key: '收款率(%)', wch: 12, fmt: 'percent' },
    { key: '已收期數/總期數', wch: 15 },
    { key: '逾期未收期數', wch: 13, fmt: 'number' },
    { key: '每期銀碼及收款詳情摘要', wch: 65 },
    { key: '開工日期', wch: 13 },
    { key: '預計完工日期', wch: 13 },
    { key: '總工作天數', wch: 12, fmt: 'number' },
    { key: '已完成工序/總工序', wch: 16 },
    { key: '工程進度(%)', wch: 13, fmt: 'percent' },
    { key: '工程進度狀態', wch: 28 },
    { key: '目前施工工序', wch: 32 },
    { key: '各工序進度摘要', wch: 50 },
    { key: '最後更新時間', wch: 18 },
  ];

  const sheet1Rows = records.map((rec) => ({
    'A單/內部編號': rec.orderNo,
    系統報價單號: rec.systemId,
    關聯D單號: rec.linkedDOrderNo || '-',
    合約狀態: rec.statusLabel,
    是否已封存: rec.migrated.isArchived ? '是' : '否',
    '簽約/報價日期': rec.migrated.date || '',
    客戶姓名: rec.migrated.customerName || '',
    聯絡電話: rec.migrated.phone || '',
    裝修地址: rec.migrated.address || '',
    負責人: rec.assignedName,
    設計師: rec.designerName,
    主合約原價小計: rec.mainSubtotal,
    主合約折扣: rec.mainDiscount,
    主合約淨總額: rec.mainGrandTotal,
    前期已扣訂金: rec.deductDeposit,
    '後加工程(VO)份數': rec.voCount,
    '後加工程(VO)總額': rec.voTotal,
    '合約總銀碼(含後加)': rec.combinedGrandTotal,
    '主合約已收(含已扣訂金)': rec.mainCollected,
    後加工程已收: rec.voCollected,
    累計已實收總額: rec.combinedCollected,
    尚欠未收餘額: rec.combinedUncollected,
    '收款率(%)': rec.collectionRate,
    '已收期數/總期數': `${rec.paidStagesCount}/${rec.totalStagesCount}`,
    逾期未收期數: rec.overdueStagesCount,
    每期銀碼及收款詳情摘要: rec.stagesSummaryText || '-',
    開工日期: rec.scheduleStartDate || '',
    預計完工日期: rec.scheduleEndDate || '',
    總工作天數: rec.totalWorkingDays,
    '已完成工序/總工序':
      rec.totalStepsCount > 0
        ? `${rec.doneStepsCount}/${rec.totalStepsCount}`
        : '-',
    '工程進度(%)': rec.engineeringProgressPercent,
    工程進度狀態: rec.engineeringStatusText,
    目前施工工序: rec.currentStepText,
    各工序進度摘要: rec.stepsSummaryText,
    最後更新時間: rec.updatedAtStr,
  }));

  const ws1 =
    sheet1Rows.length > 0
      ? XLSX.utils.json_to_sheet(sheet1Rows)
      : XLSX.utils.aoa_to_sheet([sheet1Specs.map((s) => s.key)]);
  applyExcelFormatting(ws1, sheet1Specs, sheet1Rows.length, options.enableAutoFilter);
  XLSX.utils.book_append_sheet(wb, ws1, '1_A單合約總表');

  // =========================================================================
  // SHEET 2: 每期收款明細_Audit (1 row per payment stage — accounting ledger)
  // =========================================================================
  const sheet2Specs: ColumnSpec[] = [
    { key: 'A單/內部編號', wch: 16 },
    { key: '系統報價單號', wch: 18 },
    { key: '合約狀態', wch: 12 },
    { key: '客戶姓名', wch: 16 },
    { key: '裝修地址', wch: 28 },
    { key: '負責人', wch: 13 },
    { key: '設計師', wch: 13 },
    { key: '合約總銀碼(含後加)', wch: 18, fmt: 'currency' },
    { key: '款項來源', wch: 15 },
    { key: 'VO標題', wch: 20 },
    { key: '期數序號', wch: 10, fmt: 'number' },
    { key: '期數名稱', wch: 18 },
    { key: '百分比(%)', wch: 11, fmt: 'percent' },
    { key: '原本銀碼', wch: 15, fmt: 'currency' },
    { key: '訂金扣減分攤', wch: 14, fmt: 'currency' },
    { key: '上期溢欠調整', wch: 14, fmt: 'currency' },
    { key: '本期應收銀碼', wch: 15, fmt: 'currency' },
    { key: '收款狀態', wch: 12 },
    { key: '實收金額', wch: 15, fmt: 'currency' },
    { key: '未收金額', wch: 15, fmt: 'currency' },
    { key: '本期溢收(+)/欠收(-)', wch: 18, fmt: 'currency' },
    { key: '實際收款日期', wch: 14 },
    { key: '預計收款日期', wch: 14 },
    { key: '是否逾期', wch: 10 },
    { key: '每期收款詳細情況及備註', wch: 46 },
    { key: '工程進度狀態', wch: 26 },
    { key: '工程進度(%)', wch: 13, fmt: 'percent' },
  ];

  const allStageRows = records.flatMap((rec) => rec.stageRows);
  const sheet2Rows = allStageRows.map((row) => ({
    'A單/內部編號': row.orderNo,
    系統報價單號: row.systemId,
    合約狀態: row.statusLabel,
    客戶姓名: row.customerName,
    裝修地址: row.address,
    負責人: row.assignedName,
    設計師: row.designerName,
    '合約總銀碼(含後加)': row.combinedGrandTotal,
    款項來源: row.sourceType,
    VO標題: row.voTitle,
    期數序號: row.stageNo,
    期數名稱: row.stageName,
    '百分比(%)': row.percent,
    原本銀碼: row.originalAmount,
    訂金扣減分攤: row.allocatedDeposit,
    上期溢欠調整: row.adjustmentAmount,
    本期應收銀碼: row.dueAmount,
    收款狀態: row.paymentStatus,
    實收金額: row.receivedAmount,
    未收金額: row.uncollectedAmount,
    '本期溢收(+)/欠收(-)': row.varianceAmount,
    實際收款日期: row.actualPaymentDate,
    預計收款日期: row.expectedDueDate,
    是否逾期: row.isOverdueText,
    每期收款詳細情況及備註: row.remark || '-',
    工程進度狀態: row.engineeringStatusText,
    '工程進度(%)': row.engineeringProgressPercent,
  }));

  const ws2 =
    sheet2Rows.length > 0
      ? XLSX.utils.json_to_sheet(sheet2Rows)
      : XLSX.utils.aoa_to_sheet([sheet2Specs.map((s) => s.key)]);
  applyExcelFormatting(ws2, sheet2Specs, sheet2Rows.length, options.enableAutoFilter);
  XLSX.utils.book_append_sheet(wb, ws2, '2_每期收款明細_Audit');

  // =========================================================================
  // SHEET 3: 每期銀碼橫向對照表 (1 row per contract, columns per main stage)
  // =========================================================================
  if (options.includeHorizontalSheet) {
    const maxMainStages = Math.max(
      6,
      ...records.map((r) =>
        r.stageRows.filter((sr) => sr.sourceType === '主合約').length
      )
    );

    const sheet3Specs: ColumnSpec[] = [
      { key: 'A單/內部編號', wch: 16 },
      { key: '系統報價單號', wch: 18 },
      { key: '合約狀態', wch: 12 },
      { key: '客戶姓名', wch: 16 },
      { key: '裝修地址', wch: 28 },
      { key: '合約總銀碼(含後加)', wch: 18, fmt: 'currency' },
      { key: '前期已扣訂金', wch: 15, fmt: 'currency' },
      { key: '累計已實收總額', wch: 16, fmt: 'currency' },
      { key: '尚欠未收餘額', wch: 16, fmt: 'currency' },
      { key: '工程進度(%)', wch: 13, fmt: 'percent' },
    ];

    for (let i = 1; i <= maxMainStages; i++) {
      sheet3Specs.push(
        { key: `第${i}期_名稱`, wch: 14 },
        { key: `第${i}期_應收`, wch: 14, fmt: 'currency' },
        { key: `第${i}期_實收`, wch: 14, fmt: 'currency' },
        { key: `第${i}期_狀態`, wch: 11 },
        { key: `第${i}期_收款日`, wch: 13 }
      );
    }

    sheet3Specs.push(
      { key: 'VO後加總額', wch: 14, fmt: 'currency' },
      { key: 'VO後加已收', wch: 14, fmt: 'currency' },
      { key: 'VO後加未收', wch: 14, fmt: 'currency' }
    );

    const sheet3Rows = records.map((rec) => {
      const row: Record<string, string | number> = {
        'A單/內部編號': rec.orderNo,
        系統報價單號: rec.systemId,
        合約狀態: rec.statusLabel,
        客戶姓名: rec.migrated.customerName || '',
        裝修地址: rec.migrated.address || '',
        '合約總銀碼(含後加)': rec.combinedGrandTotal,
        前期已扣訂金: rec.deductDeposit,
        累計已實收總額: rec.combinedCollected,
        尚欠未收餘額: rec.combinedUncollected,
        '工程進度(%)': rec.engineeringProgressPercent,
      };

      const mainStages = rec.stageRows.filter(
        (sr) => sr.sourceType === '主合約'
      );
      for (let i = 1; i <= maxMainStages; i++) {
        const st = mainStages[i - 1];
        if (st) {
          row[`第${i}期_名稱`] = `${st.stageName} (${st.percent}%)`;
          row[`第${i}期_應收`] = st.dueAmount;
          row[`第${i}期_實收`] = st.receivedAmount;
          row[`第${i}期_狀態`] = st.paymentStatus;
          row[`第${i}期_收款日`] = st.actualPaymentDate || st.expectedDueDate || '';
        } else {
          row[`第${i}期_名稱`] = '';
          row[`第${i}期_應收`] = '';
          row[`第${i}期_實收`] = '';
          row[`第${i}期_狀態`] = '';
          row[`第${i}期_收款日`] = '';
        }
      }

      row['VO後加總額'] = rec.voTotal;
      row['VO後加已收'] = rec.voCollected;
      row['VO後加未收'] = round2(Math.max(0, rec.voTotal - rec.voCollected));
      return row;
    });

    const ws3 =
      sheet3Rows.length > 0
        ? XLSX.utils.json_to_sheet(sheet3Rows)
        : XLSX.utils.aoa_to_sheet([sheet3Specs.map((s) => s.key)]);
    applyExcelFormatting(ws3, sheet3Specs, sheet3Rows.length, options.enableAutoFilter);
    XLSX.utils.book_append_sheet(wb, ws3, '3_每期銀碼橫向對照');
  }

  // =========================================================================
  // SHEET 4: 工程進度明細 (1 row per engineering step across all A-orders)
  // =========================================================================
  const sheet4Specs: ColumnSpec[] = [
    { key: 'A單/內部編號', wch: 16 },
    { key: '系統報價單號', wch: 18 },
    { key: '合約狀態', wch: 12 },
    { key: '客戶姓名', wch: 16 },
    { key: '裝修地址', wch: 28 },
    { key: '整體工程進度(%)', wch: 15, fmt: 'percent' },
    { key: '工序序號', wch: 10, fmt: 'number' },
    { key: '工序名稱', wch: 28 },
    { key: '並行施工', wch: 10 },
    { key: '工作天數', wch: 10, fmt: 'number' },
    { key: '開始日期', wch: 13 },
    { key: '結束日期', wch: 13 },
    { key: '工序狀態', wch: 12 },
    { key: '負責工程團隊', wch: 22 },
    { key: '領班及聯絡電話', wch: 22 },
  ];

  const sheet4Rows: Record<string, string | number>[] = [];
  records.forEach((rec) => {
    if (rec.resolvedSteps.length === 0) {
      sheet4Rows.push({
        'A單/內部編號': rec.orderNo,
        系統報價單號: rec.systemId,
        合約狀態: rec.statusLabel,
        客戶姓名: rec.migrated.customerName || '',
        裝修地址: rec.migrated.address || '',
        '整體工程進度(%)': rec.engineeringProgressPercent,
        工序序號: 0,
        工序名稱: '(尚未設定施工工序)',
        並行施工: '否',
        工作天數: 0,
        開始日期: rec.scheduleStartDate || '',
        結束日期: rec.scheduleEndDate || '',
        工序狀態: rec.engineeringStatusText,
        負責工程團隊: '-',
        領班及聯絡電話: '-',
      });
    } else {
      rec.resolvedSteps.forEach((st) => {
        sheet4Rows.push({
          'A單/內部編號': rec.orderNo,
          系統報價單號: rec.systemId,
          合約狀態: rec.statusLabel,
          客戶姓名: rec.migrated.customerName || '',
          裝修地址: rec.migrated.address || '',
          '整體工程進度(%)': rec.engineeringProgressPercent,
          工序序號: st.stepIndex,
          工序名稱: st.stepName,
          並行施工: st.isParallel ? '是' : '否',
          工作天數: st.days,
          開始日期: st.startDate,
          結束日期: st.endDate,
          工序狀態: st.statusText,
          負責工程團隊: st.teamNamesText,
          領班及聯絡電話: st.leaderPhoneText,
        });
      });
    }
  });

  const ws4 =
    sheet4Rows.length > 0
      ? XLSX.utils.json_to_sheet(sheet4Rows)
      : XLSX.utils.aoa_to_sheet([sheet4Specs.map((s) => s.key)]);
  applyExcelFormatting(ws4, sheet4Specs, sheet4Rows.length, options.enableAutoFilter);
  XLSX.utils.book_append_sheet(wb, ws4, '4_工程進度明細');

  // =========================================================================
  // SHEET 5 (if VO present): 後加工程(VO)彙總
  // =========================================================================
  if (options.includeVO) {
    const voRows: Record<string, string | number>[] = [];
    records.forEach((rec) => {
      rec.voSummaries.forEach((vo) => {
        voRows.push({
          'A單/內部編號': rec.orderNo,
          系統報價單號: rec.systemId,
          合約狀態: rec.statusLabel,
          客戶姓名: rec.migrated.customerName || '',
          裝修地址: rec.migrated.address || '',
          VO編號: vo.voIndex,
          VO標題: vo.title,
          VO日期: vo.date,
          VO原價小計: vo.subtotal,
          VO折扣: vo.discount,
          VO淨總額: vo.grandTotal,
          VO已收金額: vo.collected,
          VO未收金額: vo.uncollected,
          VO各期收款詳情: vo.stagesSummary,
          VO備註: vo.remarks || '-',
        });
      });
    });

    if (voRows.length > 0) {
      const voSpecs: ColumnSpec[] = [
        { key: 'A單/內部編號', wch: 16 },
        { key: '系統報價單號', wch: 18 },
        { key: '合約狀態', wch: 12 },
        { key: '客戶姓名', wch: 16 },
        { key: '裝修地址', wch: 28 },
        { key: 'VO編號', wch: 10, fmt: 'number' },
        { key: 'VO標題', wch: 22 },
        { key: 'VO日期', wch: 13 },
        { key: 'VO原價小計', wch: 15, fmt: 'currency' },
        { key: 'VO折扣', wch: 12, fmt: 'currency' },
        { key: 'VO淨總額', wch: 15, fmt: 'currency' },
        { key: 'VO已收金額', wch: 15, fmt: 'currency' },
        { key: 'VO未收金額', wch: 15, fmt: 'currency' },
        { key: 'VO各期收款詳情', wch: 50 },
        { key: 'VO備註', wch: 36 },
      ];
      const wsVo = XLSX.utils.json_to_sheet(voRows);
      applyExcelFormatting(wsVo, voSpecs, voRows.length, options.enableAutoFilter);
      XLSX.utils.book_append_sheet(wb, wsVo, '5_後加工程VO彙總');
    }
  }

  // =========================================================================
  // FINAL SHEET: 會計彙總摘要 (Audit Executive Summary)
  // =========================================================================
  const statusLabelsSelected = options.statuses
    .map((s) => getStatusLabel(s))
    .join('、');

  const summaryAoa: (string | number)[][] = [
    ['築匠 Artisan Studio — A單會計 Audit 審計報告彙總摘要'],
    ['匯出日期時間', new Date().toLocaleString('zh-HK', { hour12: false })],
    ['匯出人員', options.exportedBy || '-'],
    ['包含合約狀態', statusLabelsSelected],
    ['單號篩選模式', options.onlyANumber ? '僅限內部編號含 A 之單號' : '全部已簽約合約 (所有已簽約之後步驟)'],
    ['包含已封存合約', options.includeArchived ? '是' : '否'],
    ['包含後加工程(VO)', options.includeVO ? '是' : '否'],
    [],
    ['核心財務審計指標', '數值', '說明'],
    ['符合條件 A單合約總數 (份)', summary.totalContracts, '所有已簽約之後步驟合約'],
    ['主合約淨總額合計 (HKD)', summary.totalMainGrandTotal, '主合約工程總價 (已扣折扣)'],
    ['後加工程(VO)總額合計 (HKD)', summary.totalVOGrandTotal, '所有附加後加工程合計'],
    ['合約總銀碼合計 (含後加) (HKD)', summary.totalCombinedGrandTotal, '主合約 + 後加工程總銀碼'],
    ['前期已扣訂金合計 (HKD)', summary.totalDeductDeposit, '簽約前已收妥並扣減合約之訂金'],
    ['累計已實收總額 (HKD)', summary.totalCollected, '含前期已扣訂金及所有已收期款'],
    ['尚欠未收尾款總額 (HKD)', summary.totalUncollected, '合約總銀碼 - 累計已實收總額'],
    ['整體收款完成率 (%)', summary.overallCollectionRate, '累計已實收 / 合約總銀碼'],
    ['收款總期數 (期)', summary.totalStagesCount, '主合約 + 後加工程總期數'],
    ['已收款期數 (期)', summary.paidStagesCount, '已標記確認收款之期數'],
    ['逾期未收期數 (期)', summary.overdueStagesCount, '超過預計收款日仍未收款之期數'],
    ['平均工程進度 (%)', summary.avgEngineeringProgress, '所有納入合約之平均施工完成率'],
    [],
    ['按合約狀態分類統計', '合約數量 (份)', '合約總銀碼 (HKD)', '已實收總額 (HKD)', '尚欠未收 (HKD)', '收款率 (%)'],
  ];

  POST_SIGNED_STATUSES.forEach((st) => {
    const item = summary.byStatus[st];
    if (!item) return;
    const pct =
      item.grandTotal > 0
        ? Math.round((item.collected / item.grandTotal) * 1000) / 10
        : 0;
    summaryAoa.push([
      item.label,
      item.count,
      item.grandTotal,
      item.collected,
      item.uncollected,
      pct,
    ]);
  });

  const wsSummary = XLSX.utils.aoa_to_sheet(summaryAoa);
  wsSummary['!cols'] = [
    { wch: 30 },
    { wch: 20 },
    { wch: 34 },
    { wch: 20 },
    { wch: 20 },
    { wch: 14 },
  ];
  // Format currency rows in summary sheet
  [10, 11, 12, 13, 14, 15].forEach((r) => {
    const cell = wsSummary[XLSX.utils.encode_cell({ r, c: 1 })];
    if (cell && typeof cell.v === 'number') cell.z = '#,##0.00';
  });
  for (let r = 23; r < 23 + POST_SIGNED_STATUSES.length; r++) {
    [2, 3, 4].forEach((c) => {
      const cell = wsSummary[XLSX.utils.encode_cell({ r, c })];
      if (cell && typeof cell.v === 'number') cell.z = '#,##0.00';
    });
    const pctCell = wsSummary[XLSX.utils.encode_cell({ r, c: 5 })];
    if (pctCell && typeof pctCell.v === 'number') pctCell.z = '0.0';
  }

  XLSX.utils.book_append_sheet(wb, wsSummary, '會計彙總摘要');

  const filename = `築匠_A單Audit審計報告_${todayStr}.xlsx`;
  XLSX.writeFile(wb, filename);
  return filename;
};
