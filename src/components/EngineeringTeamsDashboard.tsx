import React, { useState, useMemo, useRef } from 'react';
import html2canvas from 'html2canvas';
import {
  Users, Plus, Edit, Trash2, Calendar as CalendarIcon, Printer, Download,
  Copy, Check, Phone, User, MapPin, Hammer, Search, AlertTriangle,
  ChevronLeft, ChevronRight, Building2, FileCode, CheckCircle2, X,
  SlidersHorizontal, ArrowRight, Sparkles, ShieldAlert, FolderOpen, Tags,
  ArrowUp, ArrowDown, ChevronDown, ChevronUp, Layers, CheckSquare, Square, Loader2, Lock
} from 'lucide-react';
import { EngineeringTeam, EngineeringTeamList, Quotation, QuoteSettings, ScheduleStep, UserAccount } from '../types';
import { getPublicHolidaysMap } from '../lib/holidayManagement';
import {
  expandStepWorkingDates,
  formatLocalDateKey,
  getEngDayOffReason,
  getStepAssignedTeamIds,
  isActiveScheduledQuotation,
  ResolvedEngStep,
  resolveQuotationEngineeringTimeline
} from '../lib/engineeringSchedule';
import { getTodayDateString } from '../lib/calendarNotifications';

export const TEAM_COLOR_PRESETS = [
  { name: '靛藍', hex: '#4f46e5' },
  { name: '天藍', hex: '#2563eb' },
  { name: '青綠', hex: '#0d9488' },
  { name: '翠綠', hex: '#059669' },
  { name: '琥珀', hex: '#d97706' },
  { name: '橙橘', hex: '#ea580c' },
  { name: '玫紅', hex: '#e11d48' },
  { name: '紫羅蘭', hex: '#9333ea' },
  { name: '深灰', hex: '#334155' }
];

export const TEAM_TRADE_PRESETS = [
  '清拆及保護',
  '水電工程',
  '泥水鋪磚',
  '木工及傢俬',
  '油漆批灰',
  '鋁窗玻璃',
  '冷氣通風',
  '潔具及五金安裝',
  '綜合承建團隊',
  '其他專項'
];

interface UnassignedStepCategoryRule {
  id: string;
  label: string;
  color: string;
  order: number;
  stepKeywords: string[];
  tradeKeywords: string[];
}

const UNASSIGNED_STEP_CATEGORY_RULES: UnassignedStepCategoryRule[] = [
  {
    id: 'demolition',
    label: '清拆及保護',
    color: '#e11d48',
    order: 1,
    stepKeywords: ['清拆', '拆卸', '打拆', '保護', '清場', '拆'],
    tradeKeywords: ['清拆', '保護']
  },
  {
    id: 'mep',
    label: '水電工程',
    color: '#2563eb',
    order: 2,
    stepKeywords: ['水電', '電工', '電線', '來去水', '水喉', '拉線', '電掣', '喉'],
    tradeKeywords: ['水電', '電工', '水喉']
  },
  {
    id: 'masonry',
    label: '泥水鋪磚',
    color: '#d97706',
    order: 3,
    stepKeywords: ['泥水', '鋪磚', '瓷磚', '批盪', '批蕩', '防水', '試水', '瓦仔', '雲石', '石材', '地台'],
    tradeKeywords: ['泥水', '鋪磚', '瓦仔']
  },
  {
    id: 'measurement',
    label: '木工覆尺',
    color: '#7c3aed',
    order: 4,
    stepKeywords: ['覆尺', '度尺', '量尺'],
    tradeKeywords: ['木工', '傢俬', '廚櫃']
  },
  {
    id: 'painting',
    label: '油漆批灰',
    color: '#0d9488',
    order: 5,
    stepKeywords: ['油漆', '批灰', '髹油', '牆紙', '乳膠漆', '鏟底', '防潮'],
    tradeKeywords: ['油漆', '批灰']
  },
  {
    id: 'carpentry',
    label: '木工及傢俬安裝',
    color: '#ea580c',
    order: 6,
    stepKeywords: ['傢俬', '家私', '家具', '木門', '地板', '廚櫃', '衣櫃', '櫥櫃', '木工', '假天花', '暗門'],
    tradeKeywords: ['木工', '傢俬', '木門', '地板']
  },
  {
    id: 'window_ac',
    label: '鋁窗及冷氣',
    color: '#0284c7',
    order: 7,
    stepKeywords: ['鋁窗', '玻璃', '浴屏', '冷氣', '通風', '抽氣', '搭棚', '棚架'],
    tradeKeywords: ['鋁窗', '玻璃', '冷氣', '通風']
  },
  {
    id: 'fixtures',
    label: '雜項及潔具安裝',
    color: '#4f46e5',
    order: 8,
    stepKeywords: ['雜項', '潔具', '燈具', '掣面', '電器', '五金', '坐廁', '洗手盆', '龍頭', '花灑', '安裝'],
    tradeKeywords: ['潔具', '五金', '水電', '雜項', '綜合']
  },
  {
    id: 'handover',
    label: '清潔交收執漏',
    color: '#059669',
    order: 9,
    stepKeywords: ['清潔', '交收', '執漏', '驗收', '執修', '收尾'],
    tradeKeywords: ['清潔', '綜合', '執漏']
  }
];

function classifyUnassignedStep(stepName: string): {
  id: string;
  label: string;
  color: string;
  order: number;
  tradeKeywords: string[];
} {
  const normalized = (stepName || '').trim();
  for (const rule of UNASSIGNED_STEP_CATEGORY_RULES) {
    if (rule.stepKeywords.some(kw => normalized.includes(kw))) {
      return {
        id: rule.id,
        label: rule.label,
        color: rule.color,
        order: rule.order,
        tradeKeywords: rule.tradeKeywords
      };
    }
  }
  return {
    id: 'other',
    label: '其他工序',
    color: '#475569',
    order: 99,
    tradeKeywords: ['綜合', '其他']
  };
}

interface EngineeringTeamsDashboardProps {
  currentUser: UserAccount | null;
  teams: EngineeringTeam[];
  quotations: Quotation[];
  settings?: QuoteSettings;
  canManageTeams: boolean;
  canViewAllEngineering?: boolean;
  onSaveTeam: (team: EngineeringTeam) => Promise<void>;
  onDeleteTeam: (id: string) => Promise<void>;
  onUpdateQuotationSteps?: (quoteId: string, steps: ScheduleStep[]) => Promise<void>;
  onUpdateSettings?: (newSettings: QuoteSettings) => Promise<void> | void;
  onOpenEngineeringCalendar?: () => void;
}

interface TeamDayAssignment {
  step: ResolvedEngStep;
  quote: Quotation;
}

function getTeamListIds(
  team: EngineeringTeam,
  validListsById?: Record<string, EngineeringTeamList>
): string[] {
  const ids = new Set<string>();
  if (Array.isArray(team.listIds)) {
    team.listIds.forEach(id => {
      if (typeof id === 'string' && id.trim()) ids.add(id.trim());
    });
  }
  if (typeof team.listId === 'string' && team.listId.trim()) {
    ids.add(team.listId.trim());
  }
  const arr = Array.from(ids);
  return validListsById ? arr.filter(id => Boolean(validListsById[id])) : arr;
}

export default function EngineeringTeamsDashboard({
  currentUser,
  teams,
  quotations,
  settings,
  canManageTeams,
  canViewAllEngineering = true,
  onSaveTeam,
  onDeleteTeam,
  onUpdateQuotationSteps,
  onUpdateSettings,
  onOpenEngineeringCalendar
}: EngineeringTeamsDashboardProps) {
  const [subView, setSubView] = useState<'calendar' | 'roster' | 'unassigned'>('calendar');

  // Selected month for calendar & workload stats
  const [targetDate, setTargetDate] = useState<Date>(() => new Date());
  const targetYear = targetDate.getFullYear();
  const targetMonth = targetDate.getMonth() + 1; // 1-12
  const monthPrefix = `${targetYear}-${String(targetMonth).padStart(2, '0')}`;

  // Selected team for monthly dispatch calendar export
  const [selectedTeamId, setSelectedTeamId] = useState<string>('');
  const [teamSearchQuery, setTeamSearchQuery] = useState<string>('');
  const [tradeFilter, setTradeFilter] = useState<string>('all');
  const [activeListFilter, setActiveListFilter] = useState<string>('all');
  const [rosterListFilter, setRosterListFilter] = useState<string>('all');

  // Team Form Modal State
  const [isTeamModalOpen, setIsTeamModalOpen] = useState<boolean>(false);
  const [editingTeam, setEditingTeam] = useState<EngineeringTeam | null>(null);
  const [formName, setFormName] = useState<string>('');
  const [formTrade, setFormTrade] = useState<string>('綜合承建團隊');
  const [formListIds, setFormListIds] = useState<string[]>([]);
  const [formLeaderName, setFormLeaderName] = useState<string>('');
  const [formPhone, setFormPhone] = useState<string>('');
  const [formColor, setFormColor] = useState<string>(TEAM_COLOR_PRESETS[0].hex);
  const [formMembers, setFormMembers] = useState<string>('');
  const [formRemarks, setFormRemarks] = useState<string>('');
  const [formIsActive, setFormIsActive] = useState<boolean>(true);
  const [formError, setFormError] = useState<string>('');
  const [isSavingTeam, setIsSavingTeam] = useState<boolean>(false);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  // Custom Lists Manager Modal State
  const [isListModalOpen, setIsListModalOpen] = useState<boolean>(false);
  const [newListName, setNewListName] = useState<string>('');
  const [newListColor, setNewListColor] = useState<string>(TEAM_COLOR_PRESETS[4].hex);
  const [editingListId, setEditingListId] = useState<string | null>(null);
  const [editingListName, setEditingListName] = useState<string>('');
  const [editingListColor, setEditingListColor] = useState<string>(TEAM_COLOR_PRESETS[0].hex);
  const [activeManageListId, setActiveManageListId] = useState<string>('');
  const [savingListToggleTeamId, setSavingListToggleTeamId] = useState<string | null>(null);
  const [listDeleteConfirmId, setListDeleteConfirmId] = useState<string | null>(null);

  // Export & Copy Feedback States
  const printRef = useRef<HTMLDivElement>(null);
  const [isGeneratingImage, setIsGeneratingImage] = useState<boolean>(false);
  const [copiedText, setCopiedText] = useState<boolean>(false);
  const [assigningKey, setAssigningKey] = useState<string | null>(null);

  // Unassigned steps categorization & batch dispatch states
  const [unassignedGroupMode, setUnassignedGroupMode] = useState<'category' | 'exact'>('category');
  const [unassignedCategoryFilter, setUnassignedCategoryFilter] = useState<string>('all');
  const [unassignedSearchQuery, setUnassignedSearchQuery] = useState<string>('');
  const [collapsedUnassignedGroups, setCollapsedUnassignedGroups] = useState<Record<string, boolean>>({});
  const [groupBatchTeamSelection, setGroupBatchTeamSelection] = useState<Record<string, string>>({});
  const [selectedUnassignedByGroup, setSelectedUnassignedByGroup] = useState<Record<string, Record<string, boolean>>>({});
  const [batchAssigningGroupKey, setBatchAssigningGroupKey] = useState<string | null>(null);
  const [batchAssignNotice, setBatchAssignNotice] = useState<string | null>(null);

  const publicHolidaysMap = useMemo(() => getPublicHolidaysMap(settings), [settings]);
  const todayStr = getTodayDateString();

  // Active scheduled projects resolved timelines
  const resolvedTimelines = useMemo(() => {
    return quotations
      .filter(isActiveScheduledQuotation)
      .map(q => resolveQuotationEngineeringTimeline(q, publicHolidaysMap, todayStr));
  }, [quotations, publicHolidaysMap, todayStr]);

  // Custom engineering team lists (ordered)
  const teamLists = useMemo<EngineeringTeamList[]>(() => {
    const raw = settings?.engineeringTeamLists || [];
    return [...raw].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  }, [settings?.engineeringTeamLists]);

  const teamListsById = useMemo(() => {
    const map: Record<string, EngineeringTeamList> = {};
    teamLists.forEach(l => {
      map[l.id] = l;
    });
    return map;
  }, [teamLists]);

  // Teams lookup map
  const teamsById = useMemo(() => {
    const map: Record<string, EngineeringTeam> = {};
    teams.forEach(t => {
      map[t.id] = t;
    });
    return map;
  }, [teams]);

  // Count teams per custom list & unlisted teams (a team can belong to multiple lists)
  const { listCounts, unlistedTeamsCount } = useMemo(() => {
    const counts: Record<string, number> = {};
    teamLists.forEach(l => {
      counts[l.id] = 0;
    });
    let unlisted = 0;
    teams.forEach(t => {
      const memberListIds = getTeamListIds(t, teamListsById);
      if (memberListIds.length > 0) {
        memberListIds.forEach(lid => {
          counts[lid] = (counts[lid] || 0) + 1;
        });
      } else {
        unlisted++;
      }
    });
    return { listCounts: counts, unlistedTeamsCount: unlisted };
  }, [teams, teamLists, teamListsById]);

  // Effective selected team (auto-select first active team if none selected or deleted)
  const effectiveSelectedTeam = useMemo(() => {
    if (selectedTeamId && teamsById[selectedTeamId]) {
      return teamsById[selectedTeamId];
    }
    const firstActive = teams.find(t => t.isActive) || teams[0] || null;
    return firstActive;
  }, [selectedTeamId, teamsById, teams]);

  // Compute monthly workload per team & unassigned steps in target month
  const {
    teamMonthlyStats,
    unassignedMonthSteps,
    allMonthStepsCount
  } = useMemo(() => {
    const daysInMonth = new Date(targetYear, targetMonth, 0).getDate();
    const monthStartStr = `${monthPrefix}-01`;
    const monthEndStr = `${monthPrefix}-${String(daysInMonth).padStart(2, '0')}`;

    const stats: Record<
      string,
      {
        workDaysSet: Set<string>;
        dayAssignments: Record<string, TeamDayAssignment[]>;
        unitSteps: Array<{
          quote: Quotation;
          step: ResolvedEngStep;
          monthDates: string[];
        }>;
        distinctUnitsCount: number;
        overlapDaysCount: number;
      }
    > = {};

    teams.forEach(t => {
      stats[t.id] = {
        workDaysSet: new Set<string>(),
        dayAssignments: {},
        unitSteps: [],
        distinctUnitsCount: 0,
        overlapDaysCount: 0
      };
    });

    const unassigned: Array<{ quote: Quotation; step: ResolvedEngStep; monthDates: string[] }> = [];
    let totalMonthSteps = 0;

    resolvedTimelines.forEach(proj => {
      proj.steps.forEach(step => {
        if (step.startDate > monthEndStr || step.endDate < monthStartStr) {
          return;
        }
        const allStepDates = expandStepWorkingDates(step, publicHolidaysMap);
        const monthDates = allStepDates.filter(d => d >= monthStartStr && d <= monthEndStr);
        if (monthDates.length === 0) return;

        totalMonthSteps++;

        const validAssignedIds = getStepAssignedTeamIds(step).filter(id => Boolean(stats[id]));
        if (validAssignedIds.length > 0) {
          validAssignedIds.forEach(tId => {
            const entry = stats[tId];
            entry.unitSteps.push({ quote: proj.quote, step, monthDates });
            monthDates.forEach(dStr => {
              entry.workDaysSet.add(dStr);
              if (!entry.dayAssignments[dStr]) {
                entry.dayAssignments[dStr] = [];
              }
              entry.dayAssignments[dStr].push({ step, quote: proj.quote });
            });
          });
        } else {
          unassigned.push({ quote: proj.quote, step, monthDates });
        }
      });
    });

    Object.values(stats).forEach(entry => {
      const unitSet = new Set(entry.unitSteps.map(u => u.quote.id));
      entry.distinctUnitsCount = unitSet.size;
      let overlaps = 0;
      Object.values(entry.dayAssignments).forEach(list => {
        const distinctSitesOnDay = new Set(list.map(item => item.quote.id)).size;
        if (distinctSitesOnDay > 1) overlaps++;
      });
      entry.overlapDaysCount = overlaps;
      entry.unitSteps.sort((a, b) => a.step.startDate.localeCompare(b.step.startDate));
    });

    unassigned.sort((a, b) => a.step.startDate.localeCompare(b.step.startDate));

    return {
      teamMonthlyStats: stats,
      unassignedMonthSteps: unassigned,
      allMonthStepsCount: totalMonthSteps
    };
  }, [resolvedTimelines, teams, targetYear, targetMonth, monthPrefix, publicHolidaysMap]);

  // Active teams sorted & categorized for dispatch dropdowns
  const activeTeams = useMemo(() => teams.filter(t => t.isActive), [teams]);

  // Grouped unassigned steps (by trade category or exact step name)
  const unassignedStepGroups = useMemo(() => {
    const q = unassignedSearchQuery.trim().toLowerCase();
    const filtered = q
      ? unassignedMonthSteps.filter(({ quote, step }) => {
          const orderNo = (quote.internalNumber || quote.id || '').toLowerCase();
          const addr = (quote.address || '').toLowerCase();
          const cust = (quote.customerName || '').toLowerCase();
          const sName = (step.stepName || '').toLowerCase();
          return orderNo.includes(q) || addr.includes(q) || cust.includes(q) || sName.includes(q);
        })
      : unassignedMonthSteps;

    const groupMap = new Map<
      string,
      {
        key: string;
        label: string;
        color: string;
        order: number;
        tradeKeywords: string[];
        items: Array<{ quote: Quotation; step: ResolvedEngStep; monthDates: string[]; itemKey: string }>;
        totalMonthDays: number;
        distinctUnitsCount: number;
      }
    >();

    filtered.forEach(entry => {
      const cat = classifyUnassignedStep(entry.step.stepName);
      const exactName = (entry.step.stepName || '').trim() || '未命名工序';
      const groupKey = unassignedGroupMode === 'category' ? cat.id : `exact:${exactName}`;
      const label = unassignedGroupMode === 'category' ? cat.label : exactName;

      if (!groupMap.has(groupKey)) {
        groupMap.set(groupKey, {
          key: groupKey,
          label,
          color: cat.color,
          order: cat.order,
          tradeKeywords: cat.tradeKeywords,
          items: [],
          totalMonthDays: 0,
          distinctUnitsCount: 0
        });
      }
      const grp = groupMap.get(groupKey)!;
      grp.items.push({
        ...entry,
        itemKey: `${entry.quote.id}-${entry.step.stepIndex}`
      });
      grp.totalMonthDays += entry.monthDates.length;
    });

    const groups = Array.from(groupMap.values()).map(grp => {
      const unitIds = new Set(grp.items.map(i => i.quote.id));
      grp.distinctUnitsCount = unitIds.size;
      grp.items.sort((a, b) => a.step.startDate.localeCompare(b.step.startDate));
      return grp;
    });

    groups.sort((a, b) => {
      if (a.order !== b.order) return a.order - b.order;
      return b.items.length - a.items.length || a.label.localeCompare(b.label, 'zh-Hant');
    });

    return groups;
  }, [unassignedMonthSteps, unassignedSearchQuery, unassignedGroupMode]);

  // Visible unassigned groups after category pill filter
  const visibleUnassignedGroups = useMemo(() => {
    if (unassignedCategoryFilter === 'all') return unassignedStepGroups;
    const matched = unassignedStepGroups.filter(g => g.key === unassignedCategoryFilter);
    return matched.length > 0 ? matched : unassignedStepGroups;
  }, [unassignedStepGroups, unassignedCategoryFilter]);

  const effectiveUnassignedFilter = useMemo(() => {
    if (unassignedCategoryFilter === 'all') return 'all';
    return unassignedStepGroups.some(g => g.key === unassignedCategoryFilter)
      ? unassignedCategoryFilter
      : 'all';
  }, [unassignedCategoryFilter, unassignedStepGroups]);

  // Build 7-column calendar cells for target month (Sun-Sat)
  const calendarWeeks = useMemo(() => {
    const firstDayWeekday = new Date(targetYear, targetMonth - 1, 1).getDay(); // 0=Sun
    const daysInMonth = new Date(targetYear, targetMonth, 0).getDate();
    const cells: Array<{
      day: number | null;
      dateStr: string;
      weekday: number;
      offReason: ReturnType<typeof getEngDayOffReason> | null;
      isToday: boolean;
    }> = [];

    for (let i = 0; i < firstDayWeekday; i++) {
      cells.push({ day: null, dateStr: '', weekday: i, offReason: null, isToday: false });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const dt = new Date(targetYear, targetMonth - 1, d);
      const dateStr = formatLocalDateKey(dt);
      cells.push({
        day: d,
        dateStr,
        weekday: dt.getDay(),
        offReason: getEngDayOffReason(dateStr, publicHolidaysMap),
        isToday: dateStr === todayStr
      });
    }
    while (cells.length % 7 !== 0) {
      cells.push({
        day: null,
        dateStr: '',
        weekday: cells.length % 7,
        offReason: null,
        isToday: false
      });
    }

    const weeks: typeof cells[] = [];
    for (let i = 0; i < cells.length; i += 7) {
      weeks.push(cells.slice(i, i + 7));
    }
    return weeks;
  }, [targetYear, targetMonth, publicHolidaysMap, todayStr]);

  // Filtered teams for Roster view
  const filteredRosterTeams = useMemo(() => {
    return teams.filter(t => {
      if (tradeFilter !== 'all' && t.trade !== tradeFilter) return false;
      const memberListIds = getTeamListIds(t, teamListsById);
      if (rosterListFilter === 'unassigned') {
        if (memberListIds.length > 0) return false;
      } else if (rosterListFilter !== 'all') {
        if (!memberListIds.includes(rosterListFilter)) return false;
      }
      if (teamSearchQuery.trim()) {
        const q = teamSearchQuery.trim().toLowerCase();
        const listNames = memberListIds.map(id => teamListsById[id]?.name || '').join(' ');
        return (
          t.name.toLowerCase().includes(q) ||
          (t.trade || '').toLowerCase().includes(q) ||
          listNames.toLowerCase().includes(q) ||
          (t.leaderName || '').toLowerCase().includes(q) ||
          (t.phone || '').toLowerCase().includes(q) ||
          (t.members || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [teams, tradeFilter, rosterListFilter, teamListsById, teamSearchQuery]);

  const availableTrades = useMemo(() => {
    const set = new Set<string>();
    teams.forEach(t => {
      if (t.trade) set.add(t.trade);
    });
    return Array.from(set);
  }, [teams]);

  // Month Navigation
  const handlePrevMonth = () => {
    setTargetDate(prev => new Date(prev.getFullYear(), prev.getMonth() - 1, 1));
  };
  const handleNextMonth = () => {
    setTargetDate(prev => new Date(prev.getFullYear(), prev.getMonth() + 1, 1));
  };
  const handleGoToCurrentMonth = () => {
    setTargetDate(new Date());
  };

  // Team Modal Openers
  const openAddTeamModal = (presetListId?: string) => {
    if (!canManageTeams) return;
    setEditingTeam(null);
    setFormName('');
    setFormTrade('綜合承建團隊');
    const initialListId =
      presetListId !== undefined
        ? presetListId
        : activeListFilter !== 'all' && activeListFilter !== 'unassigned' && teamListsById[activeListFilter]
        ? activeListFilter
        : '';
    setFormListIds(initialListId ? [initialListId] : []);
    setFormLeaderName('');
    setFormPhone('');
    setFormColor(TEAM_COLOR_PRESETS[teams.length % TEAM_COLOR_PRESETS.length].hex);
    setFormMembers('');
    setFormRemarks('');
    setFormIsActive(true);
    setFormError('');
    setDeleteConfirmId(null);
    setIsTeamModalOpen(true);
  };

  const openEditTeamModal = (team: EngineeringTeam) => {
    if (!canManageTeams) return;
    setEditingTeam(team);
    setFormName(team.name);
    setFormTrade(team.trade || '綜合承建團隊');
    setFormListIds(getTeamListIds(team, teamListsById));
    setFormLeaderName(team.leaderName || '');
    setFormPhone(team.phone || '');
    setFormColor(team.color || TEAM_COLOR_PRESETS[0].hex);
    setFormMembers(team.members || '');
    setFormRemarks(team.remarks || '');
    setFormIsActive(team.isActive !== false);
    setFormError('');
    setDeleteConfirmId(null);
    setIsTeamModalOpen(true);
  };

  const handleSubmitTeamForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageTeams) return;
    const trimmedName = formName.trim();
    if (!trimmedName) {
      setFormError('請填寫工程團隊名稱');
      return;
    }

    setIsSavingTeam(true);
    setFormError('');
    try {
      const now = Date.now();
      const validFormListIds = formListIds.filter(id => Boolean(teamListsById[id]));
      const teamPayload: EngineeringTeam = {
        id: editingTeam ? editingTeam.id : `team_${now}_${Math.random().toString(36).slice(2, 6)}`,
        name: trimmedName,
        trade: formTrade.trim() || '綜合承建團隊',
        listId: validFormListIds[0] || undefined,
        listIds: validFormListIds.length > 0 ? validFormListIds : undefined,
        leaderName: formLeaderName.trim(),
        phone: formPhone.trim(),
        color: formColor,
        members: formMembers.trim(),
        remarks: formRemarks.trim(),
        isActive: formIsActive,
        createdBy: editingTeam?.createdBy || currentUser?.username || 'system',
        createdAt: editingTeam?.createdAt || now,
        updatedAt: now
      };
      await onSaveTeam(teamPayload);
      setSelectedTeamId(teamPayload.id);
      setIsTeamModalOpen(false);
    } catch (err) {
      console.error('Save team error:', err);
      setFormError('儲存工程團隊失敗，請檢查連線後再試。');
    } finally {
      setIsSavingTeam(false);
    }
  };

  const handleConfirmDeleteTeam = async (id: string) => {
    if (!canManageTeams) return;
    try {
      await onDeleteTeam(id);
      if (selectedTeamId === id) {
        setSelectedTeamId('');
      }
      setDeleteConfirmId(null);
      setIsTeamModalOpen(false);
    } catch (err) {
      console.error('Delete team error:', err);
      setFormError('刪除團隊失敗，請稍後再試。');
    }
  };

  // --- Custom Engineering Team Lists CRUD ---
  const persistTeamLists = async (nextLists: EngineeringTeamList[]) => {
    if (!onUpdateSettings) return;
    const normalized = nextLists.map((l, idx) => ({ ...l, order: idx }));
    const baseSettings: QuoteSettings = settings || {
      bankName: '',
      companyName: '',
      bankAccount: '',
      fpsId: '',
      defaultTerms: ''
    };
    await onUpdateSettings({
      ...baseSettings,
      engineeringTeamLists: normalized
    });
  };

  const openListManagerModal = (focusListId?: string) => {
    if (!canManageTeams) return;
    setNewListName('');
    setNewListColor(TEAM_COLOR_PRESETS[teamLists.length % TEAM_COLOR_PRESETS.length].hex);
    setEditingListId(null);
    setListDeleteConfirmId(null);
    if (focusListId && teamListsById[focusListId]) {
      setActiveManageListId(focusListId);
    } else if (activeListFilter !== 'all' && activeListFilter !== 'unassigned' && teamListsById[activeListFilter]) {
      setActiveManageListId(activeListFilter);
    } else {
      setActiveManageListId(teamLists[0]?.id || '');
    }
    setIsListModalOpen(true);
  };

  const handleCreateCustomList = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageTeams || !onUpdateSettings) return;
    const trimmed = newListName.trim();
    if (!trimmed) return;
    const newList: EngineeringTeamList = {
      id: `tlist_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: trimmed,
      color: newListColor,
      order: teamLists.length
    };
    const nextLists = [...teamLists, newList];
    await persistTeamLists(nextLists);
    setNewListName('');
    setNewListColor(TEAM_COLOR_PRESETS[nextLists.length % TEAM_COLOR_PRESETS.length].hex);
    setActiveManageListId(newList.id);
  };

  const handleSaveRenameList = async (listId: string) => {
    if (!canManageTeams || !onUpdateSettings) return;
    const trimmed = editingListName.trim();
    if (!trimmed) return;
    const nextLists = teamLists.map(l =>
      l.id === listId ? { ...l, name: trimmed, color: editingListColor } : l
    );
    await persistTeamLists(nextLists);
    setEditingListId(null);
  };

  const handleMoveCustomList = async (listId: string, direction: -1 | 1) => {
    if (!canManageTeams || !onUpdateSettings) return;
    const idx = teamLists.findIndex(l => l.id === listId);
    if (idx === -1) return;
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= teamLists.length) return;
    const nextLists = [...teamLists];
    [nextLists[idx], nextLists[targetIdx]] = [nextLists[targetIdx], nextLists[idx]];
    await persistTeamLists(nextLists);
  };

  const handleDeleteCustomList = async (listId: string) => {
    if (!canManageTeams || !onUpdateSettings) return;
    const nextLists = teamLists.filter(l => l.id !== listId);
    await persistTeamLists(nextLists);

    // Remove only the deleted listId from affected teams, preserving other list memberships
    const remainingListsMap: Record<string, EngineeringTeamList> = {};
    nextLists.forEach(l => {
      remainingListsMap[l.id] = l;
    });
    const affectedTeams = teams.filter(t => getTeamListIds(t, teamListsById).includes(listId));
    for (const t of affectedTeams) {
      const nextIds = getTeamListIds(t, remainingListsMap).filter(id => id !== listId);
      await onSaveTeam({
        ...t,
        listId: nextIds[0] || undefined,
        listIds: nextIds.length > 0 ? nextIds : undefined,
        updatedAt: Date.now()
      });
    }

    if (activeListFilter === listId) setActiveListFilter('all');
    if (rosterListFilter === listId) setRosterListFilter('all');
    if (activeManageListId === listId) setActiveManageListId(nextLists[0]?.id || '');
    setListDeleteConfirmId(null);
  };

  const handleToggleTeamInList = async (team: EngineeringTeam, listId: string) => {
    if (!canManageTeams) return;
    setSavingListToggleTeamId(team.id);
    try {
      const currentIds = getTeamListIds(team, teamListsById);
      const exists = currentIds.includes(listId);
      const nextIds = exists ? currentIds.filter(id => id !== listId) : [...currentIds, listId];
      await onSaveTeam({
        ...team,
        listId: nextIds[0] || undefined,
        listIds: nextIds.length > 0 ? nextIds : undefined,
        updatedAt: Date.now()
      });
    } finally {
      setSavingListToggleTeamId(null);
    }
  };

  // Assign a team directly to a step (from Unassigned quick view)
  const handleQuickAssignStepTeam = async (quote: Quotation, stepIndex: number, teamId: string) => {
    if (!onUpdateQuotationSteps || !canManageTeams) return;
    const team = teamsById[teamId];
    const key = `${quote.id}-${stepIndex}`;
    setAssigningKey(key);
    try {
      const updatedSteps = (quote.scheduleSteps || []).map((st, idx) =>
        idx === stepIndex
          ? {
              ...st,
              teamId: team ? team.id : undefined,
              teamName: team ? team.name : undefined,
              teamIds: team ? [team.id] : undefined,
              teamNames: team ? [team.name] : undefined
            }
          : st
      );
      await onUpdateQuotationSteps(quote.id, updatedSteps);
    } finally {
      setAssigningKey(null);
    }
  };

  // Batch assign a team to multiple steps (safely grouped by quotation id to avoid stale overwrites)
  const handleBatchAssignGroupSteps = async (
    groupKey: string,
    groupLabel: string,
    items: Array<{ quote: Quotation; step: ResolvedEngStep; itemKey: string }>,
    teamId: string
  ) => {
    if (!onUpdateQuotationSteps || !canManageTeams || !teamId || items.length === 0) return;
    const team = teamsById[teamId];
    if (!team) return;

    setBatchAssigningGroupKey(groupKey);
    setBatchAssignNotice(null);
    try {
      const updatesByQuote = new Map<string, { quote: Quotation; stepIndices: Set<number> }>();
      items.forEach(({ quote, step }) => {
        if (!updatesByQuote.has(quote.id)) {
          updatesByQuote.set(quote.id, { quote, stepIndices: new Set<number>() });
        }
        updatesByQuote.get(quote.id)!.stepIndices.add(step.stepIndex);
      });

      for (const { quote, stepIndices } of updatesByQuote.values()) {
        const updatedSteps = (quote.scheduleSteps || []).map((st, idx) =>
          stepIndices.has(idx)
            ? {
                ...st,
                teamId: team.id,
                teamName: team.name,
                teamIds: [team.id],
                teamNames: [team.name]
              }
            : st
        );
        await onUpdateQuotationSteps(quote.id, updatedSteps);
      }

      // Clear selections for this group after successful batch dispatch
      setSelectedUnassignedByGroup(prev => {
        const next = { ...prev };
        delete next[groupKey];
        return next;
      });
      setGroupBatchTeamSelection(prev => {
        const next = { ...prev };
        delete next[groupKey];
        return next;
      });
      setBatchAssignNotice(
        `已成功將「${groupLabel}」共 ${items.length} 項工序一次指派予「${team.name}」`
      );
    } finally {
      setBatchAssigningGroupKey(null);
    }
  };

  // Helper: render team <optgroup> options prioritizing teams matching the step category's trade
  const renderGroupedTeamOptions = (tradeKeywords: string[]) => {
    const recommended: EngineeringTeam[] = [];
    const othersByTrade = new Map<string, EngineeringTeam[]>();

    activeTeams.forEach(t => {
      const tradeStr = (t.trade || '').toLowerCase();
      const nameStr = (t.name || '').toLowerCase();
      const listNames = getTeamListIds(t, teamListsById)
        .map(lid => teamListsById[lid]?.name || '')
        .join(' ')
        .toLowerCase();

      const isRecommended = tradeKeywords.some(kw => {
        const k = kw.toLowerCase();
        return tradeStr.includes(k) || nameStr.includes(k) || listNames.includes(k);
      });

      if (isRecommended) {
        recommended.push(t);
      } else {
        const tradeGroup = t.trade || '其他團隊';
        if (!othersByTrade.has(tradeGroup)) {
          othersByTrade.set(tradeGroup, []);
        }
        othersByTrade.get(tradeGroup)!.push(t);
      }
    });

    return (
      <>
        {recommended.length > 0 && (
          <optgroup label="★ 對應工種推薦團隊">
            {recommended.map(t => (
              <option key={t.id} value={t.id}>
                ★ {t.name} ({t.trade})
              </option>
            ))}
          </optgroup>
        )}
        {Array.from(othersByTrade.entries()).map(([tradeLabel, tradeTeams]) => (
          <optgroup key={tradeLabel} label={tradeLabel}>
            {tradeTeams.map(t => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.trade})
              </option>
            ))}
          </optgroup>
        ))}
      </>
    );
  };

  // Print monthly team calendar using isolated hidden iframe (A4 Landscape)
  const handlePrintTeamCalendar = () => {
    if (!printRef.current || !effectiveSelectedTeam) return;
    const content = printRef.current.innerHTML;

    const oldIframe = document.getElementById('team-calendar-print-iframe');
    if (oldIframe) oldIframe.remove();

    const iframe = document.createElement('iframe');
    iframe.id = 'team-calendar-print-iframe';
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);

    const doc = iframe.contentWindow?.document;
    if (!doc) {
      window.print();
      return;
    }

    doc.open();
    doc.write(`
      <!DOCTYPE html>
      <html lang="zh-HK">
        <head>
          <meta charset="utf-8" />
          <title>${effectiveSelectedTeam.name} - ${targetYear}年${targetMonth}月施工工作月曆</title>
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
              font-size: 9pt;
            }
            .team-cal-sheet { width: 100%; }
            .cal-grid-table { width: 100%; border-collapse: collapse; table-layout: fixed; }
            .cal-grid-table th, .cal-grid-table td {
              border: 1px solid #cbd5e1;
              vertical-align: top;
              padding: 0;
            }
            .cal-grid-table th {
              background: #0f172a;
              color: #ffffff;
              font-weight: 800;
              text-align: center;
              padding: 5px 4px;
              font-size: 8.5pt;
            }
            .cal-grid-table td {
              height: 76px;
              font-size: 7.5pt;
            }
            .cal-day-header {
              display: flex;
              align-items: center;
              justify-content: space-between;
              padding: 4px 5px 3px;
            }
            .cal-lanes-wrap {
              padding-bottom: 4px;
            }
            .cal-lane-slot {
              position: relative;
              height: 32px;
              margin-bottom: 3px;
            }
            .cal-span-bar {
              position: absolute;
              top: 0;
              left: 2px;
              height: 32px;
              z-index: 10;
              border: 1px solid #cbd5e1;
              border-left-width: 3px;
              border-radius: 4px;
              background: #f8fafc;
              padding: 2px 5px;
              overflow: hidden;
              display: flex;
              flex-direction: column;
              justify-content: center;
            }
            .summary-table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 8pt; }
            .summary-table th, .summary-table td { border: 1px solid #cbd5e1; padding: 4px 6px; text-align: left; }
            .summary-table th { background: #f1f5f9; font-weight: 800; color: #1e293b; }
            .print-hidden { display: none !important; }
          </style>
        </head>
        <body>
          ${content}
        </body>
      </html>
    `);
    doc.close();

    setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch (e) {
        console.error(e);
        window.print();
      }
    }, 250);
  };

  // Download PNG image of monthly team calendar
  const handleDownloadPNG = async () => {
    if (!printRef.current || !effectiveSelectedTeam) return;
    try {
      setIsGeneratingImage(true);
      const canvas = await html2canvas(printRef.current, {
        scale: 2,
        useCORS: true,
        logging: false,
        backgroundColor: '#ffffff'
      });
      const url = canvas.toDataURL('image/png');
      const link = document.createElement('a');
      link.download = `${effectiveSelectedTeam.name}_工作月曆_${targetYear}年${String(targetMonth).padStart(2, '0')}月.png`;
      link.href = url;
      document.body.appendChild(link);
      link.click();
      setTimeout(() => link.remove(), 200);
    } catch (err) {
      console.error('Download team calendar PNG failed:', err);
      handlePrintTeamCalendar();
    } finally {
      setIsGeneratingImage(false);
    }
  };

  // Export standalone responsive HTML monthly calendar for mobile sharing
  const handleExportHTML = () => {
    if (!effectiveSelectedTeam || !printRef.current) return;
    const companyName = settings?.companyName || '築匠 ArtisanStudio';
    const sheetHtml = printRef.current.outerHTML;
    const htmlDoc = `<!DOCTYPE html>
<html lang="zh-HK">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${effectiveSelectedTeam.name} - ${targetYear}年${targetMonth}月施工月曆 | ${companyName}</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "PingFang HK", "Microsoft JhengHei", sans-serif; background: #f8fafc; padding: 16px; }
    @media print { body { background: #fff; padding: 0; } .no-print { display: none; } }
  </style>
</head>
<body>
  <div class="max-w-6xl mx-auto space-y-3">
    <div class="no-print flex items-center justify-between bg-slate-900 text-white px-4 py-2.5 rounded-xl text-xs">
      <span><strong>${companyName}</strong> · ${effectiveSelectedTeam.name}（${targetYear}年${targetMonth}月工作月曆）</span>
      <button onclick="window.print()" class="px-3 py-1 bg-amber-500 text-slate-950 font-bold rounded-lg cursor-pointer">列印 / 另存 PDF</button>
    </div>
    <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-sm overflow-x-auto">
      ${sheetHtml}
    </div>
  </div>
</body>
</html>`;

    const blob = new Blob([htmlDoc], { type: 'text/html;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${effectiveSelectedTeam.name}_工作月曆_${targetYear}年${String(targetMonth).padStart(2, '0')}月.html`;
    document.body.appendChild(link);
    link.click();
    setTimeout(() => {
      link.remove();
      URL.revokeObjectURL(url);
    }, 200);
  };

  // Copy formatted WhatsApp / WeChat text dispatch list for the team
  const handleCopyWhatsAppSchedule = async () => {
    if (!effectiveSelectedTeam) return;
    const stats = teamMonthlyStats[effectiveSelectedTeam.id];
    const companyName = settings?.companyName || '築匠 ArtisanStudio';
    const lines: string[] = [
      `📅 【${companyName}｜工程團隊每月派工通知】`,
      `👷 團隊：${effectiveSelectedTeam.name}（${effectiveSelectedTeam.trade}）`,
      ...(effectiveSelectedTeam.leaderName ? [`👤 領班：${effectiveSelectedTeam.leaderName}${effectiveSelectedTeam.phone ? ` (${effectiveSelectedTeam.phone})` : ''}`] : []),
      `🗓️ 月份：${targetYear}年${targetMonth}月`,
      `📊 總計：共 ${stats?.distinctUnitsCount || 0} 個單位 · ${stats?.workDaysSet.size || 0} 個工作天`,
      `--------------------------------`
    ];

    const sortedDates = Array.from(stats?.workDaysSet || []).sort();
    if (sortedDates.length === 0) {
      lines.push('本月暫未安排施工單位。');
    } else {
      const weekdayNames = ['日', '一', '二', '三', '四', '五', '六'];
      sortedDates.forEach(dateStr => {
        const dt = new Date(dateStr + 'T00:00:00');
        const w = weekdayNames[dt.getDay()];
        const assignments = stats.dayAssignments[dateStr] || [];
        lines.push(`📌 ${dateStr} (週${w})`);
        assignments.forEach(({ quote, step }) => {
          const unitNo = quote.internalNumber || quote.id;
          const addr = quote.address || quote.customerName || '未填寫地址';
          lines.push(`   • [${unitNo}] ${addr} — ${step.stepName}`);
        });
      });
    }

    if (stats && stats.unitSteps.length > 0) {
      lines.push(`--------------------------------`);
      lines.push(`📋 單位項目彙總：`);
      stats.unitSteps.forEach(({ quote, step, monthDates }) => {
        const unitNo = quote.internalNumber || quote.id;
        lines.push(`• ${unitNo}｜${quote.address || quote.customerName}｜${step.stepName}（${monthDates[0]} ~ ${monthDates[monthDates.length - 1]}，本月 ${monthDates.length} 天）`);
      });
    }

    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedText(true);
      setTimeout(() => setCopiedText(false), 2500);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = lines.join('\n');
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      setCopiedText(true);
      setTimeout(() => setCopiedText(false), 2500);
    }
  };

  const selectedTeamStats = effectiveSelectedTeam ? teamMonthlyStats[effectiveSelectedTeam.id] : null;
  const overlapDatesList = useMemo(() => {
    if (!selectedTeamStats) return [];
    return (Object.entries(selectedTeamStats.dayAssignments) as [string, TeamDayAssignment[]][])
      .filter(([_, list]) => new Set(list.map(i => i.quote.id)).size > 1)
      .map(([dateStr, list]) => ({ dateStr, list }))
      .sort((a, b) => a.dateStr.localeCompare(b.dateStr));
  }, [selectedTeamStats]);

  const companyDisplayName = settings?.companyName || '築匠 ArtisanStudio';

  return (
    <div id="engineering-teams-dashboard" className="space-y-4 text-left animate-fade-in">
      {/* Top Hero Header & Navigation */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                <Users className="w-5 h-5" />
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-black text-slate-900">
                  工程團隊管理 & 每月派工月曆
                </h2>
                {!canViewAllEngineering && (
                  <span
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-bold"
                    title="根據權限設定，目前僅計算與顯示與您相關（跟進同事／負責設計師）之工程單位"
                  >
                    <Lock className="w-3 h-3 text-amber-600 shrink-0" />
                    <span>僅限個人相關單位</span>
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Month Switcher */}
            <div className="flex items-center bg-slate-100 border border-slate-200 rounded-xl p-1">
              <button
                type="button"
                onClick={handlePrevMonth}
                className="p-1.5 rounded-lg hover:bg-white text-slate-600 hover:text-slate-900 transition-colors cursor-pointer"
                title="上個月"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-3 text-xs sm:text-sm font-black text-slate-800 font-mono tabular-nums whitespace-nowrap">
                {targetYear}年 {String(targetMonth).padStart(2, '0')}月
              </span>
              <button
                type="button"
                onClick={handleNextMonth}
                className="p-1.5 rounded-lg hover:bg-white text-slate-600 hover:text-slate-900 transition-colors cursor-pointer"
                title="下個月"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleGoToCurrentMonth}
                className="ml-1 px-2.5 py-1 text-xs font-bold text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg cursor-pointer transition-colors"
              >
                本月
              </button>
            </div>

            {onOpenEngineeringCalendar && (
              <button
                type="button"
                onClick={onOpenEngineeringCalendar}
                className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer border border-slate-200"
              >
                <Hammer className="w-3.5 h-3.5 text-amber-600" />
                <span>前往工程日曆派工</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}

            {canManageTeams && (
              <button
                type="button"
                onClick={() => openAddTeamModal()}
                className="px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-extrabold flex items-center gap-1.5 shadow-xs transition-all cursor-pointer active:scale-95"
              >
                <Plus className="w-4 h-4" />
                <span>新增工程團隊</span>
              </button>
            )}
          </div>
        </div>

        {/* Sub-view Tabs + Inline Summary Metrics */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-slate-100 pt-3">
          <div className="inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200 self-start">
            <button
              type="button"
              onClick={() => setSubView('calendar')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                subView === 'calendar'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <CalendarIcon className="w-3.5 h-3.5 text-amber-600" />
              <span>團隊每月工作月曆 & 匯出</span>
            </button>
            <button
              type="button"
              onClick={() => setSubView('roster')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                subView === 'roster'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users className="w-3.5 h-3.5 text-indigo-600" />
              <span>團隊名單管理 ({teams.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setSubView('unassigned')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                subView === 'unassigned'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-rose-600" />
              <span>待指派工序</span>
              {unassignedMonthSteps.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-rose-100 text-rose-700 text-[10px] font-black font-mono">
                  {unassignedMonthSteps.length}
                </span>
              )}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 font-medium tabular-nums">
            <span>
              啟用團隊 <strong className="text-slate-900">{teams.filter(t => t.isActive).length}</strong> 隊
            </span>
            <span aria-hidden="true">·</span>
            <span>
              本月活躍工序 <strong className="text-slate-900">{allMonthStepsCount}</strong> 項
            </span>
            <span aria-hidden="true">·</span>
            <span>
              已指派 <strong className="text-emerald-700">{allMonthStepsCount - unassignedMonthSteps.length}</strong> / {allMonthStepsCount}
            </span>
          </div>
        </div>
      </div>

      {/* Empty State if no teams created yet */}
      {teams.length === 0 ? (
        <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-12 text-center space-y-3">
          <div className="w-14 h-14 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto border border-amber-200">
            <Users className="w-7 h-7" />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h3 className="text-base font-black text-slate-800">尚未建立任何工程團隊</h3>
            <p className="text-xs text-slate-500 leading-relaxed">
              先新增您的工程團隊（例如：清拆班底、水電師傅組、泥水團隊、木工班等），即可於「工程日曆」為各單位工序指派團隊，並一鍵產出每月工作月曆。
            </p>
          </div>
          {canManageTeams ? (
            <button
              type="button"
              onClick={() => openAddTeamModal()}
              className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <Plus className="w-4 h-4" />
              <span>立即新增第一個工程團隊</span>
            </button>
          ) : (
            <p className="text-xs text-rose-600 font-bold">您目前僅具檢視權限，請聯絡管理員新增工程團隊。</p>
          )}
        </div>
      ) : (
        <>
          {/* --- VIEW 1: MONTHLY TEAM DISPATCH CALENDAR & EXPORT --- */}
          {subView === 'calendar' && effectiveSelectedTeam && (
            <div className="space-y-4">
              {/* Team Selector Pills Bar */}
              <div className="bg-white border border-slate-200 rounded-2xl p-3.5 shadow-xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-slate-700">選擇要檢視／匯出月曆的工程團隊：</span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleCopyWhatsAppSchedule}
                      className="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      {copiedText ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedText ? '已複製 WhatsApp 文字表' : '複製文字派工表'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleExportHTML}
                      className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
                      title="匯出獨立手機網頁月曆檔 (.html)"
                    >
                      <FileCode className="w-3.5 h-3.5" />
                      <span>匯出 HTML</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadPNG}
                      disabled={isGeneratingImage}
                      className="px-3 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-60"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{isGeneratingImage ? '生成圖片中...' : '匯出 PNG 圖片'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handlePrintTeamCalendar}
                      className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>列印 / 儲存 PDF</span>
                    </button>
                  </div>
                </div>

                <div className="space-y-3">
                  {/* Custom List Filter & Management Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50/90 border border-slate-200/80 rounded-xl px-3 py-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-slate-500 mr-1">
                        <FolderOpen className="w-3.5 h-3.5 text-amber-600" />
                        <span>自訂清單：</span>
                      </span>

                      <button
                        type="button"
                        onClick={() => setActiveListFilter('all')}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer border ${
                          activeListFilter === 'all'
                            ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                            : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                        }`}
                      >
                        全部團隊 ({teams.length})
                      </button>

                      {teamLists.map(list => {
                        const isActiveTab = activeListFilter === list.id;
                        const count = listCounts[list.id] || 0;
                        return (
                          <button
                            key={list.id}
                            type="button"
                            onClick={() => {
                              setActiveListFilter(list.id);
                              const firstTeamInList = teams.find(t => getTeamListIds(t, teamListsById).includes(list.id));
                              if (firstTeamInList) setSelectedTeamId(firstTeamInList.id);
                            }}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer border inline-flex items-center gap-1.5 ${
                              isActiveTab
                                ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                                : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                            }`}
                          >
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: list.color || '#d97706' }}
                            />
                            <span>{list.name}</span>
                            <span className={`font-mono text-[10px] ${isActiveTab ? 'text-slate-300' : 'text-slate-400'}`}>
                              ({count})
                            </span>
                          </button>
                        );
                      })}

                      {teamLists.length > 0 && unlistedTeamsCount > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setActiveListFilter('unassigned');
                            const firstUnlisted = teams.find(t => getTeamListIds(t, teamListsById).length === 0);
                            if (firstUnlisted) setSelectedTeamId(firstUnlisted.id);
                          }}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer border ${
                            activeListFilter === 'unassigned'
                              ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                              : 'bg-white hover:bg-slate-100 text-slate-600 border-slate-200'
                          }`}
                        >
                          未分類 ({unlistedTeamsCount})
                        </button>
                      )}
                    </div>

                    {canManageTeams && onUpdateSettings && (
                      <button
                        type="button"
                        onClick={() => openListManagerModal()}
                        className="px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 rounded-lg text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer transition-colors shrink-0"
                      >
                        <Tags className="w-3 h-3" />
                        <span>{teamLists.length === 0 ? '新增自訂分類清單' : '管理自訂清單 / 歸類'}</span>
                      </button>
                    )}
                  </div>

                  {/* Team Selector Pills (grouped by custom list when "all" & lists exist, or filtered list) */}
                  {(() => {
                    const renderTeamPill = (team: EngineeringTeam, showListBadge: boolean, keyPrefix: string = '') => {
                      const st = teamMonthlyStats[team.id];
                      const isSelected = effectiveSelectedTeam.id === team.id;
                      const daysCount = st?.workDaysSet.size || 0;
                      const unitsCount = st?.distinctUnitsCount || 0;
                      const assignedLists = getTeamListIds(team, teamListsById)
                        .map(id => teamListsById[id])
                        .filter(Boolean);

                      return (
                        <button
                          key={`${keyPrefix}${team.id}`}
                          type="button"
                          onClick={() => setSelectedTeamId(team.id)}
                          onDoubleClick={() => {
                            if (canManageTeams) {
                              setSelectedTeamId(team.id);
                              openEditTeamModal(team);
                            }
                          }}
                          title={canManageTeams ? '點擊切換團隊月曆 · 雙擊修改工程團隊詳情' : '點擊切換團隊月曆'}
                          className={`px-3 py-2 rounded-xl border text-left transition-all cursor-pointer flex items-center gap-2 ${
                            isSelected
                              ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                              : 'bg-slate-50 hover:bg-slate-100 text-slate-800 border-slate-200'
                          } ${!team.isActive ? 'opacity-60' : ''}`}
                        >
                          <span
                            className="w-3 h-3 rounded-full shrink-0 border border-white/50"
                            style={{ backgroundColor: team.color }}
                          />
                          <div className="leading-tight">
                            <div className="text-xs font-extrabold flex items-center gap-1.5 flex-wrap">
                              <span>{team.name}</span>
                              {showListBadge &&
                                assignedLists.map(assignedList => (
                                  <span
                                    key={assignedList.id}
                                    className={`text-[9.5px] px-1.5 py-0.2 rounded font-bold ${
                                      isSelected ? 'bg-white/15 text-amber-200' : 'bg-amber-50 text-amber-800 border border-amber-200/80'
                                    }`}
                                  >
                                    {assignedList.name}
                                  </span>
                                ))}
                              {!team.isActive && (
                                <span className="text-[9px] px-1 rounded bg-slate-200 text-slate-600 font-bold">停用</span>
                              )}
                            </div>
                            <div className={`text-[10px] font-mono tabular-nums ${isSelected ? 'text-slate-300' : 'text-slate-500'}`}>
                              {team.trade} · {unitsCount} 單位 / {daysCount} 天
                            </div>
                          </div>
                        </button>
                      );
                    };

                    if (activeListFilter === 'all' && teamLists.length > 0) {
                      const unlisted = teams.filter(t => getTeamListIds(t, teamListsById).length === 0);
                      return (
                        <div className="space-y-2.5">
                          {teamLists.map(list => {
                            const groupTeams = teams.filter(t => getTeamListIds(t, teamListsById).includes(list.id));
                            if (groupTeams.length === 0) return null;
                            return (
                              <div key={list.id} className="space-y-1.5">
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-1.5 text-[11px] font-extrabold text-slate-600">
                                    <span
                                      className="w-2 h-2 rounded-full"
                                      style={{ backgroundColor: list.color || '#d97706' }}
                                    />
                                    <span>{list.name}</span>
                                    <span className="text-[10px] font-mono text-slate-400">({groupTeams.length})</span>
                                  </div>
                                  {canManageTeams && onUpdateSettings && (
                                    <button
                                      type="button"
                                      onClick={() => openListManagerModal(list.id)}
                                      className="text-[10px] font-bold text-slate-400 hover:text-amber-700 cursor-pointer"
                                    >
                                      調整此清單成員
                                    </button>
                                  )}
                                </div>
                                <div className="flex flex-wrap gap-2">
                                  {groupTeams.map(team => renderTeamPill(team, false, `${list.id}_`))}
                                </div>
                              </div>
                            );
                          })}

                          {unlisted.length > 0 && (
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5 text-[11px] font-extrabold text-slate-500">
                                  <span className="w-2 h-2 rounded-full bg-slate-300" />
                                  <span>未分類團隊</span>
                                  <span className="text-[10px] font-mono text-slate-400">({unlisted.length})</span>
                                </div>
                              </div>
                              <div className="flex flex-wrap gap-2">
                                {unlisted.map(team => renderTeamPill(team, false, 'unlisted_'))}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    }

                    const visibleTeams =
                      activeListFilter === 'all'
                        ? teams
                        : activeListFilter === 'unassigned'
                        ? teams.filter(t => getTeamListIds(t, teamListsById).length === 0)
                        : teams.filter(t => getTeamListIds(t, teamListsById).includes(activeListFilter));

                    if (visibleTeams.length === 0) {
                      return (
                        <div className="py-4 px-3 border border-dashed border-slate-200 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                          <span>此自訂清單目前尚未加入任何工程團隊。</span>
                          {canManageTeams && onUpdateSettings && activeListFilter !== 'unassigned' && (
                            <button
                              type="button"
                              onClick={() => openListManagerModal(activeListFilter)}
                              className="px-3 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-[11px] font-bold cursor-pointer"
                            >
                              立即勾選歸類團隊到此清單
                            </button>
                          )}
                        </div>
                      );
                    }

                    return (
                      <div className="flex flex-wrap gap-2">
                        {visibleTeams.map(team => renderTeamPill(team, activeListFilter === 'all'))}
                      </div>
                    );
                  })()}
                </div>

                {/* Conflict / Multi-site Overlap Warning */}
                {overlapDatesList.length > 0 && (
                  <div className="bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-amber-900">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <p className="font-extrabold">
                        提醒：「{effectiveSelectedTeam.name}」於 {targetYear}年{targetMonth}月共有 {overlapDatesList.length} 天同時被指派至多個單位施工
                      </p>
                      <p className="text-[11px] text-amber-800">
                        重疊日期：{overlapDatesList.slice(0, 6).map(o => o.dateStr.slice(5)).join('、')}
                        {overlapDatesList.length > 6 ? ` 等共 ${overlapDatesList.length} 天` : ''}
                        （請確認師傅人手分派是否足夠）。
                      </p>
                    </div>
                  </div>
                )}
              </div>

              {/* Printable / Exportable Monthly Team Calendar Card */}
              <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-xs overflow-x-auto">
                <div ref={printRef} className="team-cal-sheet min-w-[820px] space-y-4 bg-white text-slate-900">
                  {/* Sheet Header */}
                  <div className="flex items-start justify-between gap-4 border-b-2 border-slate-900 pb-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span
                          className="inline-block w-3.5 h-3.5 rounded-full"
                          style={{ backgroundColor: effectiveSelectedTeam.color }}
                        />
                        <span className="text-xs font-extrabold tracking-wider text-slate-500 uppercase">
                          {companyDisplayName} · 工程團隊工作月曆
                        </span>
                      </div>
                      <h3 className="text-xl font-black text-slate-900 flex items-center gap-2.5 flex-wrap">
                        <span>{effectiveSelectedTeam.name}</span>
                        <span
                          className="text-xs font-bold px-2.5 py-0.5 rounded-md text-white"
                          style={{ backgroundColor: effectiveSelectedTeam.color }}
                        >
                          {effectiveSelectedTeam.trade}
                        </span>
                      </h3>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 font-medium">
                        {effectiveSelectedTeam.leaderName && (
                          <span className="inline-flex items-center gap-1">
                            <User className="w-3.5 h-3.5 text-slate-400" />
                            領班：{effectiveSelectedTeam.leaderName}
                          </span>
                        )}
                        {effectiveSelectedTeam.phone && (
                          <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                            <Phone className="w-3.5 h-3.5 text-slate-400" />
                            {effectiveSelectedTeam.phone}
                          </span>
                        )}
                        {effectiveSelectedTeam.members && (
                          <span className="text-slate-500">成員：{effectiveSelectedTeam.members}</span>
                        )}
                      </div>
                    </div>

                    <div className="text-right shrink-0 space-y-1">
                      <div className="text-lg font-black font-mono tabular-nums text-slate-900">
                        {targetYear}年 {String(targetMonth).padStart(2, '0')}月
                      </div>
                      <div className="text-xs font-bold text-slate-600 font-mono tabular-nums">
                        派工單位：<strong className="text-slate-900">{selectedTeamStats?.distinctUnitsCount || 0}</strong> 處 ｜ 施工天數：<strong className="text-amber-700">{selectedTeamStats?.workDaysSet.size || 0}</strong> 天
                      </div>
                      <div className="text-[10px] text-slate-400 font-mono">
                        製表日期：{todayStr}
                      </div>
                    </div>
                  </div>

                  {/* 7-Column Monthly Calendar Grid */}
                  <table className="cal-grid-table w-full border-collapse table-fixed border border-slate-300">
                    <thead>
                      <tr className="bg-slate-900 text-white text-xs font-extrabold">
                        <th className="py-2 border border-slate-700 text-rose-200">星期日 (Sun)</th>
                        <th className="py-2 border border-slate-700">星期一 (Mon)</th>
                        <th className="py-2 border border-slate-700">星期二 (Tue)</th>
                        <th className="py-2 border border-slate-700">星期三 (Wed)</th>
                        <th className="py-2 border border-slate-700">星期四 (Thu)</th>
                        <th className="py-2 border border-slate-700">星期五 (Fri)</th>
                        <th className="py-2 border border-slate-700 text-slate-300">星期六 (Sat)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {calendarWeeks.map((week, wIdx) => {
                        // Compute per-week horizontal lanes so each unit stays on the same row and consecutive days connect seamlessly
                        const weekDayAssignments = week.map(cell =>
                          cell.day && cell.dateStr
                            ? selectedTeamStats?.dayAssignments[cell.dateStr] || []
                            : []
                        );

                        type WeekSlot = {
                          key: string;
                          quoteId: string;
                          unitNo: string;
                          firstCol: number;
                          lastCol: number;
                          daysMap: Record<number, TeamDayAssignment>;
                        };
                        const slotMap = new Map<string, WeekSlot>();

                        weekDayAssignments.forEach((dayList, cIdx) => {
                          const quoteSeenCount: Record<string, number> = {};
                          dayList.forEach(item => {
                            const subIdx = quoteSeenCount[item.quote.id] || 0;
                            quoteSeenCount[item.quote.id] = subIdx + 1;
                            const slotKey = `${item.quote.id}::${subIdx}`;
                            if (!slotMap.has(slotKey)) {
                              slotMap.set(slotKey, {
                                key: slotKey,
                                quoteId: item.quote.id,
                                unitNo: item.quote.internalNumber || item.quote.id,
                                firstCol: cIdx,
                                lastCol: cIdx,
                                daysMap: {}
                              });
                            }
                            const slot = slotMap.get(slotKey)!;
                            if (cIdx < slot.firstCol) slot.firstCol = cIdx;
                            if (cIdx > slot.lastCol) slot.lastCol = cIdx;
                            slot.daysMap[cIdx] = item;
                          });
                        });

                        const sortedSlots = Array.from(slotMap.values()).sort((a, b) => {
                          if (a.firstCol !== b.firstCol) return a.firstCol - b.firstCol;
                          const spanA = a.lastCol - a.firstCol;
                          const spanB = b.lastCol - b.firstCol;
                          if (spanA !== spanB) return spanB - spanA;
                          return a.unitNo.localeCompare(b.unitNo);
                        });

                        // Greedy interval packing per week: non-overlapping units share a lane, same unit stays aligned on one row across the week
                        const laneEndCols: number[] = [];
                        const weekCellLanes: Array<Record<number, TeamDayAssignment>> = Array.from(
                          { length: 7 },
                          () => ({})
                        );

                        sortedSlots.forEach(slot => {
                          let assignedLane = laneEndCols.findIndex(endCol => endCol < slot.firstCol);
                          if (assignedLane === -1) {
                            assignedLane = laneEndCols.length;
                            laneEndCols.push(slot.lastCol);
                          } else {
                            laneEndCols[assignedLane] = slot.lastCol;
                          }
                          Object.entries(slot.daysMap).forEach(([colStr, item]) => {
                            weekCellLanes[Number(colStr)][assignedLane] = item;
                          });
                        });

                        const weekLaneCount = laneEndCols.length;

                        return (
                          <tr key={wIdx}>
                            {week.map((cell, cIdx) => {
                              if (!cell.day || !cell.offReason) {
                                return (
                                  <td
                                    key={`empty-${wIdx}-${cIdx}`}
                                    className="border border-slate-200 bg-slate-50/70 h-24 align-top p-0"
                                  />
                                );
                              }

                              const isHoliday =
                                cell.offReason.type === 'public_holiday' || cell.offReason.type === 'cny_break';
                              const isWeekend = cell.offReason.type === 'weekend';
                              const assignments = weekDayAssignments[cIdx];
                              const distinctSitesOnDay = new Set(assignments.map(a => a.quote.id)).size;

                              return (
                                <td
                                  key={cell.dateStr}
                                  className={`border border-slate-300 h-24 align-top p-0 transition-colors ${
                                    cell.isToday
                                      ? 'bg-amber-50/60'
                                      : isHoliday
                                      ? 'bg-rose-50/60'
                                      : isWeekend
                                      ? 'bg-slate-100/75'
                                      : 'bg-white'
                                  }`}
                                >
                                  <div className="cal-day-header flex items-center justify-between gap-1 px-1.5 pt-1.5 pb-1">
                                    <span
                                      className={`text-xs font-mono tabular-nums font-extrabold leading-none ${
                                        cell.isToday
                                          ? 'bg-amber-600 text-white px-1.5 py-0.5 rounded'
                                          : isHoliday || cell.weekday === 0
                                          ? 'text-rose-600'
                                          : isWeekend
                                          ? 'text-slate-400'
                                          : 'text-slate-800'
                                      }`}
                                    >
                                      {cell.day}
                                    </span>
                                    {cell.offReason.label ? (
                                      <span
                                        className={`text-[9px] font-bold truncate px-1 rounded ${
                                          isHoliday
                                            ? 'bg-rose-100 text-rose-700'
                                            : 'text-slate-400'
                                        }`}
                                        title={cell.offReason.label}
                                      >
                                        {cell.offReason.shortTag || (isWeekend ? '休' : '')}
                                      </span>
                                    ) : distinctSitesOnDay > 1 ? (
                                      <span className="text-[9px] font-extrabold bg-amber-100 text-amber-800 px-1 rounded border border-amber-300">
                                        {distinctSitesOnDay}處
                                      </span>
                                    ) : null}
                                  </div>

                                  {/* Aligned Horizontal Lanes: consecutive days of the same unit connect into one bar */}
                                  {weekLaneCount > 0 && (
                                    <div className="cal-lanes-wrap pb-1.5 space-y-1">
                                      {Array.from({ length: weekLaneCount }).map((_, laneIdx) => {
                                        const item = weekCellLanes[cIdx][laneIdx];
                                        if (!item) {
                                          return <div key={`empty-lane-${laneIdx}`} className="cal-lane-slot h-[34px]" />;
                                        }

                                        const { quote, step } = item;
                                        const prevItem = cIdx > 0 ? weekCellLanes[cIdx - 1][laneIdx] : undefined;
                                        const isSameAsPrev = Boolean(
                                          prevItem &&
                                            prevItem.quote.id === quote.id &&
                                            prevItem.step.stepIndex === step.stepIndex
                                        );

                                        if (isSameAsPrev) {
                                          // Continuation cell: reserve vertical lane height while the start-day bar spans across
                                          return <div key={`cont-lane-${laneIdx}`} className="cal-lane-slot h-[34px]" />;
                                        }

                                        let spanLen = 1;
                                        for (let k = cIdx + 1; k < 7; k++) {
                                          const nextItem = weekCellLanes[k][laneIdx];
                                          if (
                                            nextItem &&
                                            nextItem.quote.id === quote.id &&
                                            nextItem.step.stepIndex === step.stepIndex
                                          ) {
                                            spanLen++;
                                          } else {
                                            break;
                                          }
                                        }

                                        const unitNo = quote.internalNumber || quote.id;
                                        const siteTitle = quote.address || quote.customerName || unitNo;
                                        const continuesFromPrevUnit = Boolean(
                                          prevItem && prevItem.quote.id === quote.id
                                        );
                                        const endColItem =
                                          cIdx + spanLen < 7 ? weekCellLanes[cIdx + spanLen][laneIdx] : undefined;
                                        const continuesToNextUnit = Boolean(
                                          endColItem && endColItem.quote.id === quote.id
                                        );

                                        const roundingClass =
                                          continuesFromPrevUnit && continuesToNextUnit
                                            ? 'rounded-none'
                                            : continuesFromPrevUnit
                                            ? 'rounded-r-[5px] rounded-l-none'
                                            : continuesToNextUnit
                                            ? 'rounded-l-[5px] rounded-r-none'
                                            : 'rounded-[5px]';

                                        const barWidthCalc =
                                          spanLen === 1
                                            ? 'calc(100% - 4px)'
                                            : `calc(${spanLen * 100}% + ${spanLen - 5}px)`;

                                        return (
                                          <div
                                            key={`bar-lane-${laneIdx}-${quote.id}-${step.stepIndex}`}
                                            className="cal-lane-slot relative h-[34px]"
                                          >
                                            <div
                                              className={`cal-span-bar absolute top-0 left-[2px] h-[34px] z-10 px-1.5 py-0.5 text-[10px] leading-tight bg-slate-50 border border-slate-300 border-l-[3.5px] overflow-hidden flex flex-col justify-center shadow-2xs ${roundingClass}`}
                                              style={{
                                                width: barWidthCalc,
                                                borderLeftColor: effectiveSelectedTeam.color
                                              }}
                                              title={`${unitNo} | ${siteTitle} | ${step.stepName} (${step.startDate} ~ ${step.endDate})`}
                                            >
                                              <div className="flex items-center justify-between gap-1.5 min-w-0">
                                                <span className="font-extrabold text-slate-900 truncate">
                                                  {siteTitle}
                                                </span>
                                                {spanLen >= 2 && (
                                                  <span className="font-mono text-[9.5px] text-slate-500 shrink-0">
                                                    {unitNo}
                                                  </span>
                                                )}
                                              </div>
                                              <div className="flex items-center justify-between gap-1 mt-0.5 text-[9.5px] min-w-0">
                                                <span
                                                  className="font-bold truncate"
                                                  style={{ color: effectiveSelectedTeam.color }}
                                                >
                                                  {step.stepName}
                                                  {spanLen >= 2 ? ` (${spanLen}天)` : ''}
                                                </span>
                                                {spanLen === 1 && (
                                                  <span className="font-mono text-[9px] text-slate-400 shrink-0">
                                                    {unitNo}
                                                  </span>
                                                )}
                                              </div>
                                            </div>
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
                      })}
                    </tbody>
                  </table>

                  {/* Monthly Unit Breakdown Table */}
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                        <Building2 className="w-3.5 h-3.5 text-amber-600" />
                        <span>{targetYear}年{targetMonth}月 派工單位及工作項目明細</span>
                      </h4>
                      {effectiveSelectedTeam.remarks && (
                        <span className="text-[11px] text-slate-500">
                          備註：{effectiveSelectedTeam.remarks}
                        </span>
                      )}
                    </div>

                    {!selectedTeamStats || selectedTeamStats.unitSteps.length === 0 ? (
                      <div className="py-5 border border-dashed border-slate-200 rounded-xl text-center text-xs text-slate-400">
                        「{effectiveSelectedTeam.name}」於 {targetYear}年{targetMonth}月 暫未指派任何單位工序。請於「工程日曆」點擊各單位工序進行指派。
                      </div>
                    ) : (
                      <table className="summary-table w-full border-collapse text-xs border border-slate-300">
                        <thead>
                          <tr className="bg-slate-100 text-slate-800 font-extrabold">
                            <th className="border border-slate-300 px-2.5 py-1.5 w-28">工程單號</th>
                            <th className="border border-slate-300 px-2.5 py-1.5">單位 / 施工地址</th>
                            <th className="border border-slate-300 px-2.5 py-1.5 w-40">負責工程項目 / 工序</th>
                            <th className="border border-slate-300 px-2.5 py-1.5 w-44">本月施工日期</th>
                            <th className="border border-slate-300 px-2.5 py-1.5 w-20 text-center">本月天數</th>
                            <th className="border border-slate-300 px-2.5 py-1.5 w-28">設計師</th>
                          </tr>
                        </thead>
                        <tbody>
                          {selectedTeamStats.unitSteps.map(({ quote, step, monthDates }, idx) => (
                            <tr key={`${quote.id}-${step.stepIndex}-${idx}`} className="hover:bg-slate-50">
                              <td className="border border-slate-300 px-2.5 py-1.5 font-mono font-bold text-slate-900">
                                {quote.internalNumber || quote.id}
                              </td>
                              <td className="border border-slate-300 px-2.5 py-1.5 font-semibold text-slate-800">
                                {quote.address || quote.customerName || '未填寫地址'}
                              </td>
                              <td className="border border-slate-300 px-2.5 py-1.5 font-bold" style={{ color: effectiveSelectedTeam.color }}>
                                {step.stepName}
                              </td>
                              <td className="border border-slate-300 px-2.5 py-1.5 font-mono text-[11px] text-slate-600">
                                {monthDates[0]} ~ {monthDates[monthDates.length - 1]}
                                <div className="text-[10px] text-slate-400">
                                  ({monthDates.map(d => `${Number(d.slice(8))}日`).join('、')})
                                </div>
                              </td>
                              <td className="border border-slate-300 px-2.5 py-1.5 text-center font-mono font-bold text-slate-900">
                                {monthDates.length} 天
                              </td>
                              <td className="border border-slate-300 px-2.5 py-1.5 text-slate-600">
                                {quote.designer || '-'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* --- VIEW 2: TEAM ROSTER & CRUD --- */}
          {subView === 'roster' && (
            <div className="space-y-4">
              {/* Filter Bar */}
              <div className="bg-white border border-slate-200 rounded-2xl p-3.5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-md">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="搜尋團隊名稱、工種、領班、電話..."
                    value={teamSearchQuery}
                    onChange={(e) => setTeamSearchQuery(e.target.value)}
                    className="w-full pl-9 pr-8 py-2 text-xs border border-slate-200 rounded-xl focus:outline-none focus:border-amber-500 font-medium"
                  />
                  {teamSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setTeamSearchQuery('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  {teamLists.length > 0 && (
                    <select
                      value={rosterListFilter}
                      onChange={(e) => setRosterListFilter(e.target.value)}
                      className="px-3 py-2 text-xs font-bold border border-slate-200 rounded-xl bg-white text-slate-700 focus:outline-none focus:border-amber-500"
                    >
                      <option value="all">全部自訂清單 ({teams.length})</option>
                      {teamLists.map(list => (
                        <option key={list.id} value={list.id}>
                          {list.name} ({listCounts[list.id] || 0})
                        </option>
                      ))}
                      {unlistedTeamsCount > 0 && (
                        <option value="unassigned">未分類 ({unlistedTeamsCount})</option>
                      )}
                    </select>
                  )}

                  <select
                    value={tradeFilter}
                    onChange={(e) => setTradeFilter(e.target.value)}
                    className="px-3 py-2 text-xs font-bold border border-slate-200 rounded-xl bg-white text-slate-700 focus:outline-none focus:border-amber-500"
                  >
                    <option value="all">全部工種 ({teams.length})</option>
                    {availableTrades.map(trade => (
                      <option key={trade} value={trade}>{trade}</option>
                    ))}
                  </select>

                  {canManageTeams && onUpdateSettings && (
                    <button
                      type="button"
                      onClick={() => openListManagerModal()}
                      className="px-3 py-2 text-xs font-bold border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 rounded-xl inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Tags className="w-3.5 h-3.5" />
                      <span>管理自訂清單</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Team Cards Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {filteredRosterTeams.map(team => {
                  const st = teamMonthlyStats[team.id];
                  const unitsCount = st?.distinctUnitsCount || 0;
                  const workDays = st?.workDaysSet.size || 0;
                  const overlaps = st?.overlapDaysCount || 0;
                  const assignedLists = getTeamListIds(team, teamListsById)
                    .map(id => teamListsById[id])
                    .filter(Boolean);

                  return (
                    <div
                      key={team.id}
                      className={`bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex flex-col justify-between gap-3 border-t-4 transition-all hover:shadow-sm ${
                        !team.isActive ? 'opacity-70 bg-slate-50/70' : ''
                      }`}
                      style={{ borderTopColor: team.color }}
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h4 className="text-sm font-black text-slate-900 truncate">{team.name}</h4>
                              {!team.isActive && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-200 text-slate-600">
                                  已停用
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 flex-wrap mt-1">
                              <span
                                className="inline-block text-[11px] font-bold px-2 py-0.5 rounded-md text-white"
                                style={{ backgroundColor: team.color }}
                              >
                                {team.trade}
                              </span>
                              {assignedLists.map(assignedList => (
                                <span
                                  key={assignedList.id}
                                  className="inline-flex items-center gap-1 text-[10.5px] font-bold px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200"
                                >
                                  <span
                                    className="w-1.5 h-1.5 rounded-full"
                                    style={{ backgroundColor: assignedList.color || '#d97706' }}
                                  />
                                  {assignedList.name}
                                </span>
                              ))}
                            </div>
                          </div>

                          {canManageTeams && (
                            <button
                              type="button"
                              onClick={() => openEditTeamModal(team)}
                              className="px-2.5 py-1.5 bg-slate-100 hover:bg-amber-50 text-slate-700 hover:text-amber-800 border border-slate-200 hover:border-amber-300 rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer transition-colors shrink-0"
                            >
                              <Edit className="w-3.5 h-3.5" />
                              <span>編輯</span>
                            </button>
                          )}
                        </div>

                        <div className="space-y-1 text-xs text-slate-600">
                          {(team.leaderName || team.phone) && (
                            <div className="flex items-center gap-3 flex-wrap">
                              {team.leaderName && (
                                <span className="inline-flex items-center gap-1 font-semibold text-slate-800">
                                  <User className="w-3.5 h-3.5 text-slate-400" />
                                  {team.leaderName}
                                </span>
                              )}
                              {team.phone && (
                                <span className="inline-flex items-center gap-1 font-mono tabular-nums text-slate-700">
                                  <Phone className="w-3.5 h-3.5 text-slate-400" />
                                  {team.phone}
                                </span>
                              )}
                            </div>
                          )}
                          {team.members && (
                            <p className="text-[11px] text-slate-500 line-clamp-2">
                              班底成員：{team.members}
                            </p>
                          )}
                          {team.remarks && (
                            <p className="text-[11px] text-slate-400 line-clamp-2">
                              備註：{team.remarks}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="border-t border-slate-100 pt-3 flex items-center justify-between gap-2">
                        <div className="text-[11px] text-slate-600 font-medium tabular-nums">
                          <span>{targetMonth}月派工：</span>
                          <strong className="text-slate-900">{unitsCount}</strong> 單位 ·{' '}
                          <strong className="text-amber-700">{workDays}</strong> 工作天
                          {overlaps > 0 && (
                            <span className="ml-1.5 text-rose-600 font-bold">
                              (撞期 {overlaps}天)
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedTeamId(team.id);
                            setSubView('calendar');
                          }}
                          className="px-2.5 py-1 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors shrink-0"
                        >
                          <CalendarIcon className="w-3 h-3" />
                          <span>查看月曆</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* --- VIEW 3: UNASSIGNED STEPS CATEGORIZED & BATCH DISPATCH --- */}
          {subView === 'unassigned' && (
            <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-xs space-y-4">
              {/* Top Header + Controls */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm sm:text-base font-black text-slate-900">
                      {targetYear}年{targetMonth}月 尚未指派工程團隊之工序 ({unassignedMonthSteps.length})
                    </h3>
                    {unassignedStepGroups.length > 0 && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                        <Layers className="w-3 h-3" />
                        共 {unassignedStepGroups.length} 個工序分類
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500">
                    已按相同工序自動分類，可於各分類頂部直接選擇團隊「一次過指派」整組或已勾選單位，完成後自動同步至工程日曆及團隊月曆
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {!canManageTeams && (
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-rose-600 bg-rose-50 px-2.5 py-1 rounded-lg border border-rose-200">
                      <ShieldAlert className="w-3.5 h-3.5" />
                      僅限檢視（無指派團隊權限）
                    </span>
                  )}

                  {unassignedMonthSteps.length > 0 && (
                    <>
                      {/* Search input */}
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={unassignedSearchQuery}
                          onChange={(e) => setUnassignedSearchQuery(e.target.value)}
                          placeholder="搜尋單號、地址、工序..."
                          className="pl-8 pr-7 py-1.5 text-xs font-medium border border-slate-200 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:border-amber-500 w-44 sm:w-52"
                        />
                        {unassignedSearchQuery && (
                          <button
                            type="button"
                            onClick={() => setUnassignedSearchQuery('')}
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                            aria-label="清除搜尋"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      {/* Group mode switcher */}
                      <div className="inline-flex bg-slate-100 p-0.5 rounded-lg border border-slate-200">
                        <button
                          type="button"
                          onClick={() => {
                            setUnassignedGroupMode('category');
                            setUnassignedCategoryFilter('all');
                          }}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-all cursor-pointer ${
                            unassignedGroupMode === 'category'
                              ? 'bg-white text-slate-900 shadow-2xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          按工種分類
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setUnassignedGroupMode('exact');
                            setUnassignedCategoryFilter('all');
                          }}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-all cursor-pointer ${
                            unassignedGroupMode === 'exact'
                              ? 'bg-white text-slate-900 shadow-2xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          按工序名稱
                        </button>
                      </div>

                      {/* Expand / Collapse all */}
                      {unassignedStepGroups.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            const allCollapsed = visibleUnassignedGroups.every(
                              g => Boolean(collapsedUnassignedGroups[g.key])
                            );
                            if (allCollapsed) {
                              setCollapsedUnassignedGroups({});
                            } else {
                              const next: Record<string, boolean> = {};
                              visibleUnassignedGroups.forEach(g => {
                                next[g.key] = true;
                              });
                              setCollapsedUnassignedGroups(next);
                            }
                          }}
                          className="px-2.5 py-1.5 text-[11px] font-bold text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200/80 border border-slate-200 rounded-lg transition-colors cursor-pointer"
                        >
                          {visibleUnassignedGroups.every(g => Boolean(collapsedUnassignedGroups[g.key]))
                            ? '全部展開'
                            : '全部收合'}
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>

              {/* Batch assignment feedback banner */}
              {batchAssignNotice && (
                <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>{batchAssignNotice}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setBatchAssignNotice(null)}
                    className="p-0.5 text-emerald-600 hover:text-emerald-900 rounded cursor-pointer"
                    aria-label="關閉提示"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {unassignedMonthSteps.length === 0 ? (
                <div className="py-10 text-center space-y-2">
                  <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto" />
                  <p className="text-sm font-bold text-slate-700">
                    {targetYear}年{targetMonth}月 所有施工工序皆已指派工程團隊！
                  </p>
                </div>
              ) : unassignedStepGroups.length === 0 ? (
                <div className="py-10 text-center space-y-2">
                  <Search className="w-7 h-7 text-slate-300 mx-auto" />
                  <p className="text-sm font-bold text-slate-600">
                    找不到符合「{unassignedSearchQuery}」的未派工序
                  </p>
                  <button
                    type="button"
                    onClick={() => setUnassignedSearchQuery('')}
                    className="px-3 py-1.5 text-xs font-bold text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg cursor-pointer"
                  >
                    清除搜尋條件
                  </button>
                </div>
              ) : (
                <>
                  {/* Category Quick-Filter Tabs */}
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setUnassignedCategoryFilter('all')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 ${
                        effectiveUnassignedFilter === 'all'
                          ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <span>全部工序</span>
                      <span
                        className={`px-1.5 py-0.2 rounded text-[10px] font-mono font-extrabold ${
                          effectiveUnassignedFilter === 'all'
                            ? 'bg-white/20 text-white'
                            : 'bg-slate-200/80 text-slate-700'
                        }`}
                      >
                        {unassignedStepGroups.reduce((sum, g) => sum + g.items.length, 0)}
                      </span>
                    </button>

                    {unassignedStepGroups.map(group => {
                      const isActive = effectiveUnassignedFilter === group.key;
                      return (
                        <button
                          key={group.key}
                          type="button"
                          onClick={() =>
                            setUnassignedCategoryFilter(isActive ? 'all' : group.key)
                          }
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 ${
                            isActive
                              ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: group.color }}
                          />
                          <span>{group.label}</span>
                          <span
                            className={`px-1.5 py-0.2 rounded text-[10px] font-mono font-extrabold ${
                              isActive
                                ? 'bg-white/20 text-white'
                                : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {group.items.length}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Categorized Unassigned Groups */}
                  <div className="space-y-3.5">
                    {visibleUnassignedGroups.map(group => {
                      const isCollapsed = Boolean(collapsedUnassignedGroups[group.key]);
                      const groupSelectedMap = selectedUnassignedByGroup[group.key] || {};
                      const checkedItems = group.items.filter(i => Boolean(groupSelectedMap[i.itemKey]));
                      const checkedCount = checkedItems.length;
                      const allChecked = checkedCount === group.items.length && group.items.length > 0;
                      const targetBatchItems = checkedCount > 0 ? checkedItems : group.items;
                      const selectedBatchTeamId = groupBatchTeamSelection[group.key] || '';
                      const isGroupBatchSaving = batchAssigningGroupKey === group.key;

                      return (
                        <div
                          key={group.key}
                          className="border border-slate-200 rounded-xl overflow-hidden bg-white shadow-2xs"
                        >
                          {/* Category Group Header & Batch Dispatch Bar */}
                          <div
                            className="px-3.5 py-3 bg-slate-50/90 border-b border-slate-200 flex flex-col xl:flex-row xl:items-center justify-between gap-3"
                            style={{ borderLeft: `4px solid ${group.color}` }}
                          >
                            <div className="flex items-center gap-2.5 flex-wrap min-w-0">
                              <button
                                type="button"
                                onClick={() =>
                                  setCollapsedUnassignedGroups(prev => ({
                                    ...prev,
                                    [group.key]: !prev[group.key]
                                  }))
                                }
                                className="p-1 rounded-lg hover:bg-slate-200/70 text-slate-600 transition-colors cursor-pointer shrink-0"
                                title={isCollapsed ? '展開分類' : '收合分類'}
                              >
                                {isCollapsed ? (
                                  <ChevronDown className="w-4 h-4" />
                                ) : (
                                  <ChevronUp className="w-4 h-4" />
                                )}
                              </button>

                              <span
                                className="px-2.5 py-1 rounded-lg text-xs font-black text-white shadow-2xs shrink-0"
                                style={{ backgroundColor: group.color }}
                              >
                                {group.label}
                              </span>

                              <span className="text-xs font-extrabold text-slate-800">
                                {group.items.length} 項工序
                              </span>

                              <span className="text-[11px] font-medium text-slate-500">
                                · 涉及 {group.distinctUnitsCount} 個單位 · 本月共 {group.totalMonthDays} 個工作天
                              </span>

                              {canManageTeams && onUpdateQuotationSteps && group.items.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedUnassignedByGroup(prev => {
                                      if (allChecked) {
                                        const next = { ...prev };
                                        delete next[group.key];
                                        return next;
                                      }
                                      const map: Record<string, boolean> = {};
                                      group.items.forEach(i => {
                                        map[i.itemKey] = true;
                                      });
                                      return { ...prev, [group.key]: map };
                                    });
                                  }}
                                  className="ml-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold text-slate-600 hover:text-slate-900 bg-white border border-slate-200 hover:border-slate-300 transition-colors cursor-pointer"
                                >
                                  {allChecked ? (
                                    <CheckSquare className="w-3.5 h-3.5 text-amber-600" />
                                  ) : (
                                    <Square className="w-3.5 h-3.5 text-slate-400" />
                                  )}
                                  <span>
                                    {allChecked
                                      ? '取消全選'
                                      : checkedCount > 0
                                      ? `已選 ${checkedCount}/${group.items.length}`
                                      : '全選勾選'}
                                  </span>
                                </button>
                              )}
                            </div>

                            {/* One-click / Batch Dispatch Controls for this Category */}
                            {canManageTeams && onUpdateQuotationSteps && (
                              <div className="flex flex-wrap items-center gap-2 shrink-0">
                                <select
                                  disabled={isGroupBatchSaving || activeTeams.length === 0}
                                  value={selectedBatchTeamId}
                                  onChange={(e) =>
                                    setGroupBatchTeamSelection(prev => ({
                                      ...prev,
                                      [group.key]: e.target.value
                                    }))
                                  }
                                  className="px-2.5 py-1.5 text-xs font-bold border border-slate-300 rounded-lg bg-white text-slate-800 focus:outline-none focus:border-amber-500 disabled:bg-slate-100 disabled:text-slate-400 min-w-[200px]"
                                >
                                  <option value="">
                                    {activeTeams.length === 0
                                      ? '尚未建立啟用中團隊'
                                      : `-- 選擇團隊批次指派「${group.label}」 --`}
                                  </option>
                                  {renderGroupedTeamOptions(group.tradeKeywords)}
                                </select>

                                <button
                                  type="button"
                                  disabled={!selectedBatchTeamId || isGroupBatchSaving}
                                  onClick={() =>
                                    handleBatchAssignGroupSteps(
                                      group.key,
                                      group.label,
                                      targetBatchItems,
                                      selectedBatchTeamId
                                    )
                                  }
                                  className="px-3 py-1.5 rounded-lg text-xs font-extrabold text-white bg-amber-600 hover:bg-amber-700 disabled:bg-slate-300 disabled:cursor-not-allowed transition-all cursor-pointer inline-flex items-center gap-1.5 shadow-2xs active:scale-95"
                                >
                                  {isGroupBatchSaving ? (
                                    <>
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                      <span>批次派工中...</span>
                                    </>
                                  ) : (
                                    <>
                                      <Users className="w-3.5 h-3.5" />
                                      <span>
                                        {checkedCount > 0
                                          ? `指派已勾選 (${checkedCount}項)`
                                          : `一次過指派整組 (${group.items.length}項)`}
                                      </span>
                                    </>
                                  )}
                                </button>
                              </div>
                            )}
                          </div>

                          {/* Group Items List */}
                          {!isCollapsed && (
                            <div className="divide-y divide-slate-100">
                              {group.items.map(({ quote, step, monthDates, itemKey }) => {
                                const isSaving = assigningKey === itemKey || isGroupBatchSaving;
                                const isChecked = Boolean(groupSelectedMap[itemKey]);

                                return (
                                  <div
                                    key={itemKey}
                                    className={`px-3.5 py-2.5 flex flex-col md:flex-row md:items-center justify-between gap-2.5 transition-colors ${
                                      isChecked ? 'bg-amber-50/50' : 'hover:bg-slate-50/70'
                                    }`}
                                  >
                                    <div className="flex items-start gap-2.5 min-w-0">
                                      {canManageTeams && onUpdateQuotationSteps && (
                                        <button
                                          type="button"
                                          disabled={isGroupBatchSaving}
                                          onClick={() => {
                                            setSelectedUnassignedByGroup(prev => {
                                              const curr = { ...(prev[group.key] || {}) };
                                              if (curr[itemKey]) {
                                                delete curr[itemKey];
                                              } else {
                                                curr[itemKey] = true;
                                              }
                                              return { ...prev, [group.key]: curr };
                                            });
                                          }}
                                          className="mt-0.5 text-slate-400 hover:text-amber-600 transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                                          title={isChecked ? '取消勾選' : '勾選以批次指派'}
                                        >
                                          {isChecked ? (
                                            <CheckSquare className="w-4 h-4 text-amber-600" />
                                          ) : (
                                            <Square className="w-4 h-4" />
                                          )}
                                        </button>
                                      )}

                                      <div className="space-y-0.5 min-w-0">
                                        <div className="flex items-center gap-2 flex-wrap">
                                          <span className="font-mono text-xs font-extrabold text-slate-900">
                                            {quote.internalNumber || quote.id}
                                          </span>
                                          <span className="text-xs font-bold text-slate-800 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                                            工序 #{step.stepIndex + 1}：{step.stepName}
                                          </span>
                                          <span className="text-[11px] font-mono text-slate-500">
                                            {step.startDate} ~ {step.endDate} (本月 {monthDates.length} 天)
                                          </span>
                                        </div>
                                        <p className="text-xs text-slate-600 flex items-center gap-1">
                                          <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                          <span className="truncate">
                                            {quote.address || quote.customerName}
                                          </span>
                                        </p>
                                      </div>
                                    </div>

                                    <div className="flex items-center gap-2 shrink-0 pl-6 md:pl-0">
                                      <select
                                        disabled={!canManageTeams || !onUpdateQuotationSteps || isSaving}
                                        value=""
                                        onChange={(e) => {
                                          if (e.target.value) {
                                            handleQuickAssignStepTeam(quote, step.stepIndex, e.target.value);
                                          }
                                        }}
                                        className="px-2.5 py-1.5 text-xs font-bold border border-slate-300 rounded-lg bg-white text-slate-800 focus:outline-none focus:border-amber-500 disabled:bg-slate-100 disabled:text-slate-400"
                                      >
                                        <option value="">
                                          {isSaving ? '指派儲存中...' : '-- 單獨指派團隊 --'}
                                        </option>
                                        {renderGroupedTeamOptions(group.tradeKeywords)}
                                      </select>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          )}
        </>
      )}

      {/* --- ADD / EDIT ENGINEERING TEAM MODAL --- */}
      {isTeamModalOpen && (
        <div
          className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-3 sm:p-4 animate-fade-in"
          onClick={() => setIsTeamModalOpen(false)}
        >
          <div
            className="bg-white rounded-2xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden shadow-2xl border border-slate-200 text-left"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-amber-400" />
                <h3 className="text-sm font-black">
                  {editingTeam ? `編輯工程團隊：${editingTeam.name}` : '新增工程團隊'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsTeamModalOpen(false)}
                className="p-1 text-slate-400 hover:text-white rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitTeamForm} className="p-5 overflow-y-auto space-y-4 text-xs">
              {formError && (
                <div className="bg-rose-50 border border-rose-200 text-rose-700 px-3 py-2 rounded-xl font-bold">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2 space-y-1">
                  <label className="font-extrabold text-slate-700 block">團隊名稱 *</label>
                  <input
                    type="text"
                    required
                    placeholder="例如：陳師傅水電團隊 / A組泥水"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:outline-none focus:border-amber-500 font-bold text-slate-900"
                  />
                </div>

                <div className="sm:col-span-2 space-y-1.5">
                  <label className="font-extrabold text-slate-700 block">主要工種 / 專長 *</label>
                  <input
                    type="text"
                    placeholder="選擇下方預設或自訂工種..."
                    value={formTrade}
                    onChange={(e) => setFormTrade(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:outline-none focus:border-amber-500 font-bold text-slate-900"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {TEAM_TRADE_PRESETS.map(preset => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setFormTrade(preset)}
                        className={`px-2 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                          formTrade === preset
                            ? 'bg-amber-600 text-white border-amber-600'
                            : 'bg-slate-50 hover:bg-slate-100 text-slate-600 border-slate-200'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="sm:col-span-2 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="font-extrabold text-slate-700 block">自訂分類清單（可複選，選填）</label>
                    {canManageTeams && onUpdateSettings && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsTeamModalOpen(false);
                          openListManagerModal(formListIds[0] || undefined);
                        }}
                        className="text-[11px] font-bold text-amber-700 hover:underline cursor-pointer"
                      >
                        + 管理自訂清單
                      </button>
                    )}
                  </div>
                  {teamLists.length === 0 ? (
                    <div className="px-3 py-2 border border-dashed border-slate-200 rounded-xl text-[11px] text-slate-400">
                      尚未建立任何自訂清單（可點擊右上角「+ 管理自訂清單」建立）
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-1.5 p-2.5 border border-slate-200 rounded-xl bg-slate-50/60">
                      {teamLists.map(list => {
                        const isChecked = formListIds.includes(list.id);
                        return (
                          <button
                            key={list.id}
                            type="button"
                            onClick={() =>
                              setFormListIds(prev =>
                                prev.includes(list.id) ? prev.filter(id => id !== list.id) : [...prev, list.id]
                              )
                            }
                            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                              isChecked
                                ? 'bg-amber-600 text-white border-amber-600 shadow-2xs'
                                : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                            }`}
                          >
                            <span
                              className={`w-3.5 h-3.5 rounded flex items-center justify-center border shrink-0 ${
                                isChecked ? 'bg-white/20 border-white/60 text-white' : 'border-slate-300 bg-white'
                              }`}
                            >
                              {isChecked && <Check className="w-2.5 h-2.5" />}
                            </span>
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: isChecked ? '#ffffff' : (list.color || '#d97706') }}
                            />
                            <span>{list.name}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="space-y-1">
                  <label className="font-extrabold text-slate-700 block">領班 / 聯絡人</label>
                  <input
                    type="text"
                    placeholder="例如：陳師傅"
                    value={formLeaderName}
                    onChange={(e) => setFormLeaderName(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:outline-none focus:border-amber-500 font-medium"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-extrabold text-slate-700 block">聯絡電話 / WhatsApp</label>
                  <input
                    type="text"
                    placeholder="例如：9123 4567"
                    value={formPhone}
                    onChange={(e) => setFormPhone(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:outline-none focus:border-amber-500 font-mono"
                  />
                </div>

                <div className="sm:col-span-2 space-y-1.5">
                  <label className="font-extrabold text-slate-700 block">日曆識別顏色</label>
                  <div className="flex flex-wrap items-center gap-2">
                    {TEAM_COLOR_PRESETS.map(c => (
                      <button
                        key={c.hex}
                        type="button"
                        onClick={() => setFormColor(c.hex)}
                        title={c.name}
                        className={`w-7 h-7 rounded-full cursor-pointer transition-transform border-2 ${
                          formColor === c.hex ? 'scale-110 border-slate-900 ring-2 ring-amber-400' : 'border-white shadow-xs'
                        }`}
                        style={{ backgroundColor: c.hex }}
                      />
                    ))}
                    <input
                      type="color"
                      value={formColor}
                      onChange={(e) => setFormColor(e.target.value)}
                      className="w-8 h-7 rounded cursor-pointer border border-slate-200"
                      title="自訂顏色"
                    />
                  </div>
                </div>

                <div className="sm:col-span-2 space-y-1">
                  <label className="font-extrabold text-slate-700 block">成員 / 人手規模（選填）</label>
                  <input
                    type="text"
                    placeholder="例如：阿強、阿明、學徒1名（共3人）"
                    value={formMembers}
                    onChange={(e) => setFormMembers(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:outline-none focus:border-amber-500 font-medium"
                  />
                </div>

                <div className="sm:col-span-2 space-y-1">
                  <label className="font-extrabold text-slate-700 block">備註（選填）</label>
                  <textarea
                    rows={2}
                    placeholder="施工習慣、常用工具、注意事項等..."
                    value={formRemarks}
                    onChange={(e) => setFormRemarks(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:outline-none focus:border-amber-500 font-medium"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none font-bold text-slate-700">
                    <input
                      type="checkbox"
                      checked={formIsActive}
                      onChange={(e) => setFormIsActive(e.target.checked)}
                      className="w-4 h-4 rounded text-amber-600 accent-amber-600"
                    />
                    <span>啟用中（勾選後可於工程日曆指派派工）</span>
                  </label>
                </div>
              </div>

              <div className="border-t border-slate-100 pt-3 flex items-center justify-between gap-2">
                {editingTeam ? (
                  deleteConfirmId === editingTeam.id ? (
                    <div className="flex items-center gap-1.5">
                      <span className="text-rose-600 font-extrabold">確定刪除此團隊？</span>
                      <button
                        type="button"
                        onClick={() => handleConfirmDeleteTeam(editingTeam.id)}
                        className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded-lg font-bold cursor-pointer"
                      >
                        確定刪除
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteConfirmId(null)}
                        className="px-2 py-1 bg-slate-100 text-slate-600 rounded-lg font-bold cursor-pointer"
                      >
                        取消
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setDeleteConfirmId(editingTeam.id)}
                      className="px-3 py-2 text-rose-600 hover:bg-rose-50 rounded-xl font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>刪除團隊</span>
                    </button>
                  )
                ) : (
                  <span />
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsTeamModalOpen(false)}
                    className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold cursor-pointer"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingTeam}
                    className="px-5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl font-extrabold cursor-pointer shadow-xs disabled:opacity-60"
                  >
                    {isSavingTeam ? '儲存中...' : editingTeam ? '儲存修改' : '確認新增'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* --- CUSTOM TEAM LISTS MANAGER MODAL --- */}
      {isListModalOpen && (
        <div
          className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-3 sm:p-4 animate-fade-in"
          onClick={() => setIsListModalOpen(false)}
        >
          <div
            className="bg-white rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl border border-slate-200 text-left"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Tags className="w-4 h-4 text-amber-400" />
                <div>
                  <h3 className="text-sm font-black">管理工程團隊自訂分類清單</h3>
                  <p className="text-[11px] text-slate-300">
                    建立自訂清單並一鍵勾選歸類工程團隊，方便在月曆頁快速分組檢視
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsListModalOpen(false)}
                className="p-1 text-slate-400 hover:text-white rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5 text-xs">
              {/* Create New Custom List */}
              <form onSubmit={handleCreateCustomList} className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2.5">
                <label className="font-extrabold text-slate-800 block">新增自訂分類清單</label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    placeholder="例如：主力固定班底、外判水電組、傢俬廠組、急修後備..."
                    value={newListName}
                    onChange={(e) => setNewListName(e.target.value)}
                    className="flex-1 px-3 py-2 border border-slate-300 rounded-xl bg-white focus:outline-none focus:border-amber-500 font-bold text-slate-900"
                  />
                  <button
                    type="submit"
                    disabled={!newListName.trim()}
                    className="px-4 py-2 bg-amber-600 hover:bg-amber-700 disabled:bg-slate-300 text-white rounded-xl font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors shrink-0"
                  >
                    <Plus className="w-4 h-4" />
                    <span>建立清單</span>
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <span className="text-[11px] font-bold text-slate-500 mr-1">標籤色：</span>
                  {TEAM_COLOR_PRESETS.map(c => (
                    <button
                      key={c.hex}
                      type="button"
                      onClick={() => setNewListColor(c.hex)}
                      title={c.name}
                      className={`w-5 h-5 rounded-full cursor-pointer border-2 transition-transform ${
                        newListColor === c.hex ? 'scale-115 border-slate-900 ring-2 ring-amber-300' : 'border-white shadow-xs'
                      }`}
                      style={{ backgroundColor: c.hex }}
                    />
                  ))}
                </div>
              </form>

              {/* Existing Lists & Quick Team Assignment */}
              {teamLists.length === 0 ? (
                <div className="py-8 border border-dashed border-slate-200 rounded-xl text-center text-slate-400 space-y-1">
                  <FolderOpen className="w-7 h-7 mx-auto text-slate-300" />
                  <p className="font-bold text-slate-600">尚未建立任何自訂清單</p>
                  <p className="text-[11px]">於上方輸入名稱建立清單後，即可勾選歸類所有工程團隊。</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Left: Custom Lists List */}
                  <div className="space-y-2">
                    <div className="font-extrabold text-slate-700 flex items-center justify-between">
                      <span>現有清單 ({teamLists.length})</span>
                      <span className="text-[10.5px] font-medium text-slate-400">點選清單於右側分配團隊</span>
                    </div>
                    <div className="space-y-2">
                      {teamLists.map((list, idx) => {
                        const isFocused = activeManageListId === list.id;
                        const count = listCounts[list.id] || 0;
                        const isEditing = editingListId === list.id;

                        return (
                          <div
                            key={list.id}
                            className={`rounded-xl border p-2.5 transition-all ${
                              isFocused
                                ? 'border-amber-400 bg-amber-50/50 shadow-2xs'
                                : 'border-slate-200 bg-white hover:border-slate-300'
                            }`}
                          >
                            {isEditing ? (
                              <div className="space-y-2">
                                <input
                                  type="text"
                                  value={editingListName}
                                  onChange={(e) => setEditingListName(e.target.value)}
                                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-bold text-slate-900 focus:outline-none focus:border-amber-500"
                                  autoFocus
                                />
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-1">
                                    {TEAM_COLOR_PRESETS.slice(0, 7).map(c => (
                                      <button
                                        key={c.hex}
                                        type="button"
                                        onClick={() => setEditingListColor(c.hex)}
                                        className={`w-4 h-4 rounded-full cursor-pointer border ${
                                          editingListColor === c.hex ? 'border-slate-900 scale-115' : 'border-white'
                                        }`}
                                        style={{ backgroundColor: c.hex }}
                                      />
                                    ))}
                                  </div>
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => setEditingListId(null)}
                                      className="px-2 py-1 bg-slate-100 text-slate-600 rounded-lg font-bold cursor-pointer"
                                    >
                                      取消
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleSaveRenameList(list.id)}
                                      className="px-2.5 py-1 bg-amber-600 text-white rounded-lg font-bold cursor-pointer"
                                    >
                                      儲存
                                    </button>
                                  </div>
                                </div>
                              </div>
                            ) : (
                              <div className="flex items-center justify-between gap-2">
                                <button
                                  type="button"
                                  onClick={() => setActiveManageListId(list.id)}
                                  className="flex-1 min-w-0 text-left flex items-center gap-2 cursor-pointer"
                                >
                                  <span
                                    className="w-3 h-3 rounded-full shrink-0"
                                    style={{ backgroundColor: list.color || '#d97706' }}
                                  />
                                  <span className="font-extrabold text-slate-900 truncate">{list.name}</span>
                                  <span className="text-[10.5px] font-mono text-slate-500 shrink-0">({count})</span>
                                </button>

                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    disabled={idx === 0}
                                    onClick={() => handleMoveCustomList(list.id, -1)}
                                    className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30 cursor-pointer"
                                    title="上移"
                                  >
                                    <ArrowUp className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={idx === teamLists.length - 1}
                                    onClick={() => handleMoveCustomList(list.id, 1)}
                                    className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30 cursor-pointer"
                                    title="下移"
                                  >
                                    <ArrowDown className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingListId(list.id);
                                      setEditingListName(list.name);
                                      setEditingListColor(list.color || TEAM_COLOR_PRESETS[0].hex);
                                    }}
                                    className="p-1 text-slate-400 hover:text-amber-700 cursor-pointer"
                                    title="重新命名 / 改色"
                                  >
                                    <Edit className="w-3.5 h-3.5" />
                                  </button>
                                  {listDeleteConfirmId === list.id ? (
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteCustomList(list.id)}
                                      className="px-2 py-0.5 bg-rose-600 text-white rounded text-[10.5px] font-bold cursor-pointer"
                                    >
                                      確認刪
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setListDeleteConfirmId(list.id)}
                                      className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                                      title="刪除清單（團隊將變為未分類）"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Right: Quick Checkbox Assignment of Teams to Selected List */}
                  <div className="space-y-2">
                    {(() => {
                      const targetList = teamListsById[activeManageListId] || teamLists[0];
                      if (!targetList) return null;
                      return (
                        <>
                          <div className="font-extrabold text-slate-700 flex items-center justify-between gap-2">
                            <span className="flex items-center gap-1.5">
                              <span
                                className="w-2.5 h-2.5 rounded-full"
                                style={{ backgroundColor: targetList.color || '#d97706' }}
                              />
                              <span>勾選歸類至「{targetList.name}」：</span>
                            </span>
                            <span className="text-[10.5px] font-semibold text-amber-700">支援同團隊加入複數清單</span>
                          </div>
                          <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-[300px] overflow-y-auto">
                            {teams.map(team => {
                              const memberListIds = getTeamListIds(team, teamListsById);
                              const isChecked = memberListIds.includes(targetList.id);
                              const otherLists = memberListIds
                                .filter(id => id !== targetList.id)
                                .map(id => teamListsById[id])
                                .filter(Boolean);
                              const isBusy = savingListToggleTeamId === team.id;

                              return (
                                <button
                                  key={team.id}
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleToggleTeamInList(team, targetList.id)}
                                  className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                                    isChecked ? 'bg-amber-50/70' : 'bg-white hover:bg-slate-50'
                                  } disabled:opacity-60`}
                                >
                                  <div className="flex items-center gap-2 min-w-0">
                                    <span
                                      className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 ${
                                        isChecked
                                          ? 'bg-amber-600 border-amber-600 text-white'
                                          : 'border-slate-300 bg-white'
                                      }`}
                                    >
                                      {isChecked && <Check className="w-3 h-3" />}
                                    </span>
                                    <span
                                      className="w-2.5 h-2.5 rounded-full shrink-0"
                                      style={{ backgroundColor: team.color }}
                                    />
                                    <div className="min-w-0">
                                      <div className="font-bold text-slate-900 truncate">{team.name}</div>
                                      <div className="text-[10px] text-slate-500 truncate">{team.trade}</div>
                                    </div>
                                  </div>
                                  {otherLists.length > 0 && (
                                    <div className="flex flex-wrap items-center justify-end gap-1 shrink-0 max-w-[45%]">
                                      {otherLists.map(ol => (
                                        <span
                                          key={ol.id}
                                          className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-semibold border border-slate-200/80"
                                        >
                                          +{ol.name}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </>
                      );
                    })()}
                  </div>
                </div>
              )}
            </div>

            <div className="border-t border-slate-100 px-5 py-3 flex justify-end bg-slate-50/50">
              <button
                type="button"
                onClick={() => setIsListModalOpen(false)}
                className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-extrabold text-xs cursor-pointer"
              >
                完成
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
