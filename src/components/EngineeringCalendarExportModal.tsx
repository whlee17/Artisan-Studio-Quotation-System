import React, { useEffect, useMemo, useRef, useState } from 'react';
import html2canvas from 'html2canvas';
import * as XLSX from 'xlsx';
import {
  Building2,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Columns,
  Download,
  FileSpreadsheet,
  FileText,
  Grid,
  Printer,
  Users,
  X
} from 'lucide-react';
import { EngineeringTeam, Quotation, QuoteSettings } from '../types';
import {
  getStepAssignedTeamIds,
  resolveStepAssignedTeams,
  ResolvedStepTeamInfo
} from '../lib/engineeringSchedule';

export interface ExportEngStep {
  quoteId: string;
  internalNumber: string;
  customerName: string;
  address: string;
  stepName: string;
  startDate: string;
  endDate: string;
  days: number;
  isParallel: boolean;
  isCurrent: boolean;
  isDone: boolean;
  stepIndex: number;
  laneIndex: number;
  teamId?: string;
  teamName?: string;
  teamIds?: string[];
  teamNames?: string[];
}

export interface ExportEngProjectTimeline {
  quote: Quotation;
  steps: ExportEngStep[];
  projectStartDate: string;
  projectEndDate: string;
  isActiveToday: boolean;
  doneStepsCount: number;
  totalStepsCount: number;
  isAllDone: boolean;
}

interface DayOffReason {
  isNonWorking: boolean;
  type: 'public_holiday' | 'cny_break' | 'weekend' | null;
  label: string;
  shortTag: string;
}

interface EngineeringCalendarExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialYear: number;
  initialMonth: number; // 1-12
  initialTeamFilter?: string;
  initialSiteId?: string; // 'all' or specific quote.id
  engProjectTimelines: ExportEngProjectTimeline[];
  engineeringTeams: EngineeringTeam[];
  teamsById: Record<string, EngineeringTeam>;
  getEngDayOffReason: (dateStr: string) => DayOffReason;
  settings?: QuoteSettings;
}

const STEP_HEX_COLORS = [
  { bg: '#6366f1', text: '#ffffff', lightBg: '#eef2ff', border: '#c7d2fe' },
  { bg: '#3b82f6', text: '#ffffff', lightBg: '#eff6ff', border: '#bfdbfe' },
  { bg: '#06b6d4', text: '#0f172a', lightBg: '#ecfeff', border: '#a5f3fc' },
  { bg: '#14b8a6', text: '#ffffff', lightBg: '#f0fdfa', border: '#99f6e4' },
  { bg: '#10b981', text: '#ffffff', lightBg: '#ecfdf5', border: '#a7f3d0' },
  { bg: '#f59e0b', text: '#0f172a', lightBg: '#fffbeb', border: '#fde68a' },
  { bg: '#f97316', text: '#ffffff', lightBg: '#fff7ed', border: '#fed7aa' },
  { bg: '#f43f5e', text: '#ffffff', lightBg: '#fff1f2', border: '#fecdd3' },
  { bg: '#a855f7', text: '#ffffff', lightBg: '#faf5ff', border: '#e9d5ff' }
];

const WEEKDAY_LABELS = ['日', '一', '二', '三', '四', '五', '六'];

interface MonthBlockData {
  year: number;
  month: number;
  monthPadded: string;
  monthStartStr: string;
  monthEndStr: string;
  monthDays: Array<{
    day: number;
    dateStr: string;
    weekday: number;
    weekdayLabel: string;
    isToday: boolean;
    offReason: DayOffReason;
  }>;
  calendarWeeks: Array<
    Array<{
      day: number;
      dateStr: string;
      weekday: number;
      weekdayLabel: string;
      isToday: boolean;
      offReason: DayOffReason;
    } | null>
  >;
}

export default function EngineeringCalendarExportModal({
  isOpen,
  onClose,
  initialYear,
  initialMonth,
  initialTeamFilter = 'all',
  initialSiteId = 'all',
  engProjectTimelines,
  engineeringTeams,
  teamsById,
  getEngDayOffReason,
  settings
}: EngineeringCalendarExportModalProps) {
  const [targetYear, setTargetYear] = useState<number>(initialYear);
  const [targetMonth, setTargetMonth] = useState<number>(initialMonth);
  const [teamFilter, setTeamFilter] = useState<string>(initialTeamFilter);
  const [siteFilter, setSiteFilter] = useState<string>(initialSiteId || 'all');
  const [rangeMode, setRangeMode] = useState<'single_month' | 'full_project'>(
    initialSiteId && initialSiteId !== 'all' ? 'full_project' : 'single_month'
  );
  const [layoutMode, setLayoutMode] = useState<'calendar' | 'matrix'>('calendar');
  const [includeSummaryTable, setIncludeSummaryTable] = useState<boolean>(true);
  const [isGeneratingImage, setIsGeneratingImage] = useState<boolean>(false);

  const printSheetRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isOpen) {
      const nextSiteId = initialSiteId || 'all';
      setSiteFilter(nextSiteId);
      setTeamFilter(nextSiteId !== 'all' ? 'all' : initialTeamFilter || 'all');
      if (nextSiteId !== 'all') {
        const matchedProj = engProjectTimelines.find(p => p.quote.id === nextSiteId);
        if (matchedProj && matchedProj.projectStartDate) {
          const [yStr, mStr] = matchedProj.projectStartDate.split('-');
          const yNum = Number(yStr);
          const mNum = Number(mStr);
          if (yNum && mNum) {
            setTargetYear(yNum);
            setTargetMonth(mNum);
          } else {
            setTargetYear(initialYear);
            setTargetMonth(initialMonth);
          }
        } else {
          setTargetYear(initialYear);
          setTargetMonth(initialMonth);
        }
        setRangeMode('full_project');
      } else {
        setTargetYear(initialYear);
        setTargetMonth(initialMonth);
        setRangeMode('single_month');
      }
    }
  }, [isOpen, initialYear, initialMonth, initialTeamFilter, initialSiteId, engProjectTimelines]);

  const companyName = settings?.companyName || '築匠 ArtisanStudio';
  const todayStr = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }, []);

  // All scheduled projects sorted for site selector
  const sortedSiteOptions = useMemo(() => {
    return [...engProjectTimelines].sort((a, b) => {
      if (a.isActiveToday !== b.isActiveToday) return a.isActiveToday ? -1 : 1;
      if (a.isAllDone !== b.isAllDone) return a.isAllDone ? 1 : -1;
      return a.projectStartDate.localeCompare(b.projectStartDate);
    });
  }, [engProjectTimelines]);

  const selectedUnitProject = useMemo(() => {
    if (siteFilter === 'all') return null;
    return engProjectTimelines.find(p => p.quote.id === siteFilter) || null;
  }, [siteFilter, engProjectTimelines]);

  const isSingleUnitMode = Boolean(selectedUnitProject);

  // Handle site dropdown change inside modal
  const handleChangeSiteFilter = (nextSiteId: string) => {
    setSiteFilter(nextSiteId);
    if (nextSiteId === 'all') {
      setRangeMode('single_month');
    } else {
      const proj = engProjectTimelines.find(p => p.quote.id === nextSiteId);
      if (proj) {
        // If current target month has no steps for this project, jump to project start month
        const daysInCur = new Date(targetYear, targetMonth, 0).getDate();
        const curStart = `${targetYear}-${String(targetMonth).padStart(2, '0')}-01`;
        const curEnd = `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(daysInCur).padStart(2, '0')}`;
        const hasInCurrentMonth = proj.steps.some(s => s.startDate <= curEnd && s.endDate >= curStart);
        if (!hasInCurrentMonth && proj.projectStartDate) {
          const [yStr, mStr] = proj.projectStartDate.split('-');
          const yNum = Number(yStr);
          const mNum = Number(mStr);
          if (yNum && mNum) {
            setTargetYear(yNum);
            setTargetMonth(mNum);
          }
        }
      }
    }
  };

  // Determine which months to display: either 1 selected month or all months spanned by selectedUnitProject
  const activeMonthsList = useMemo(() => {
    const buildMonth = (y: number, m: number): MonthBlockData => {
      const mPad = String(m).padStart(2, '0');
      const dCount = new Date(y, m, 0).getDate();
      const monthDays: MonthBlockData['monthDays'] = [];
      for (let d = 1; d <= dCount; d++) {
        const dt = new Date(y, m - 1, d);
        const dateStr = `${y}-${mPad}-${String(d).padStart(2, '0')}`;
        const weekday = dt.getDay();
        monthDays.push({
          day: d,
          dateStr,
          weekday,
          weekdayLabel: WEEKDAY_LABELS[weekday],
          isToday: dateStr === todayStr,
          offReason: getEngDayOffReason(dateStr)
        });
      }
      const firstWeekday = new Date(y, m - 1, 1).getDay();
      const cells: Array<MonthBlockData['monthDays'][number] | null> = [];
      for (let i = 0; i < firstWeekday; i++) cells.push(null);
      monthDays.forEach(item => cells.push(item));
      while (cells.length % 7 !== 0) cells.push(null);

      const calendarWeeks: MonthBlockData['calendarWeeks'] = [];
      for (let i = 0; i < cells.length; i += 7) {
        calendarWeeks.push(cells.slice(i, i + 7));
      }

      return {
        year: y,
        month: m,
        monthPadded: mPad,
        monthStartStr: `${y}-${mPad}-01`,
        monthEndStr: `${y}-${mPad}-${String(dCount).padStart(2, '0')}`,
        monthDays,
        calendarWeeks
      };
    };

    if (isSingleUnitMode && rangeMode === 'full_project' && selectedUnitProject) {
      const [sY, sM] = selectedUnitProject.projectStartDate.split('-').map(Number);
      const [eY, eM] = selectedUnitProject.projectEndDate.split('-').map(Number);
      if (sY && sM && eY && eM) {
        const blocks: MonthBlockData[] = [];
        let curY = sY;
        let curM = sM;
        let guard = 0;
        while ((curY < eY || (curY === eY && curM <= eM)) && guard < 24) {
          blocks.push(buildMonth(curY, curM));
          if (curM === 12) {
            curY += 1;
            curM = 1;
          } else {
            curM += 1;
          }
          guard++;
        }
        if (blocks.length > 0) return blocks;
      }
    }

    return [buildMonth(targetYear, targetMonth)];
  }, [isSingleUnitMode, rangeMode, selectedUnitProject, targetYear, targetMonth, todayStr, getEngDayOffReason]);

  const monthPadded = String(targetMonth).padStart(2, '0');
  const rangeStartStr = activeMonthsList[0]?.monthStartStr || `${targetYear}-${monthPadded}-01`;
  const rangeEndStr = activeMonthsList[activeMonthsList.length - 1]?.monthEndStr || `${targetYear}-${monthPadded}-31`;

  const stepMatchesTeamFilter = (step: ExportEngStep) => {
    const ids = getStepAssignedTeamIds(step);
    const hasAny = ids.length > 0 || Boolean(step.teamName) || Boolean(step.teamNames?.length);
    if (teamFilter === 'all') return true;
    if (teamFilter === 'assigned_only') return hasAny;
    if (teamFilter === 'unassigned') return !hasAny;
    return ids.includes(teamFilter);
  };

  // Projects & steps overlapping the active range and matching site + team filters
  const filteredRangeProjects = useMemo(() => {
    const source = selectedUnitProject ? [selectedUnitProject] : engProjectTimelines;
    return source
      .map(proj => {
        const matchedSteps = proj.steps.filter(
          s => s.startDate <= rangeEndStr && s.endDate >= rangeStartStr && stepMatchesTeamFilter(s)
        );
        if (matchedSteps.length === 0) return null;
        return {
          ...proj,
          steps: matchedSteps
        };
      })
      .filter((p): p is ExportEngProjectTimeline => p !== null)
      .sort((a, b) => a.projectStartDate.localeCompare(b.projectStartDate));
  }, [selectedUnitProject, engProjectTimelines, rangeStartStr, rangeEndStr, teamFilter]);

  // All flattened days across activeMonthsList
  const allRangeDays = useMemo(() => activeMonthsList.flatMap(m => m.monthDays), [activeMonthsList]);

  // Day-by-day step entries (working days only)
  const dayEntriesMap = useMemo(() => {
    const map: Record<
      string,
      Array<{
        quote: Quotation;
        step: ExportEngStep;
        team?: EngineeringTeam;
        teamsList: ResolvedStepTeamInfo[];
        resolvedTeamName: string;
        teamColor: string;
      }>
    > = {};

    allRangeDays.forEach(dayObj => {
      if (dayObj.offReason.isNonWorking) {
        map[dayObj.dateStr] = [];
        return;
      }
      const items: Array<{
        quote: Quotation;
        step: ExportEngStep;
        team?: EngineeringTeam;
        teamsList: ResolvedStepTeamInfo[];
        resolvedTeamName: string;
        teamColor: string;
      }> = [];
      filteredRangeProjects.forEach(proj => {
        proj.steps.forEach(step => {
          if (dayObj.dateStr >= step.startDate && dayObj.dateStr <= step.endDate) {
            const teamsList = resolveStepAssignedTeams(step, teamsById);
            const firstTeam = teamsList[0];
            items.push({
              quote: proj.quote,
              step,
              team: firstTeam?.team,
              teamsList,
              resolvedTeamName: teamsList.map(t => t.name).join('、'),
              teamColor: firstTeam?.color || '#64748b'
            });
          }
        });
      });
      map[dayObj.dateStr] = items;
    });

    return map;
  }, [allRangeDays, filteredRangeProjects, teamsById]);

  // Summary grouped by engineering team (plus unassigned)
  const teamSummaryGroups = useMemo(() => {
    const groupsMap: Record<
      string,
      {
        key: string;
        team?: EngineeringTeam;
        teamName: string;
        teamColor: string;
        trade: string;
        leaderPhone: string;
        workDaysSet: Set<string>;
        entries: Array<{
          quote: Quotation;
          step: ExportEngStep;
          rangeWorkDays: number;
          rangeFirstDate: string;
          rangeLastDate: string;
        }>;
      }
    > = {};

    filteredRangeProjects.forEach(proj => {
      proj.steps.forEach(step => {
        const resolvedTeams = resolveStepAssignedTeams(step, teamsById);
        const targets: Array<{
          key: string;
          team?: EngineeringTeam;
          teamName: string;
          teamColor: string;
        }> =
          resolvedTeams.length > 0
            ? resolvedTeams.map(rt => ({
                key: rt.id || `named:${rt.name}`,
                team: rt.team,
                teamName: rt.name,
                teamColor: rt.color
              }))
            : [
                {
                  key: '__unassigned__',
                  team: undefined,
                  teamName: '未指派工程團隊',
                  teamColor: '#94a3b8'
                }
              ];

        const activeDates = allRangeDays
          .filter(d => !d.offReason.isNonWorking && d.dateStr >= step.startDate && d.dateStr <= step.endDate)
          .map(d => d.dateStr);

        targets.forEach(target => {
          if (!groupsMap[target.key]) {
            groupsMap[target.key] = {
              key: target.key,
              team: target.team,
              teamName: target.teamName,
              teamColor: target.teamColor,
              trade: target.team?.trade || (target.key === '__unassigned__' ? '待安排' : ''),
              leaderPhone: [target.team?.leaderName, target.team?.phone].filter(Boolean).join(' · '),
              workDaysSet: new Set<string>(),
              entries: []
            };
          }
          activeDates.forEach(ds => groupsMap[target.key].workDaysSet.add(ds));
          groupsMap[target.key].entries.push({
            quote: proj.quote,
            step,
            rangeWorkDays: activeDates.length,
            rangeFirstDate: activeDates[0] || step.startDate,
            rangeLastDate: activeDates[activeDates.length - 1] || step.endDate
          });
        });
      });
    });

    return Object.values(groupsMap).sort((a, b) => {
      if (a.key === '__unassigned__') return 1;
      if (b.key === '__unassigned__') return -1;
      return b.workDaysSet.size - a.workDaysSet.size || a.teamName.localeCompare(b.teamName, 'zh-HK');
    });
  }, [filteredRangeProjects, teamsById, allRangeDays]);

  const activeWorkDaysCount = useMemo(() => {
    return allRangeDays.filter(d => !d.offReason.isNonWorking && (dayEntriesMap[d.dateStr]?.length || 0) > 0).length;
  }, [allRangeDays, dayEntriesMap]);

  const filterBadgeLabel = useMemo(() => {
    if (teamFilter === 'all') return '全部工程團隊及未指派項目';
    if (teamFilter === 'assigned_only') return '所有已指派工程團隊';
    if (teamFilter === 'unassigned') return '僅未指派團隊項目';
    const t = teamsById[teamFilter];
    return t ? `${t.name}（${t.trade}）` : '指定團隊';
  }, [teamFilter, teamsById]);

  // Title / Filename prefixes
  const titlePeriodLabel = useMemo(() => {
    if (activeMonthsList.length > 1) {
      const first = activeMonthsList[0];
      const last = activeMonthsList[activeMonthsList.length - 1];
      return `${first.year}年${first.monthPadded}月 至 ${last.year}年${last.monthPadded}月`;
    }
    return `${targetYear}年 ${monthPadded}月`;
  }, [activeMonthsList, targetYear, monthPadded]);

  const exportFileBaseName = useMemo(() => {
    const periodSlug =
      activeMonthsList.length > 1
        ? `${activeMonthsList[0].year}${activeMonthsList[0].monthPadded}-${activeMonthsList[activeMonthsList.length - 1].year}${activeMonthsList[activeMonthsList.length - 1].monthPadded}`
        : `${targetYear}年${monthPadded}月`;

    if (selectedUnitProject) {
      const unitCode = (selectedUnitProject.quote.internalNumber || selectedUnitProject.quote.id).replace(/[\\/:*?"<>|]/g, '_');
      const unitAddr = (selectedUnitProject.quote.address || selectedUnitProject.quote.customerName || '')
        .slice(0, 18)
        .replace(/[\\/:*?"<>|\s]/g, '_');
      return `${unitCode}${unitAddr ? `_${unitAddr}` : ''}_工程項目及團隊日曆_${periodSlug}`;
    }
    return `工程日曆_工程團隊_${periodSlug}`;
  }, [activeMonthsList, targetYear, monthPadded, selectedUnitProject]);

  const handlePrevMonth = () => {
    if (targetMonth === 1) {
      setTargetYear(y => y - 1);
      setTargetMonth(12);
    } else {
      setTargetMonth(m => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (targetMonth === 12) {
      setTargetYear(y => y + 1);
      setTargetMonth(1);
    } else {
      setTargetMonth(m => m + 1);
    }
  };

  const handleGoCurrentMonth = () => {
    const now = new Date();
    setTargetYear(now.getFullYear());
    setTargetMonth(now.getMonth() + 1);
  };

  // Isolated A4 Landscape Print / Save as PDF
  const handlePrintCalendar = () => {
    if (!printSheetRef.current) return;
    const content = printSheetRef.current.outerHTML;

    const oldIframe = document.getElementById('eng-calendar-export-print-iframe');
    if (oldIframe) oldIframe.remove();

    const iframe = document.createElement('iframe');
    iframe.id = 'eng-calendar-export-print-iframe';
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);

    const doc = iframe.contentWindow?.document;
    if (!doc) return;

    doc.open();
    doc.write(`<!DOCTYPE html>
<html lang="zh-HK">
<head>
  <meta charset="utf-8" />
  <title>${exportFileBaseName}</title>
  <style>
    @page {
      size: A4 landscape;
      margin: 6mm 7mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    body {
      margin: 0;
      padding: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang HK", "Microsoft JhengHei", Arial, sans-serif;
      background: #ffffff;
      color: #0f172a;
    }
    table { border-collapse: collapse; }
    tr { page-break-inside: avoid; break-inside: avoid; }
    .cal-month-block { page-break-inside: avoid; break-inside: avoid; }
  </style>
</head>
<body>
  ${content}
</body>
</html>`);
    doc.close();

    setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch (e) {
        console.error('Print iframe failed:', e);
      }
    }, 250);
  };

  // Download PNG via html2canvas
  const handleDownloadPNG = async () => {
    if (!printSheetRef.current) return;
    try {
      setIsGeneratingImage(true);
      const canvas = await html2canvas(printSheetRef.current, {
        scale: 2,
        useCORS: true,
        logging: false,
        backgroundColor: '#ffffff'
      });
      const url = canvas.toDataURL('image/png');
      const link = document.createElement('a');
      link.download = `${exportFileBaseName}.png`;
      link.href = url;
      document.body.appendChild(link);
      link.click();
      setTimeout(() => link.remove(), 200);
    } catch (err) {
      console.error('Download engineering calendar PNG failed:', err);
      handlePrintCalendar();
    } finally {
      setIsGeneratingImage(false);
    }
  };

  // Export standalone HTML file
  const handleExportHTML = () => {
    if (!printSheetRef.current) return;
    const sheetHtml = printSheetRef.current.outerHTML;
    const htmlDoc = `<!DOCTYPE html>
<html lang="zh-HK">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${exportFileBaseName} | ${companyName}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 16px;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang HK", "Microsoft JhengHei", Arial, sans-serif;
      background: #f1f5f9;
      color: #0f172a;
    }
    .toolbar {
      max-width: 1120px;
      margin: 0 auto 12px auto;
      background: #0f172a;
      color: #ffffff;
      padding: 10px 16px;
      border-radius: 12px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      font-size: 13px;
    }
    .print-btn {
      background: #d97706;
      color: #ffffff;
      border: none;
      padding: 6px 14px;
      border-radius: 8px;
      font-weight: 700;
      cursor: pointer;
      font-size: 12px;
    }
    .sheet-wrap {
      max-width: 1120px;
      margin: 0 auto;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 12px;
      padding: 18px;
      overflow-x: auto;
    }
    @media print {
      @page { size: A4 landscape; margin: 6mm 7mm; }
      body { background: #ffffff; padding: 0; }
      .toolbar { display: none !important; }
      .sheet-wrap { max-width: none; border: none; padding: 0; border-radius: 0; }
      * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <span><strong>${companyName}</strong> · ${selectedUnitProject ? `${selectedUnitProject.quote.internalNumber || selectedUnitProject.quote.id} ${selectedUnitProject.quote.address}` : '工程日期及工程團隊日曆'} (${titlePeriodLabel})</span>
    <button class="print-btn" onclick="window.print()">列印 / 另存 PDF</button>
  </div>
  <div class="sheet-wrap">
    ${sheetHtml}
  </div>
</body>
</html>`;

    const blob = new Blob([htmlDoc], { type: 'text/html;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${exportFileBaseName}.html`;
    document.body.appendChild(link);
    link.click();
    setTimeout(() => {
      link.remove();
      URL.revokeObjectURL(url);
    }, 200);
  };

  // Export Excel (.xlsx)
  const handleExportExcel = () => {
    const wb = XLSX.utils.book_new();

    const dailyRows: Array<Record<string, string | number>> = [];
    allRangeDays.forEach(d => {
      const entries = dayEntriesMap[d.dateStr] || [];
      if (d.offReason.isNonWorking) {
        dailyRows.push({
          日期: d.dateStr,
          星期: `週${d.weekdayLabel}`,
          狀態: d.offReason.label || '休息日',
          單號: selectedUnitProject ? selectedUnitProject.quote.internalNumber || selectedUnitProject.quote.id : '-',
          工地地址: selectedUnitProject ? selectedUnitProject.quote.address || selectedUnitProject.quote.customerName : '-',
          施工工序: '-',
          工程團隊: '-',
          領班及電話: '-'
        });
      } else if (entries.length === 0) {
        dailyRows.push({
          日期: d.dateStr,
          星期: `週${d.weekdayLabel}`,
          狀態: '無排定工程',
          單號: selectedUnitProject ? selectedUnitProject.quote.internalNumber || selectedUnitProject.quote.id : '-',
          工地地址: selectedUnitProject ? selectedUnitProject.quote.address || selectedUnitProject.quote.customerName : '-',
          施工工序: '-',
          工程團隊: '-',
          領班及電話: '-'
        });
      } else {
        entries.forEach(item => {
          dailyRows.push({
            日期: d.dateStr,
            星期: `週${d.weekdayLabel}`,
            狀態: '施工日',
            單號: item.quote.internalNumber || item.quote.id,
            工地地址: item.quote.address || item.quote.customerName || '-',
            施工工序: `#${item.step.stepIndex + 1} ${item.step.stepName} (${item.step.days}天)`,
            工程團隊: item.resolvedTeamName || '未指派',
            領班及電話:
              item.teamsList
                .map(rt => [rt.team?.leaderName, rt.team?.phone].filter(Boolean).join(' '))
                .filter(Boolean)
                .join(' / ') || '-'
          });
        });
      }
    });

    const wsDaily = XLSX.utils.json_to_sheet(dailyRows);
    wsDaily['!cols'] = [
      { wch: 12 },
      { wch: 8 },
      { wch: 16 },
      { wch: 16 },
      { wch: 30 },
      { wch: 26 },
      { wch: 18 },
      { wch: 20 }
    ];
    XLSX.utils.book_append_sheet(wb, wsDaily, '每日工程及團隊日曆');

    const summaryRows: Array<Record<string, string | number>> = [];
    if (selectedUnitProject) {
      selectedUnitProject.steps
        .filter(stepMatchesTeamFilter)
        .forEach(st => {
          const resolvedTeams = resolveStepAssignedTeams(st, teamsById);
          const teamName = resolvedTeams.map(rt => rt.name).join('、') || '未指派工程團隊';
          const tradeText = resolvedTeams.map(rt => rt.team?.trade).filter(Boolean).join('、') || '-';
          const leaderText =
            resolvedTeams
              .map(rt => [rt.team?.leaderName, rt.team?.phone].filter(Boolean).join(' '))
              .filter(Boolean)
              .join(' / ') || '-';
          summaryRows.push({
            序號: `#${st.stepIndex + 1}`,
            工程項目: st.stepName,
            施工日期: `${st.startDate} ~ ${st.endDate}`,
            工作天數: st.days,
            工程團隊: teamName,
            專業工種: tradeText,
            領班及聯絡: leaderText,
            進度狀態: st.isCurrent ? '進行中' : st.isDone ? '已完成' : '待施工'
          });
        });
    } else {
      teamSummaryGroups.forEach(group => {
        group.entries.forEach(entry => {
          summaryRows.push({
            工程團隊: group.teamName,
            專業工種: group.trade || '-',
            領班及聯絡: group.leaderPhone || '-',
            合約單號: entry.quote.internalNumber || entry.quote.id,
            客戶名稱: entry.quote.customerName || '-',
            工地地址: entry.quote.address || '-',
            施工工序: entry.step.stepName,
            全工序日期: `${entry.step.startDate} ~ ${entry.step.endDate}`,
            區間工作天數: entry.rangeWorkDays
          });
        });
      });
    }

    if (summaryRows.length > 0) {
      const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
      wsSummary['!cols'] = selectedUnitProject
        ? [
            { wch: 8 },
            { wch: 26 },
            { wch: 24 },
            { wch: 10 },
            { wch: 18 },
            { wch: 14 },
            { wch: 22 },
            { wch: 10 }
          ]
        : [
            { wch: 18 },
            { wch: 14 },
            { wch: 20 },
            { wch: 16 },
            { wch: 16 },
            { wch: 30 },
            { wch: 22 },
            { wch: 24 },
            { wch: 12 }
          ];
      XLSX.utils.book_append_sheet(wb, wsSummary, selectedUnitProject ? '單位工程項目及團隊總表' : '工程團隊派工彙總');
    }

    XLSX.writeFile(wb, `${exportFileBaseName}.xlsx`);
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4 animate-fade-in"
      onClick={onClose}
    >
      <div
        className="bg-white w-full max-w-[1240px] max-h-[94vh] rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden text-left"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="bg-slate-900 text-white px-4 py-3 flex flex-wrap items-center justify-between gap-2.5 shrink-0 border-b border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-amber-500/20 border border-amber-400/40 text-amber-300 flex items-center justify-center shrink-0">
              {isSingleUnitMode ? <Building2 className="w-4 h-4" /> : <CalendarIcon className="w-4 h-4" />}
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-black text-white truncate">
                {isSingleUnitMode
                  ? `單一單位工程項目及團隊日曆 · ${selectedUnitProject?.quote.internalNumber || selectedUnitProject?.quote.id}`
                  : '匯出工程日曆（顯示工程日期及工程團隊）'}
              </h3>
              <p className="text-[11px] text-slate-300 truncate">
                {isSingleUnitMode
                  ? `${selectedUnitProject?.quote.address || selectedUnitProject?.quote.customerName}｜支援單月或全工期全部月份一鍵匯出`
                  : '支援切換「全部工地」或「單一單位」，並匯出 PDF、PNG 圖片、獨立 HTML 網頁或 Excel 排期表'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors cursor-pointer shrink-0"
            title="關閉"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Filter & Export Controls Bar */}
        <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            {/* Site / Unit Selector (All vs Single Unit) */}
            <select
              value={siteFilter}
              onChange={(e) => handleChangeSiteFilter(e.target.value)}
              className={`px-2.5 py-1.5 text-xs font-bold border rounded-lg bg-white focus:outline-none focus:border-amber-500 cursor-pointer max-w-[260px] ${
                isSingleUnitMode
                  ? 'border-amber-400 text-amber-900 bg-amber-50/40'
                  : 'border-slate-200 text-slate-700'
              }`}
              title="選擇顯示全部工地或單一單位"
            >
              <option value="all">🏗️ 全部工地單位 ({sortedSiteOptions.length} 處)</option>
              {sortedSiteOptions.map(proj => {
                const code = proj.quote.internalNumber || proj.quote.id;
                const addr = proj.quote.address || proj.quote.customerName || '';
                return (
                  <option key={proj.quote.id} value={proj.quote.id}>
                    🏠 {code}｜{addr}
                  </option>
                );
              })}
            </select>

            {/* Range Mode Toggle when Single Unit is Selected */}
            {isSingleUnitMode && (
              <div className="flex items-center bg-white border border-amber-300 rounded-lg p-0.5 shadow-3xs">
                <button
                  type="button"
                  onClick={() => setRangeMode('full_project')}
                  className={`px-2.5 py-1 text-xs font-bold rounded-md cursor-pointer transition-colors ${
                    rangeMode === 'full_project'
                      ? 'bg-amber-600 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title="連續顯示此單位從開工到完工的全部月份日曆"
                >
                  全工期月份
                </button>
                <button
                  type="button"
                  onClick={() => setRangeMode('single_month')}
                  className={`px-2.5 py-1 text-xs font-bold rounded-md cursor-pointer transition-colors ${
                    rangeMode === 'single_month'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  僅看單月
                </button>
              </div>
            )}

            {/* Month Switcher (shown in single_month mode or when all sites selected) */}
            {(!isSingleUnitMode || rangeMode === 'single_month') && (
              <div className="flex items-center bg-white border border-slate-200 rounded-lg p-0.5 shadow-3xs">
                <button
                  type="button"
                  onClick={handlePrevMonth}
                  className="p-1.5 rounded-md hover:bg-slate-100 text-slate-600 cursor-pointer"
                  title="上個月"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="px-2.5 text-xs font-extrabold text-slate-800 font-mono tabular-nums whitespace-nowrap">
                  {targetYear}年 {monthPadded}月
                </span>
                <button
                  type="button"
                  onClick={handleNextMonth}
                  className="p-1.5 rounded-md hover:bg-slate-100 text-slate-600 cursor-pointer"
                  title="下個月"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleGoCurrentMonth}
                  className="ml-0.5 px-2 py-1 text-[11px] font-bold text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-md cursor-pointer"
                >
                  本月
                </button>
              </div>
            )}

            {/* Layout Switcher */}
            <div className="flex items-center bg-white border border-slate-200 rounded-lg p-0.5 shadow-3xs">
              <button
                type="button"
                onClick={() => setLayoutMode('calendar')}
                className={`px-2.5 py-1 text-xs font-bold rounded-md flex items-center gap-1 cursor-pointer transition-colors ${
                  layoutMode === 'calendar'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Grid className="w-3.5 h-3.5" />
                <span>標準月曆</span>
              </button>
              <button
                type="button"
                onClick={() => setLayoutMode('matrix')}
                className={`px-2.5 py-1 text-xs font-bold rounded-md flex items-center gap-1 cursor-pointer transition-colors ${
                  layoutMode === 'matrix'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Columns className="w-3.5 h-3.5" />
                <span>橫向排期矩陣</span>
              </button>
            </div>

            {/* Team Filter */}
            <select
              value={teamFilter}
              onChange={(e) => setTeamFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-bold border border-slate-200 rounded-lg bg-white text-slate-700 focus:outline-none focus:border-amber-500 cursor-pointer"
            >
              <option value="all">全部團隊（含未指派）</option>
              <option value="assigned_only">僅顯示已指派團隊</option>
              <option value="unassigned">僅顯示未指派團隊</option>
              {engineeringTeams.map(t => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.trade})
                </option>
              ))}
            </select>

            {/* Include Summary Table Checkbox */}
            <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeSummaryTable}
                onChange={(e) => setIncludeSummaryTable(e.target.checked)}
                className="accent-amber-600 w-3.5 h-3.5 cursor-pointer"
              />
              <span>{isSingleUnitMode ? '附帶工程項目明細表' : '附帶團隊派工明細表'}</span>
            </label>
          </div>

          {/* Export Action Buttons */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handlePrintCalendar}
              className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shadow-3xs transition-colors"
            >
              <Printer className="w-3.5 h-3.5 text-amber-400" />
              <span>列印 / 另存 PDF</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadPNG}
              disabled={isGeneratingImage}
              className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 disabled:bg-amber-300 text-white rounded-lg text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shadow-3xs transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isGeneratingImage ? '生成圖片中...' : '匯出 PNG'}</span>
            </button>
            <button
              type="button"
              onClick={handleExportHTML}
              className="px-2.5 py-1.5 bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <FileText className="w-3.5 h-3.5 text-indigo-600" />
              <span>HTML</span>
            </button>
            <button
              type="button"
              onClick={handleExportExcel}
              className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-3xs transition-colors"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Excel</span>
            </button>
          </div>
        </div>

        {/* Printable / Exportable Preview Area (explicit hex inline styles for 100% html2canvas & print compatibility) */}
        <div className="flex-1 overflow-auto p-3 sm:p-5" style={{ backgroundColor: '#f1f5f9' }}>
          <div
            style={{
              backgroundColor: '#ffffff',
              border: '1px solid #cbd5e1',
              borderRadius: '12px',
              padding: '16px',
              overflowX: 'auto'
            }}
          >
            <div
              ref={printSheetRef}
              style={{
                minWidth: layoutMode === 'matrix' ? '1040px' : '880px',
                backgroundColor: '#ffffff',
                color: '#0f172a',
                fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang HK", "Microsoft JhengHei", sans-serif'
              }}
            >
              {/* Sheet Header */}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  gap: '16px',
                  borderBottom: '2px solid #0f172a',
                  paddingBottom: '10px',
                  marginBottom: '12px'
                }}
              >
                {isSingleUnitMode && selectedUnitProject ? (
                  <div>
                    <div style={{ fontSize: '11px', fontWeight: 800, color: '#b45309', letterSpacing: '0.03em' }}>
                      {companyName} · 單一單位工程項目及工程團隊施工日曆
                    </div>
                    <div style={{ fontSize: '20px', fontWeight: 900, color: '#0f172a', marginTop: '2px' }}>
                      {selectedUnitProject.quote.address || selectedUnitProject.quote.customerName}
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        gap: '12px',
                        fontSize: '11px',
                        color: '#334155',
                        marginTop: '4px',
                        fontWeight: 600
                      }}
                    >
                      <span>
                        單號：<strong style={{ color: '#0f172a', fontFamily: 'monospace' }}>{selectedUnitProject.quote.internalNumber || selectedUnitProject.quote.id}</strong>
                      </span>
                      <span>
                        客戶：<strong style={{ color: '#0f172a' }}>{selectedUnitProject.quote.customerName}</strong>
                      </span>
                      {(selectedUnitProject.quote.assignedTo || selectedUnitProject.quote.designer) && (
                        <span>
                          負責設計師：<strong style={{ color: '#0f172a' }}>{selectedUnitProject.quote.assignedTo || selectedUnitProject.quote.designer}</strong>
                        </span>
                      )}
                      <span>
                        總工期：<strong style={{ color: '#0f172a', fontFamily: 'monospace' }}>{selectedUnitProject.projectStartDate} ~ {selectedUnitProject.projectEndDate}</strong>
                      </span>
                    </div>
                  </div>
                ) : (
                  <div>
                    <div style={{ fontSize: '11px', fontWeight: 800, color: '#64748b', letterSpacing: '0.04em' }}>
                      {companyName} · 工程排期及施工團隊派工月曆
                    </div>
                    <div style={{ fontSize: '20px', fontWeight: 900, color: '#0f172a', marginTop: '2px' }}>
                      {titlePeriodLabel} 工程日曆
                    </div>
                    <div style={{ fontSize: '11px', color: '#475569', marginTop: '4px', fontWeight: 600 }}>
                      篩選範圍：<strong style={{ color: '#0f172a' }}>{filterBadgeLabel}</strong>
                    </div>
                  </div>
                )}

                <div style={{ textAlign: 'right', flexShrink: 0 }}>
                  <div style={{ fontSize: '13px', fontWeight: 900, color: '#0f172a' }}>
                    {titlePeriodLabel}
                  </div>
                  <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#334155', marginTop: '3px' }}>
                    {isSingleUnitMode && selectedUnitProject ? (
                      <>
                        工程項目：<strong style={{ color: '#0f172a' }}>{selectedUnitProject.steps.filter(stepMatchesTeamFilter).length}</strong> 項 ｜ 施工日數：
                        <strong style={{ color: '#b45309' }}>{activeWorkDaysCount}</strong> 天 ｜ 工程團隊：
                        <strong style={{ color: '#0369a1' }}>
                          {teamSummaryGroups.filter(g => g.key !== '__unassigned__').length}
                        </strong>{' '}
                        組
                      </>
                    ) : (
                      <>
                        涉及工地：<strong style={{ color: '#0f172a' }}>{filteredRangeProjects.length}</strong> 處 ｜ 施工日數：
                        <strong style={{ color: '#b45309' }}>{activeWorkDaysCount}</strong> 天 ｜ 參與團隊：
                        <strong style={{ color: '#0369a1' }}>
                          {teamSummaryGroups.filter(g => g.key !== '__unassigned__').length}
                        </strong>{' '}
                        組
                      </>
                    )}
                  </div>
                  <div style={{ fontSize: '10px', color: '#64748b', marginTop: '3px' }}>
                    製表日期：{todayStr}
                  </div>
                </div>
              </div>

              {/* Active Teams Color Legend */}
              {teamSummaryGroups.length > 0 && (
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    gap: '6px',
                    marginBottom: '12px',
                    padding: '8px 10px',
                    backgroundColor: '#f8fafc',
                    border: '1px solid #e2e8f0',
                    borderRadius: '8px'
                  }}
                >
                  <span style={{ fontSize: '11px', fontWeight: 800, color: '#334155', marginRight: '4px' }}>
                    {isSingleUnitMode ? '本單位參與工程團隊：' : '本月工程團隊圖例：'}
                  </span>
                  {teamSummaryGroups.map(group => (
                    <span
                      key={group.key}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px',
                        padding: '3px 8px',
                        borderRadius: '6px',
                        fontSize: '11px',
                        fontWeight: 700,
                        backgroundColor: '#ffffff',
                        border: `1px solid ${group.teamColor}`,
                        color: '#0f172a'
                      }}
                    >
                      <span
                        style={{
                          width: '8px',
                          height: '8px',
                          borderRadius: '9999px',
                          backgroundColor: group.teamColor,
                          display: 'inline-block',
                          flexShrink: 0
                        }}
                      />
                      <span>{group.teamName}</span>
                      {group.trade && (
                        <span style={{ fontSize: '10px', color: '#64748b' }}>({group.trade})</span>
                      )}
                      {group.leaderPhone && isSingleUnitMode && (
                        <span style={{ fontSize: '10px', color: '#475569' }}>· {group.leaderPhone}</span>
                      )}
                      <span style={{ fontSize: '10px', color: '#b45309', fontWeight: 800 }}>
                        {group.workDaysSet.size}天
                      </span>
                    </span>
                  ))}
                </div>
              )}

              {/* VIEW A: 7-Column Standard Monthly Calendar (supports single month or full-project multi-month blocks) */}
              {layoutMode === 'calendar' ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                  {activeMonthsList.map(monthBlock => (
                    <div key={`${monthBlock.year}-${monthBlock.monthPadded}`} className="cal-month-block">
                      {activeMonthsList.length > 1 && (
                        <div
                          style={{
                            fontSize: '13px',
                            fontWeight: 900,
                            color: '#0f172a',
                            backgroundColor: '#f1f5f9',
                            border: '1px solid #cbd5e1',
                            borderBottom: 'none',
                            padding: '6px 10px',
                            borderTopLeftRadius: '6px',
                            borderTopRightRadius: '6px'
                          }}
                        >
                          📅 {monthBlock.year}年 {monthBlock.monthPadded}月
                        </div>
                      )}
                      <table
                        style={{
                          width: '100%',
                          borderCollapse: 'collapse',
                          tableLayout: 'fixed',
                          border: '1px solid #cbd5e1'
                        }}
                      >
                        <thead>
                          <tr style={{ backgroundColor: '#0f172a', color: '#ffffff' }}>
                            {['星期日 Sun', '星期一 Mon', '星期二 Tue', '星期三 Wed', '星期四 Thu', '星期五 Fri', '星期六 Sat'].map(
                              (label, idx) => (
                                <th
                                  key={label}
                                  style={{
                                    padding: '7px 4px',
                                    fontSize: '11px',
                                    fontWeight: 800,
                                    textAlign: 'center',
                                    border: '1px solid #334155',
                                    color: idx === 0 ? '#fecdd3' : idx === 6 ? '#cbd5e1' : '#ffffff'
                                  }}
                                >
                                  {label}
                                </th>
                              )
                            )}
                          </tr>
                        </thead>
                        <tbody>
                          {monthBlock.calendarWeeks.map((week, wIdx) => (
                            <tr key={wIdx}>
                              {week.map((cell, cIdx) => {
                                if (!cell) {
                                  return (
                                    <td
                                      key={`empty-${wIdx}-${cIdx}`}
                                      style={{
                                        border: '1px solid #cbd5e1',
                                        backgroundColor: '#f8fafc',
                                        height: isSingleUnitMode ? '82px' : '88px',
                                        verticalAlign: 'top',
                                        padding: '5px'
                                      }}
                                    />
                                  );
                                }

                                const isHoliday =
                                  cell.offReason.type === 'public_holiday' || cell.offReason.type === 'cny_break';
                                const isWeekend = cell.offReason.type === 'weekend';
                                const entries = dayEntriesMap[cell.dateStr] || [];

                                return (
                                  <td
                                    key={cell.dateStr}
                                    style={{
                                      border: '1px solid #cbd5e1',
                                      height: isSingleUnitMode ? '82px' : '88px',
                                      verticalAlign: 'top',
                                      padding: '5px',
                                      backgroundColor: cell.isToday
                                        ? '#fffbeb'
                                        : isHoliday
                                        ? '#fff1f2'
                                        : isWeekend
                                        ? '#f1f5f9'
                                        : '#ffffff'
                                    }}
                                  >
                                    <div
                                      style={{
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center',
                                        marginBottom: '4px',
                                        gap: '4px'
                                      }}
                                    >
                                      <span
                                        style={{
                                          fontSize: '11px',
                                          fontWeight: 800,
                                          padding: cell.isToday ? '1px 5px' : '0',
                                          borderRadius: '4px',
                                          backgroundColor: cell.isToday ? '#d97706' : 'transparent',
                                          color: cell.isToday
                                            ? '#ffffff'
                                            : isHoliday || cell.weekday === 0
                                            ? '#e11d48'
                                            : isWeekend
                                            ? '#94a3b8'
                                            : '#0f172a'
                                        }}
                                      >
                                        {cell.day}
                                      </span>
                                      {cell.offReason.label ? (
                                        <span
                                          style={{
                                            fontSize: '9px',
                                            fontWeight: 700,
                                            padding: '1px 4px',
                                            borderRadius: '3px',
                                            backgroundColor: isHoliday ? '#ffe4e6' : 'transparent',
                                            color: isHoliday ? '#be123c' : '#94a3b8'
                                          }}
                                        >
                                          {cell.offReason.shortTag || (isWeekend ? '休' : '')}
                                        </span>
                                      ) : entries.length > 0 ? (
                                        <span
                                          style={{
                                            fontSize: '9px',
                                            fontWeight: 800,
                                            color: '#475569'
                                          }}
                                        >
                                          {entries.length}項
                                        </span>
                                      ) : null}
                                    </div>

                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                                      {entries.map((entry, idx) => {
                                        const unitNo = entry.quote.internalNumber || entry.quote.id;
                                        const siteLabel = entry.quote.address || entry.quote.customerName || unitNo;
                                        const stepPalette = STEP_HEX_COLORS[entry.step.stepIndex % STEP_HEX_COLORS.length];

                                        if (isSingleUnitMode) {
                                          // Single-Unit Mode: Focus squarely on Step Name + Engineering Team!
                                          return (
                                            <div
                                              key={`${entry.quote.id}-${entry.step.stepIndex}-${idx}`}
                                              style={{
                                                border: `1px solid ${entry.resolvedTeamName ? entry.teamColor : stepPalette.border}`,
                                                borderLeft: `4px solid ${entry.resolvedTeamName ? entry.teamColor : stepPalette.bg}`,
                                                borderRadius: '4px',
                                                padding: '3px 5px',
                                                backgroundColor: '#f8fafc',
                                                fontSize: '10px',
                                                lineHeight: 1.25
                                              }}
                                            >
                                              <div
                                                style={{
                                                  fontWeight: 800,
                                                  color: '#0f172a',
                                                  whiteSpace: 'nowrap',
                                                  overflow: 'hidden',
                                                  textOverflow: 'ellipsis'
                                                }}
                                              >
                                                #{entry.step.stepIndex + 1} {entry.step.stepName}
                                              </div>
                                              <div
                                                style={{
                                                  display: 'flex',
                                                  flexWrap: 'wrap',
                                                  alignItems: 'center',
                                                  gap: '3px',
                                                  marginTop: '2px'
                                                }}
                                              >
                                                {entry.teamsList.length > 0 ? (
                                                  entry.teamsList.map((rt, rtIdx) => (
                                                    <span
                                                      key={rt.id || `${rt.name}-${rtIdx}`}
                                                      style={{
                                                        display: 'inline-block',
                                                        padding: '1px 5px',
                                                        borderRadius: '3px',
                                                        fontSize: '9px',
                                                        fontWeight: 800,
                                                        backgroundColor: rt.color,
                                                        color: '#ffffff',
                                                        maxWidth: '100%',
                                                        overflow: 'hidden',
                                                        textOverflow: 'ellipsis',
                                                        whiteSpace: 'nowrap'
                                                      }}
                                                    >
                                                      {rt.name}
                                                    </span>
                                                  ))
                                                ) : (
                                                  <span
                                                    style={{
                                                      display: 'inline-block',
                                                      padding: '1px 5px',
                                                      borderRadius: '3px',
                                                      fontSize: '9px',
                                                      fontWeight: 800,
                                                      backgroundColor: '#e2e8f0',
                                                      color: '#475569'
                                                    }}
                                                  >
                                                    未指派團隊
                                                  </span>
                                                )}
                                              </div>
                                            </div>
                                          );
                                        }

                                        return (
                                          <div
                                            key={`${entry.quote.id}-${entry.step.stepIndex}-${idx}`}
                                            style={{
                                              border: '1px solid #e2e8f0',
                                              borderLeft: `3.5px solid ${entry.teamColor}`,
                                              borderRadius: '4px',
                                              padding: '3px 4px',
                                              backgroundColor: '#f8fafc',
                                              fontSize: '9.5px',
                                              lineHeight: 1.25
                                            }}
                                          >
                                            <div
                                              style={{
                                                fontWeight: 800,
                                                color: '#0f172a',
                                                whiteSpace: 'nowrap',
                                                overflow: 'hidden',
                                                textOverflow: 'ellipsis'
                                              }}
                                            >
                                              {siteLabel}
                                            </div>
                                            <div
                                              style={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'space-between',
                                                gap: '3px',
                                                marginTop: '1px'
                                              }}
                                            >
                                              <span
                                                style={{
                                                  color: '#475569',
                                                  fontWeight: 700,
                                                  overflow: 'hidden',
                                                  textOverflow: 'ellipsis',
                                                  whiteSpace: 'nowrap'
                                                }}
                                              >
                                                {entry.step.stepName}
                                              </span>
                                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '2px', justifyContent: 'flex-end', flexShrink: 0 }}>
                                                {entry.teamsList.length > 0 ? (
                                                  entry.teamsList.map((rt, rtIdx) => (
                                                    <span
                                                      key={rt.id || `${rt.name}-${rtIdx}`}
                                                      style={{
                                                        flexShrink: 0,
                                                        padding: '0.5px 4px',
                                                        borderRadius: '3px',
                                                        fontSize: '8.5px',
                                                        fontWeight: 800,
                                                        backgroundColor: rt.color,
                                                        color: '#ffffff'
                                                      }}
                                                    >
                                                      {rt.name}
                                                    </span>
                                                  ))
                                                ) : (
                                                  <span
                                                    style={{
                                                      flexShrink: 0,
                                                      padding: '0.5px 4px',
                                                      borderRadius: '3px',
                                                      fontSize: '8.5px',
                                                      fontWeight: 800,
                                                      backgroundColor: '#e2e8f0',
                                                      color: '#475569'
                                                    }}
                                                  >
                                                    未指派
                                                  </span>
                                                )}
                                              </div>
                                            </div>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ))}
                </div>
              ) : isSingleUnitMode && selectedUnitProject ? (
                /* VIEW B1: Single-Unit Horizontal Gantt Matrix (Rows = Engineering Items + Assigned Team, Cols = Days per Month) */
                <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                  {activeMonthsList.map(monthBlock => {
                    const monthSteps = selectedUnitProject.steps.filter(
                      s =>
                        s.startDate <= monthBlock.monthEndStr &&
                        s.endDate >= monthBlock.monthStartStr &&
                        stepMatchesTeamFilter(s)
                    );

                    return (
                      <div key={`${monthBlock.year}-${monthBlock.monthPadded}`} className="cal-month-block">
                        {activeMonthsList.length > 1 && (
                          <div
                            style={{
                              fontSize: '12.5px',
                              fontWeight: 900,
                              color: '#0f172a',
                              backgroundColor: '#f1f5f9',
                              border: '1px solid #cbd5e1',
                              borderBottom: 'none',
                              padding: '5px 10px',
                              borderTopLeftRadius: '6px',
                              borderTopRightRadius: '6px'
                            }}
                          >
                            📅 {monthBlock.year}年 {monthBlock.monthPadded}月 工序排期
                          </div>
                        )}
                        <table
                          style={{
                            width: '100%',
                            borderCollapse: 'collapse',
                            tableLayout: 'fixed',
                            border: '1px solid #cbd5e1'
                          }}
                        >
                          <colgroup>
                            <col style={{ width: '155px' }} />
                            <col style={{ width: '115px' }} />
                            {monthBlock.monthDays.map(d => (
                              <col key={d.dateStr} />
                            ))}
                          </colgroup>
                          <thead>
                            <tr style={{ backgroundColor: '#0f172a', color: '#ffffff' }}>
                              <th
                                style={{
                                  padding: '6px 8px',
                                  fontSize: '10.5px',
                                  fontWeight: 800,
                                  textAlign: 'left',
                                  border: '1px solid #334155'
                                }}
                              >
                                工程項目
                              </th>
                              <th
                                style={{
                                  padding: '6px 6px',
                                  fontSize: '10.5px',
                                  fontWeight: 800,
                                  textAlign: 'left',
                                  border: '1px solid #334155'
                                }}
                              >
                                工程團隊
                              </th>
                              {monthBlock.monthDays.map(d => {
                                const isHol = d.offReason.type === 'public_holiday' || d.offReason.type === 'cny_break';
                                const isWknd = d.offReason.type === 'weekend';
                                return (
                                  <th
                                    key={d.dateStr}
                                    style={{
                                      padding: '4px 1px',
                                      fontSize: '9.5px',
                                      fontWeight: 800,
                                      textAlign: 'center',
                                      border: '1px solid #334155',
                                      backgroundColor: d.isToday
                                        ? '#b45309'
                                        : isHol
                                        ? '#881337'
                                        : isWknd
                                        ? '#1e293b'
                                        : '#0f172a',
                                      color: isHol ? '#fecdd3' : isWknd ? '#94a3b8' : '#ffffff'
                                    }}
                                  >
                                    <div>{d.day}</div>
                                    <div style={{ fontSize: '8px', fontWeight: 600 }}>{d.weekdayLabel}</div>
                                  </th>
                                );
                              })}
                            </tr>
                          </thead>
                          <tbody>
                            {monthSteps.length === 0 ? (
                              <tr>
                                <td
                                  colSpan={monthBlock.monthDays.length + 2}
                                  style={{
                                    padding: '20px',
                                    textAlign: 'center',
                                    fontSize: '11.5px',
                                    color: '#64748b',
                                    border: '1px solid #cbd5e1'
                                  }}
                                >
                                  本月無匹配之工程項目
                                </td>
                              </tr>
                            ) : (
                              monthSteps.map(step => {
                                const resolvedTeams = resolveStepAssignedTeams(step, teamsById);
                                const resolvedTeam = resolvedTeams.map(rt => rt.name).join('、');
                                const stepPalette = STEP_HEX_COLORS[step.stepIndex % STEP_HEX_COLORS.length];
                                const barBg = resolvedTeams[0]?.color || stepPalette.bg;

                                return (
                                  <tr key={`${step.stepIndex}-${step.stepName}`}>
                                    <td
                                      style={{
                                        border: '1px solid #cbd5e1',
                                        padding: '5px 7px',
                                        backgroundColor: '#f8fafc',
                                        verticalAlign: 'middle'
                                      }}
                                    >
                                      <div style={{ fontSize: '10.5px', fontWeight: 800, color: '#0f172a' }}>
                                        #{step.stepIndex + 1} {step.stepName}
                                      </div>
                                      <div style={{ fontSize: '9px', color: '#64748b', fontFamily: 'monospace' }}>
                                        {step.startDate.slice(5)} ~ {step.endDate.slice(5)} ({step.days}天)
                                      </div>
                                    </td>
                                    <td
                                      style={{
                                        border: '1px solid #cbd5e1',
                                        padding: '5px 6px',
                                        backgroundColor: '#ffffff',
                                        verticalAlign: 'middle'
                                      }}
                                    >
                                      {resolvedTeams.length > 0 ? (
                                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '3px' }}>
                                          {resolvedTeams.map((rt, rtIdx) => (
                                            <span
                                              key={rt.id || `${rt.name}-${rtIdx}`}
                                              style={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '4px',
                                                padding: '2px 6px',
                                                borderRadius: '4px',
                                                fontSize: '9.5px',
                                                fontWeight: 800,
                                                backgroundColor: rt.color,
                                                color: '#ffffff'
                                              }}
                                            >
                                              {rt.name}
                                            </span>
                                          ))}
                                        </div>
                                      ) : (
                                        <span style={{ fontSize: '9.5px', color: '#94a3b8', fontWeight: 700 }}>
                                          未指派
                                        </span>
                                      )}
                                    </td>

                                    {monthBlock.monthDays.map((d, dayIdx) => {
                                      const isOff = d.offReason.isNonWorking;
                                      const isOnDay = !isOff && d.dateStr >= step.startDate && d.dateStr <= step.endDate;
                                      const prev = dayIdx > 0 ? monthBlock.monthDays[dayIdx - 1] : null;
                                      const prevOn = Boolean(
                                        prev && !prev.offReason.isNonWorking && prev.dateStr >= step.startDate && prev.dateStr <= step.endDate
                                      );
                                      const next = dayIdx < monthBlock.monthDays.length - 1 ? monthBlock.monthDays[dayIdx + 1] : null;
                                      const nextOn = Boolean(
                                        next && !next.offReason.isNonWorking && next.dateStr >= step.startDate && next.dateStr <= step.endDate
                                      );
                                      const isStart = isOnDay && !prevOn;
                                      const isEnd = isOnDay && !nextOn;

                                      let spanLen = 1;
                                      if (isStart) {
                                        for (let k = dayIdx + 1; k < monthBlock.monthDays.length; k++) {
                                          const kd = monthBlock.monthDays[k];
                                          if (!kd.offReason.isNonWorking && kd.dateStr >= step.startDate && kd.dateStr <= step.endDate) {
                                            spanLen++;
                                          } else {
                                            break;
                                          }
                                        }
                                      }

                                      return (
                                        <td
                                          key={d.dateStr}
                                          style={{
                                            border: '1px solid #e2e8f0',
                                            padding: '3px 0',
                                            verticalAlign: 'middle',
                                            position: 'relative',
                                            backgroundColor: d.isToday
                                              ? '#fffbeb'
                                              : isOff
                                              ? '#f1f5f9'
                                              : '#ffffff'
                                          }}
                                        >
                                          {isOnDay && (
                                            <div
                                              style={{
                                                position: 'relative',
                                                height: '20px',
                                                backgroundColor: barBg,
                                                color: '#ffffff',
                                                display: 'flex',
                                                alignItems: 'center',
                                                borderTopLeftRadius: isStart ? '3px' : '0',
                                                borderBottomLeftRadius: isStart ? '3px' : '0',
                                                borderTopRightRadius: isEnd ? '3px' : '0',
                                                borderBottomRightRadius: isEnd ? '3px' : '0',
                                                marginLeft: isStart ? '1px' : '-1px',
                                                width: isStart && isEnd ? 'calc(100% - 2px)' : isStart ? '100%' : 'calc(100% + 1px)'
                                              }}
                                            >
                                              {isStart && (
                                                <div
                                                  style={{
                                                    position: 'absolute',
                                                    left: '4px',
                                                    top: 0,
                                                    bottom: 0,
                                                    width: `calc(${spanLen * 100}% - 8px)`,
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    fontSize: '8.5px',
                                                    fontWeight: 800,
                                                    whiteSpace: 'nowrap',
                                                    overflow: 'hidden',
                                                    textOverflow: 'ellipsis',
                                                    zIndex: 2,
                                                    pointerEvents: 'none'
                                                  }}
                                                >
                                                  {resolvedTeam ? `${step.stepName} · ${resolvedTeam}` : step.stepName}
                                                </div>
                                              )}
                                            </div>
                                          )}
                                        </td>
                                      );
                                    })}
                                  </tr>
                                );
                              })
                            )}
                          </tbody>
                        </table>
                      </div>
                    );
                  })}
                </div>
              ) : (
                /* VIEW B2: Multi-Site Horizontal Monthly Matrix (Site Rows × 1..31 Day Columns) */
                <table
                  style={{
                    width: '100%',
                    borderCollapse: 'collapse',
                    tableLayout: 'fixed',
                    border: '1px solid #cbd5e1'
                  }}
                >
                  <colgroup>
                    <col style={{ width: '175px' }} />
                    {(activeMonthsList[0]?.monthDays || []).map(d => (
                      <col key={d.dateStr} />
                    ))}
                  </colgroup>
                  <thead>
                    <tr style={{ backgroundColor: '#0f172a', color: '#ffffff' }}>
                      <th
                        style={{
                          padding: '6px 8px',
                          fontSize: '10.5px',
                          fontWeight: 800,
                          textAlign: 'left',
                          border: '1px solid #334155'
                        }}
                      >
                        單號及工地地址
                      </th>
                      {(activeMonthsList[0]?.monthDays || []).map(d => {
                        const isHol = d.offReason.type === 'public_holiday' || d.offReason.type === 'cny_break';
                        const isWknd = d.offReason.type === 'weekend';
                        return (
                          <th
                            key={d.dateStr}
                            style={{
                              padding: '4px 1px',
                              fontSize: '9.5px',
                              fontWeight: 800,
                              textAlign: 'center',
                              border: '1px solid #334155',
                              backgroundColor: d.isToday
                                ? '#b45309'
                                : isHol
                                ? '#881337'
                                : isWknd
                                ? '#1e293b'
                                : '#0f172a',
                              color: isHol ? '#fecdd3' : isWknd ? '#94a3b8' : '#ffffff'
                            }}
                          >
                            <div>{d.day}</div>
                            <div style={{ fontSize: '8px', fontWeight: 600 }}>{d.weekdayLabel}</div>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRangeProjects.length === 0 ? (
                      <tr>
                        <td
                          colSpan={(activeMonthsList[0]?.monthDays.length || 30) + 1}
                          style={{
                            padding: '24px',
                            textAlign: 'center',
                            fontSize: '12px',
                            color: '#64748b',
                            border: '1px solid #cbd5e1'
                          }}
                        >
                          本月於目前篩選條件下無排定工程項目
                        </td>
                      </tr>
                    ) : (
                      filteredRangeProjects.map(proj => {
                        const displayOrderNo = proj.quote.internalNumber || proj.quote.id;
                        const curMonthDays = activeMonthsList[0]?.monthDays || [];
                        const laneEnds: string[] = [];
                        const laneMap: Record<number, number> = {};
                        [...proj.steps]
                          .sort((a, b) => a.startDate.localeCompare(b.startDate))
                          .forEach(st => {
                            let lane = laneEnds.findIndex(endDt => endDt < st.startDate);
                            if (lane === -1) {
                              lane = laneEnds.length;
                              laneEnds.push(st.endDate);
                            } else {
                              laneEnds[lane] = st.endDate;
                            }
                            laneMap[st.stepIndex] = lane;
                          });
                        const rowLaneCount = Math.max(1, laneEnds.length);

                        return (
                          <tr key={proj.quote.id}>
                            <td
                              style={{
                                border: '1px solid #cbd5e1',
                                padding: '5px 7px',
                                verticalAlign: 'middle',
                                backgroundColor: '#f8fafc'
                              }}
                            >
                              <div style={{ fontSize: '10.5px', fontWeight: 900, color: '#0f172a' }}>
                                {displayOrderNo}
                              </div>
                              <div style={{ fontSize: '9.5px', fontWeight: 600, color: '#475569', lineHeight: 1.25 }}>
                                {proj.quote.address || proj.quote.customerName}
                              </div>
                            </td>

                            {curMonthDays.map((d, dayIdx) => {
                              const isOff = d.offReason.isNonWorking;
                              const activeSteps = isOff
                                ? []
                                : proj.steps.filter(s => d.dateStr >= s.startDate && d.dateStr <= s.endDate);

                              return (
                                <td
                                  key={d.dateStr}
                                  style={{
                                    border: '1px solid #e2e8f0',
                                    padding: '2px 0',
                                    verticalAlign: rowLaneCount > 1 ? 'top' : 'middle',
                                    position: 'relative',
                                    backgroundColor: d.isToday
                                      ? '#fffbeb'
                                      : isOff
                                      ? '#f1f5f9'
                                      : '#ffffff'
                                  }}
                                >
                                  {activeSteps.length > 0 && (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                                      {Array.from({ length: rowLaneCount }).map((_, laneIdx) => {
                                        const st = activeSteps.find(s => laneMap[s.stepIndex] === laneIdx);
                                        if (!st) {
                                          return <div key={`blank-${laneIdx}`} style={{ height: '20px' }} />;
                                        }
                                        const prev = dayIdx > 0 ? curMonthDays[dayIdx - 1] : null;
                                        const prevOn = Boolean(
                                          prev && !prev.offReason.isNonWorking && prev.dateStr >= st.startDate && prev.dateStr <= st.endDate
                                        );
                                        const next = dayIdx < curMonthDays.length - 1 ? curMonthDays[dayIdx + 1] : null;
                                        const nextOn = Boolean(
                                          next && !next.offReason.isNonWorking && next.dateStr >= st.startDate && next.dateStr <= st.endDate
                                        );
                                        const isStart = !prevOn;
                                        const isEnd = !nextOn;
                                        let spanLen = 1;
                                        if (isStart) {
                                          for (let k = dayIdx + 1; k < curMonthDays.length; k++) {
                                            const kd = curMonthDays[k];
                                            if (!kd.offReason.isNonWorking && kd.dateStr >= st.startDate && kd.dateStr <= st.endDate) {
                                              spanLen++;
                                            } else {
                                              break;
                                            }
                                          }
                                        }

                                        const resolvedTeams = resolveStepAssignedTeams(st, teamsById);
                                        const resolvedTeam = resolvedTeams.map(rt => rt.name).join('、');
                                        const stepPalette = STEP_HEX_COLORS[st.stepIndex % STEP_HEX_COLORS.length];
                                        const barBg = resolvedTeams[0]?.color || stepPalette.bg;
                                        const labelText = resolvedTeam ? `${st.stepName} · ${resolvedTeam}` : st.stepName;

                                        return (
                                          <div
                                            key={`${st.stepIndex}-${st.stepName}`}
                                            style={{
                                              position: 'relative',
                                              height: '20px',
                                              backgroundColor: barBg,
                                              color: '#ffffff',
                                              display: 'flex',
                                              alignItems: 'center',
                                              borderTopLeftRadius: isStart ? '3px' : '0',
                                              borderBottomLeftRadius: isStart ? '3px' : '0',
                                              borderTopRightRadius: isEnd ? '3px' : '0',
                                              borderBottomRightRadius: isEnd ? '3px' : '0',
                                              marginLeft: isStart ? '1px' : '-1px',
                                              width: isStart && isEnd ? 'calc(100% - 2px)' : isStart ? '100%' : 'calc(100% + 1px)'
                                            }}
                                          >
                                            {isStart && (
                                              <div
                                                style={{
                                                  position: 'absolute',
                                                  left: '3px',
                                                  top: 0,
                                                  bottom: 0,
                                                  width: `calc(${spanLen * 100}% - 6px)`,
                                                  display: 'flex',
                                                  alignItems: 'center',
                                                  fontSize: '8.5px',
                                                  fontWeight: 800,
                                                  whiteSpace: 'nowrap',
                                                  overflow: 'hidden',
                                                  textOverflow: 'ellipsis',
                                                  zIndex: 2,
                                                  pointerEvents: 'none'
                                                }}
                                              >
                                                {labelText}
                                              </div>
                                            )}
                                          </div>
                                        );
                                      })}
                                    </div>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              )}

              {/* Summary Breakdown Table */}
              {includeSummaryTable && (
                isSingleUnitMode && selectedUnitProject ? (
                  /* Single Unit Chronological Step × Engineering Team Table */
                  <div style={{ marginTop: '14px' }}>
                    <div
                      style={{
                        fontSize: '12px',
                        fontWeight: 900,
                        color: '#0f172a',
                        marginBottom: '6px',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px'
                      }}
                    >
                      <Users className="w-3.5 h-3.5" style={{ color: '#d97706' }} />
                      <span>
                        {selectedUnitProject.quote.internalNumber || selectedUnitProject.quote.id} 完整工程項目及工程團隊進度明細
                      </span>
                    </div>
                    <table
                      style={{
                        width: '100%',
                        borderCollapse: 'collapse',
                        fontSize: '10.5px',
                        border: '1px solid #cbd5e1'
                      }}
                    >
                      <thead>
                        <tr style={{ backgroundColor: '#f1f5f9', color: '#1e293b' }}>
                          <th style={{ border: '1px solid #cbd5e1', padding: '5px 7px', textAlign: 'center', width: '50px' }}>
                            序號
                          </th>
                          <th style={{ border: '1px solid #cbd5e1', padding: '5px 7px', textAlign: 'left' }}>
                            工程項目
                          </th>
                          <th style={{ border: '1px solid #cbd5e1', padding: '5px 7px', textAlign: 'left', width: '180px' }}>
                            工程日期
                          </th>
                          <th style={{ border: '1px solid #cbd5e1', padding: '5px 7px', textAlign: 'center', width: '64px' }}>
                            工作天
                          </th>
                          <th style={{ border: '1px solid #cbd5e1', padding: '5px 7px', textAlign: 'left', width: '175px' }}>
                            負責工程團隊
                          </th>
                          <th style={{ border: '1px solid #cbd5e1', padding: '5px 7px', textAlign: 'left', width: '155px' }}>
                            領班及電話
                          </th>
                          <th style={{ border: '1px solid #cbd5e1', padding: '5px 7px', textAlign: 'center', width: '74px' }}>
                            狀態
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedUnitProject.steps.filter(stepMatchesTeamFilter).map(st => {
                          const resolvedTeams = resolveStepAssignedTeams(st, teamsById);
                          const leaderPhone =
                            resolvedTeams
                              .map(rt => [rt.team?.leaderName, rt.team?.phone].filter(Boolean).join(' · '))
                              .filter(Boolean)
                              .join(' / ') || '-';
                          const statusLabel = st.isCurrent ? '施工中' : st.isDone ? '已完成' : '待施工';
                          const statusBg = st.isCurrent ? '#fef3c7' : st.isDone ? '#d1fae5' : '#f1f5f9';
                          const statusText = st.isCurrent ? '#b45309' : st.isDone ? '#047857' : '#64748b';

                          return (
                            <tr key={`${st.stepIndex}-${st.stepName}`}>
                              <td style={{ border: '1px solid #cbd5e1', padding: '5px 7px', textAlign: 'center', fontWeight: 800, color: '#475569' }}>
                                #{st.stepIndex + 1}
                              </td>
                              <td style={{ border: '1px solid #cbd5e1', padding: '5px 7px', fontWeight: 800, color: '#0f172a' }}>
                                {st.stepName}
                                {st.isParallel && (
                                  <span style={{ marginLeft: '6px', fontSize: '9.5px', color: '#b45309', fontWeight: 700 }}>
                                    (並行)
                                  </span>
                                )}
                              </td>
                              <td style={{ border: '1px solid #cbd5e1', padding: '5px 7px', fontFamily: 'monospace', color: '#0f172a' }}>
                                {st.startDate} ~ {st.endDate}
                              </td>
                              <td style={{ border: '1px solid #cbd5e1', padding: '5px 7px', textAlign: 'center', fontWeight: 800, color: '#0f172a' }}>
                                {st.days} 天
                              </td>
                              <td style={{ border: '1px solid #cbd5e1', padding: '5px 7px', fontWeight: 800 }}>
                                {resolvedTeams.length > 0 ? (
                                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                                    {resolvedTeams.map((rt, rtIdx) => (
                                      <span
                                        key={rt.id || `${rt.name}-${rtIdx}`}
                                        style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: '#0f172a' }}
                                      >
                                        <span
                                          style={{
                                            width: '8px',
                                            height: '8px',
                                            borderRadius: '9999px',
                                            backgroundColor: rt.color,
                                            display: 'inline-block',
                                            flexShrink: 0
                                          }}
                                        />
                                        <span>{rt.name}</span>
                                        {rt.team?.trade && (
                                          <span style={{ fontSize: '9.5px', color: '#64748b', fontWeight: 600 }}>({rt.team.trade})</span>
                                        )}
                                      </span>
                                    ))}
                                  </div>
                                ) : (
                                  <span style={{ color: '#94a3b8', fontWeight: 700 }}>未指派</span>
                                )}
                              </td>
                              <td style={{ border: '1px solid #cbd5e1', padding: '5px 7px', color: '#475569', fontWeight: 600 }}>
                                {leaderPhone}
                              </td>
                              <td style={{ border: '1px solid #cbd5e1', padding: '5px 7px', textAlign: 'center' }}>
                                <span
                                  style={{
                                    display: 'inline-block',
                                    padding: '1px 6px',
                                    borderRadius: '4px',
                                    fontSize: '9.5px',
                                    fontWeight: 800,
                                    backgroundColor: statusBg,
                                    color: statusText
                                  }}
                                >
                                  {statusLabel}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : teamSummaryGroups.length > 0 ? (
                  <div style={{ marginTop: '14px' }}>
                    <div
                      style={{
                        fontSize: '12px',
                        fontWeight: 900,
                        color: '#0f172a',
                        marginBottom: '6px',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px'
                      }}
                    >
                      <Users className="w-3.5 h-3.5" style={{ color: '#d97706' }} />
                      <span>{titlePeriodLabel} 各工程團隊施工日期及工地明細</span>
                    </div>
                    <table
                      style={{
                        width: '100%',
                        borderCollapse: 'collapse',
                        fontSize: '10.5px',
                        border: '1px solid #cbd5e1'
                      }}
                    >
                      <thead>
                        <tr style={{ backgroundColor: '#f1f5f9', color: '#1e293b' }}>
                          <th style={{ border: '1px solid #cbd5e1', padding: '5px 7px', textAlign: 'left', width: '150px' }}>
                            工程團隊
                          </th>
                          <th style={{ border: '1px solid #cbd5e1', padding: '5px 7px', textAlign: 'left', width: '110px' }}>
                            單號
                          </th>
                          <th style={{ border: '1px solid #cbd5e1', padding: '5px 7px', textAlign: 'left' }}>
                            工地地址 / 客戶
                          </th>
                          <th style={{ border: '1px solid #cbd5e1', padding: '5px 7px', textAlign: 'left', width: '140px' }}>
                            施工工序
                          </th>
                          <th style={{ border: '1px solid #cbd5e1', padding: '5px 7px', textAlign: 'left', width: '175px' }}>
                            工程日期
                          </th>
                          <th style={{ border: '1px solid #cbd5e1', padding: '5px 7px', textAlign: 'center', width: '64px' }}>
                            天數
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {teamSummaryGroups.flatMap(group =>
                          group.entries.map((entry, idx) => (
                            <tr key={`${group.key}-${entry.quote.id}-${entry.step.stepIndex}-${idx}`}>
                              <td style={{ border: '1px solid #cbd5e1', padding: '5px 7px', fontWeight: 800, color: '#0f172a' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                                  <span
                                    style={{
                                      width: '8px',
                                      height: '8px',
                                      borderRadius: '9999px',
                                      backgroundColor: group.teamColor,
                                      display: 'inline-block',
                                      flexShrink: 0
                                    }}
                                  />
                                  <span>{group.teamName}</span>
                                </div>
                                {group.leaderPhone && (
                                  <div style={{ fontSize: '9.5px', color: '#64748b', fontWeight: 600, marginTop: '1px' }}>
                                    {group.leaderPhone}
                                  </div>
                                )}
                              </td>
                              <td style={{ border: '1px solid #cbd5e1', padding: '5px 7px', fontWeight: 700, color: '#334155' }}>
                                {entry.quote.internalNumber || entry.quote.id}
                              </td>
                              <td style={{ border: '1px solid #cbd5e1', padding: '5px 7px', color: '#0f172a', fontWeight: 600 }}>
                                {entry.quote.address || entry.quote.customerName || '-'}
                              </td>
                              <td style={{ border: '1px solid #cbd5e1', padding: '5px 7px', fontWeight: 700, color: '#334155' }}>
                                {entry.step.stepName}
                              </td>
                              <td style={{ border: '1px solid #cbd5e1', padding: '5px 7px', fontFamily: 'monospace', color: '#0f172a' }}>
                                {entry.rangeFirstDate} ~ {entry.rangeLastDate}
                              </td>
                              <td style={{ border: '1px solid #cbd5e1', padding: '5px 7px', textAlign: 'center', fontWeight: 800, color: '#b45309' }}>
                                {entry.rangeWorkDays} 天
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                ) : null
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
