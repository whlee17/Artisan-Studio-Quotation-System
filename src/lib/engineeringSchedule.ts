import { EngineeringTeam, Quotation, ScheduleStep } from '../types';
import { getTodayDateString } from './calendarNotifications';

export interface EngDayOffReason {
  isNonWorking: boolean;
  type: 'public_holiday' | 'cny_break' | 'weekend' | null;
  label: string;
  shortTag: string;
}

export interface ResolvedEngStep {
  quoteId: string;
  internalNumber: string;
  customerName: string;
  address: string;
  phone?: string;
  assignedTo?: string;
  designer?: string;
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

export const getStepAssignedTeamIds = (step: { teamId?: string; teamIds?: string[] }): string[] => {
  const ids: string[] = [];
  const seen = new Set<string>();
  if (Array.isArray(step.teamIds)) {
    step.teamIds.forEach(id => {
      if (typeof id === 'string' && id.trim() && !seen.has(id.trim())) {
        seen.add(id.trim());
        ids.push(id.trim());
      }
    });
  }
  if (typeof step.teamId === 'string' && step.teamId.trim() && !seen.has(step.teamId.trim())) {
    seen.add(step.teamId.trim());
    ids.push(step.teamId.trim());
  }
  return ids;
};

export interface ResolvedStepTeamInfo {
  id?: string;
  name: string;
  team?: EngineeringTeam;
  color: string;
}

export const resolveStepAssignedTeams = (
  step: { teamId?: string; teamName?: string; teamIds?: string[]; teamNames?: string[] },
  teamsById: Record<string, EngineeringTeam>
): ResolvedStepTeamInfo[] => {
  const ids = getStepAssignedTeamIds(step);
  if (ids.length > 0) {
    return ids.map((id, idx) => {
      const team = teamsById[id];
      const fallbackName =
        (Array.isArray(step.teamNames) ? step.teamNames[idx] : undefined) ||
        (idx === 0 ? step.teamName : undefined) ||
        id;
      return {
        id,
        name: team?.name || fallbackName,
        team,
        color: team?.color || '#475569'
      };
    });
  }
  if (Array.isArray(step.teamNames) && step.teamNames.length > 0) {
    return step.teamNames
      .filter((n): n is string => Boolean(n && n.trim()))
      .map(name => ({ name: name.trim(), color: '#475569' }));
  }
  if (step.teamName && step.teamName.trim()) {
    return [{ name: step.teamName.trim(), color: '#475569' }];
  }
  return [];
};

export interface ResolvedEngProjectTimeline {
  quote: Quotation;
  steps: ResolvedEngStep[];
  projectStartDate: string;
  projectEndDate: string;
  activeTodaySteps: ResolvedEngStep[];
  isActiveToday: boolean;
  doneStepsCount: number;
  totalStepsCount: number;
  isAllDone: boolean;
  progressPercent: number;
}

export const formatLocalDateKey = (dt: Date): string => {
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
};

export const getEngDayOffReason = (
  dateStr: string,
  publicHolidaysMap: Record<string, string>
): EngDayOffReason => {
  const parts = dateStr.split('-');
  if (parts.length !== 3) {
    return { isNonWorking: false, type: null, label: '', shortTag: '' };
  }
  const yr = parseInt(parts[0], 10);
  const mo = parseInt(parts[1], 10);
  const dy = parseInt(parts[2], 10);
  const dt = new Date(yr, mo - 1, dy);
  const wDay = dt.getDay();
  const mmdd = dateStr.slice(5);

  if (publicHolidaysMap[dateStr]) {
    const lbl = publicHolidaysMap[dateStr];
    return { isNonWorking: true, type: 'public_holiday', label: lbl, shortTag: lbl.slice(0, 2) };
  }
  const knownYears = [2025, 2026, 2027, 2028];
  const fixedHolidays: Record<string, string> = {
    '01-01': '元旦',
    '07-01': '特區成立紀念日',
    '10-01': '國慶日'
  };
  if (!knownYears.includes(yr) && fixedHolidays[mmdd]) {
    return {
      isNonWorking: true,
      type: 'public_holiday',
      label: fixedHolidays[mmdd],
      shortTag: fixedHolidays[mmdd].slice(0, 2)
    };
  }
  if (mo === 2 && dy >= 4 && dy <= 15) {
    return { isNonWorking: true, type: 'cny_break', label: '工程新年休息 (2/4–2/15)', shortTag: '年休' };
  }
  if (wDay === 0 || wDay === 6) {
    return { isNonWorking: true, type: 'weekend', label: wDay === 0 ? '星期日' : '星期六', shortTag: '' };
  }
  return { isNonWorking: false, type: null, label: '', shortTag: '' };
};

export const isActiveScheduledQuotation = (q: Quotation): boolean => {
  if (!q.scheduleEnabled || !(q.scheduleStartDate || q.startDate)) return false;
  if (q.status === 'cancelled' || q.status === 'completed' || q.isArchived) return false;
  return true;
};

export const resolveQuotationEngineeringTimeline = (
  quote: Quotation,
  publicHolidaysMap: Record<string, string>,
  todayStr: string = getTodayDateString()
): ResolvedEngProjectTimeline => {
  const addEngWorkingDays = (startDt: Date, daysNeeded: number): Date => {
    const dt = new Date(startDt);
    while (getEngDayOffReason(formatLocalDateKey(dt), publicHolidaysMap).isNonWorking) {
      dt.setDate(dt.getDate() + 1);
    }
    let counted = 1;
    while (counted < daysNeeded) {
      dt.setDate(dt.getDate() + 1);
      if (!getEngDayOffReason(formatLocalDateKey(dt), publicHolidaysMap).isNonWorking) {
        counted++;
      }
    }
    return dt;
  };

  const getNextEngWorkingDay = (dt: Date): Date => {
    const next = new Date(dt);
    next.setDate(next.getDate() + 1);
    while (getEngDayOffReason(formatLocalDateKey(next), publicHolidaysMap).isNonWorking) {
      next.setDate(next.getDate() + 1);
    }
    return next;
  };

  const rawStart = quote.scheduleStartDate || quote.startDate || todayStr;
  let baseDate = new Date(rawStart + 'T00:00:00');
  if (isNaN(baseDate.getTime())) {
    baseDate = new Date(todayStr + 'T00:00:00');
  }
  while (getEngDayOffReason(formatLocalDateKey(baseDate), publicHolidaysMap).isNonWorking) {
    baseDate.setDate(baseDate.getDate() + 1);
  }

  let lastSeqStart = new Date(baseDate);
  let lastSeqEnd = new Date(baseDate);
  const steps: ResolvedEngStep[] = [];
  const rawSteps: ScheduleStep[] = quote.scheduleSteps || [];

  rawSteps.forEach((step, stepIndex) => {
    const daysNeeded = Math.max(1, step.days || 1);
    const isParallel = stepIndex > 0 && !!step.isParallel;

    let startStr = step.startDate;
    let endStr = step.endDate;

    if (!startStr || !endStr) {
      let stepStart: Date;
      if (step.customStartDate) {
        const parsed = new Date(step.customStartDate + 'T00:00:00');
        stepStart = !isNaN(parsed.getTime()) ? parsed : new Date(baseDate);
        while (getEngDayOffReason(formatLocalDateKey(stepStart), publicHolidaysMap).isNonWorking) {
          stepStart.setDate(stepStart.getDate() + 1);
        }
      } else if (startStr) {
        const parsed = new Date(startStr + 'T00:00:00');
        stepStart = !isNaN(parsed.getTime()) ? parsed : new Date(baseDate);
      } else if (stepIndex === 0) {
        stepStart = new Date(baseDate);
      } else if (isParallel) {
        stepStart = new Date(lastSeqStart);
      } else {
        stepStart = getNextEngWorkingDay(lastSeqEnd);
      }

      const stepEnd = endStr
        ? new Date(endStr + 'T00:00:00')
        : addEngWorkingDays(stepStart, daysNeeded);

      startStr = formatLocalDateKey(stepStart);
      endStr = formatLocalDateKey(stepEnd);

      if (stepIndex === 0 || !isParallel) {
        lastSeqStart = new Date(stepStart);
        lastSeqEnd = new Date(stepEnd);
      }
    } else {
      const parsedStart = new Date(startStr + 'T00:00:00');
      const parsedEnd = new Date(endStr + 'T00:00:00');
      if (!isNaN(parsedStart.getTime()) && !isNaN(parsedEnd.getTime()) && (stepIndex === 0 || !isParallel)) {
        lastSeqStart = parsedStart;
        lastSeqEnd = parsedEnd;
      }
    }

    const isCurrent =
      todayStr >= startStr &&
      todayStr <= endStr &&
      !getEngDayOffReason(todayStr, publicHolidaysMap).isNonWorking;
    const isDone = endStr < todayStr;

    steps.push({
      quoteId: quote.id,
      internalNumber: quote.internalNumber || '',
      customerName: quote.customerName,
      address: quote.address,
      phone: quote.phone,
      assignedTo: quote.assignedTo,
      designer: quote.designer,
      stepName: step.name,
      startDate: startStr,
      endDate: endStr,
      days: daysNeeded,
      isParallel,
      isCurrent,
      isDone,
      stepIndex,
      laneIndex: 0,
      teamId: step.teamIds?.[0] || step.teamId || undefined,
      teamName: step.teamNames?.[0] || step.teamName || undefined,
      teamIds: getStepAssignedTeamIds(step).length > 0 ? getStepAssignedTeamIds(step) : undefined,
      teamNames: Array.isArray(step.teamNames) && step.teamNames.length > 0 ? step.teamNames : undefined
    });
  });

  // Assign stable horizontal lane index per project so parallel/overlapping bars never jump vertically
  const laneEndDates: string[] = [];
  const stepsForLanes = [...steps].sort((a, b) => {
    const cmp = a.startDate.localeCompare(b.startDate);
    if (cmp !== 0) return cmp;
    return b.endDate.localeCompare(a.endDate);
  });
  stepsForLanes.forEach(st => {
    let assignedLane = laneEndDates.findIndex(endDt => endDt < st.startDate);
    if (assignedLane === -1) {
      assignedLane = laneEndDates.length;
      laneEndDates.push(st.endDate);
    } else {
      laneEndDates[assignedLane] = st.endDate;
    }
    st.laneIndex = assignedLane;
  });

  const projectStartDate =
    steps.length > 0
      ? steps.reduce((min, s) => (s.startDate < min ? s.startDate : min), steps[0].startDate)
      : rawStart;
  const projectEndDate =
    steps.length > 0
      ? steps.reduce((max, s) => (s.endDate > max ? s.endDate : max), steps[0].endDate)
      : rawStart;

  const activeTodaySteps = steps.filter(s => todayStr >= s.startDate && todayStr <= s.endDate);
  const isActiveToday =
    activeTodaySteps.length > 0 && !getEngDayOffReason(todayStr, publicHolidaysMap).isNonWorking;
  const doneStepsCount = steps.filter(s => s.isDone).length;
  const totalStepsCount = steps.length;
  const isAllDone = totalStepsCount > 0 && doneStepsCount === totalStepsCount;
  const progressPercent = totalStepsCount > 0 ? Math.round((doneStepsCount / totalStepsCount) * 100) : 0;

  return {
    quote,
    steps,
    projectStartDate,
    projectEndDate,
    activeTodaySteps,
    isActiveToday,
    doneStepsCount,
    totalStepsCount,
    isAllDone,
    progressPercent
  };
};

export const expandStepWorkingDates = (
  step: Pick<ResolvedEngStep, 'startDate' | 'endDate'>,
  publicHolidaysMap: Record<string, string>
): string[] => {
  const start = new Date(step.startDate + 'T00:00:00');
  const end = new Date(step.endDate + 'T00:00:00');
  if (isNaN(start.getTime()) || isNaN(end.getTime())) return [];
  const dates: string[] = [];
  const cur = new Date(start);
  while (cur <= end) {
    const key = formatLocalDateKey(cur);
    if (!getEngDayOffReason(key, publicHolidaysMap).isNonWorking) {
      dates.push(key);
    }
    cur.setDate(cur.getDate() + 1);
  }
  return dates;
};
