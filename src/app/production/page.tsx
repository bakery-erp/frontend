"use client";
import { useEffect, useState, useCallback, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/axios";
import { toast } from "sonner";
import DashboardLayout from "@/components/DashboardLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useAuth } from "@/context/AuthContext";
import { useBranch } from "@/context/BranchContext";
import { useLanguage } from "@/context/LanguageContext";
import { format } from "date-fns";
import { formatEthDate } from "@/lib/ethiopianDate";
import { Plus, Trash2, CheckCircle2, XCircle, Clock, AlertTriangle, History, Eye, Package, Wheat, Search, ChevronRight, ChevronDown, ChevronUp, X, Edit, MoreVertical, Flag, Check, Loader2 } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Skeleton } from "@/components/ui/skeleton";
import { isProductAllowedForRole, getStationMeta } from "@/lib/roleProductMapping";
import { ConfirmModal } from "@/components/ConfirmModal";

interface Branch { id: string; name: string; }
interface Product {
  id: string;
  name: string;
  unitType: string;
  category?: {
    name?: string;
    type: string;
    productionRole?: string | null;
    parent?: { id?: string; name?: string; type?: string; productionRole?: string | null } | null;
  };
}
interface StockItem { id: string; name: string; unitType: string; currentQuantity: number; }
interface ActiveSession { id: string; status: "OPEN" | "PAUSED" | "CLOSE_PENDING" | "CLOSED" }

interface ProductionBatch {
  id: string;
  date: string;
  shift: "DAY" | "NIGHT" | null;
  status: "PENDING_APPROVAL" | "STARTED" | "COMPLETED" | "REJECTED";
  createdAt: string;
  userId?: string;
  isEdited?: boolean;
  editedAt?: string | null;
  editHistory?: any;
  adminSeenAt?: string | null;
  ownerSeenAt?: string | null;
  isFlagged?: boolean;
  flagReason?: string | null;
  flaggedBy?: string | null;
  flaggedAt?: string | null;
  user: { id: string; fullName: string };
  items: { id: string; productId?: string; quantityProduced: number; product: { id?: string; name: string; unitType: string } }[];
  materialUsages: { id: string; stockItemId?: string; quantityUsed: number; stockItem: { id?: string; name: string; nameLatin?: string | null; unitType: string } }[];
}

export default function ProductionPage() {
  const router = useRouter();
  const { user } = useAuth();
  const { selectedBranchId, branches } = useBranch();
  const { t, getItemName } = useLanguage();
  const isGlobalAdmin = user?.role === "ADMIN" || user?.role === "OWNER";
  const queryClient = useQueryClient();

  const [savedState] = useState<{
    filterTab?: "ALL" | "TODAY" | "UNSEEN" | "FLAGGED";
    workerTab?: "TODAY" | "YESTERDAY";
    shiftFilter?: "ALL" | "DAY" | "NIGHT";
    roleFilter?: "ALL" | "BAKER" | "CAKE_WORKER" | "SAMBUSA_WORKER";
    scrollY?: number;
    loadedCount?: number;
    lastBatchId?: string;
    nextBatchId?: string | null;
  } | null>(() => {
    if (typeof window === "undefined") return null;
    try {
      const raw = sessionStorage.getItem("production_list_state");
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });

  const [filterTab, setFilterTab] = useState<"ALL" | "TODAY" | "UNSEEN" | "FLAGGED">(savedState?.filterTab || "ALL");
  const [workerTab, setWorkerTab] = useState<"TODAY" | "YESTERDAY">(savedState?.workerTab || "TODAY");
  const [shiftFilter, setShiftFilter] = useState<"ALL" | "DAY" | "NIGHT">(savedState?.shiftFilter || "ALL");
  const [roleFilter, setRoleFilter] = useState<"ALL" | "BAKER" | "CAKE_WORKER" | "SAMBUSA_WORKER">(savedState?.roleFilter || "ALL");
  const pendingScrollYRef = useRef<number | null>(savedState?.scrollY ?? null);
  const restoreLimitRef = useRef<number | null>(savedState?.loadedCount ?? null);
  const pendingLastBatchIdRef = useRef<string | null>(savedState?.lastBatchId ?? null);
  const pendingNextBatchIdRef = useRef<string | null>(savedState?.nextBatchId ?? null);
  const [highlightedBatchId, setHighlightedBatchId] = useState<string | null>(null);
  const [isDateFilterOpen, setIsDateFilterOpen] = useState(false);
  const [specificDate, setSpecificDate] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [page, setPage] = useState<number>(1);
  const [accumulatedBatches, setAccumulatedBatches] = useState<ProductionBatch[]>([]);

  useEffect(() => {
    if (pendingScrollYRef.current !== null && accumulatedBatches.length > 0) {
      const y = pendingScrollYRef.current;
      pendingScrollYRef.current = null;
      restoreLimitRef.current = null;

      const lastId = pendingLastBatchIdRef.current;
      const nextId = pendingNextBatchIdRef.current;
      pendingLastBatchIdRef.current = null;
      pendingNextBatchIdRef.current = null;

      let targetId: string | null = null;
      if (lastId && accumulatedBatches.some((b) => b.id === lastId)) {
        targetId = lastId;
      } else if (nextId && accumulatedBatches.some((b) => b.id === nextId)) {
        targetId = nextId;
      }

      if (targetId) {
        setHighlightedBatchId(targetId);
      }

      try {
        sessionStorage.removeItem("production_list_state");
      } catch {
        // ignore
      }

      setTimeout(() => {
        if (targetId) {
          const els = document.querySelectorAll(`[data-batch-id="${targetId}"]`);
          for (const el of Array.from(els)) {
            if (el instanceof HTMLElement && el.offsetParent !== null) {
              el.scrollIntoView({ behavior: "instant" as ScrollBehavior, block: "center" });
              return;
            }
          }
        }
        window.scrollTo({ top: y, behavior: "instant" as ScrollBehavior });
      }, 150);
    }
  }, [accumulatedBatches]);

  const ethNow = useMemo(() => new Date(Date.now() + 3 * 3600 * 1000), []);
  const todayYmd = useMemo(() => ethNow.toISOString().slice(0, 10), [ethNow]);
  const yesterdayYmd = useMemo(() => {
    return new Date(ethNow.getTime() - 24 * 3600 * 1000).toISOString().slice(0, 10);
  }, [ethNow]);

  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [expandedBatches, setExpandedBatches] = useState<Record<string, boolean>>({});
  const [expandedMaterialsBatches, setExpandedMaterialsBatches] = useState<Record<string, boolean>>({});
  const [expandedFlagNotes, setExpandedFlagNotes] = useState<Record<string, boolean>>({});
  const [navigatingBatchId, setNavigatingBatchId] = useState<string | null>(null);
  const [isNavigatingNew, setIsNavigatingNew] = useState(false);

  const navigateToBatch = (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (navigatingBatchId) return;
    try {
      const idx = accumulatedBatches.findIndex((b) => b.id === id);
      const nextBatchId = idx >= 0 && idx + 1 < accumulatedBatches.length ? accumulatedBatches[idx + 1].id : null;
      sessionStorage.setItem(
        "production_list_state",
        JSON.stringify({
          filterTab,
          workerTab,
          shiftFilter,
          roleFilter,
          scrollY: window.scrollY,
          loadedCount: accumulatedBatches.length,
          lastBatchId: id,
          nextBatchId,
        })
      );
    } catch {
      // ignore storage errors
    }
    setNavigatingBatchId(id);
    router.push(`/production/${id}`);
  };

  const navigateToNew = () => {
    if (isNavigatingNew) return;
    setIsNavigatingNew(true);
    router.push('/production/new');
  };

  const toggleExpandFlagNote = (batchId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setExpandedFlagNotes((prev) => ({ ...prev, [batchId]: !prev[batchId] }));
  };

  const toggleExpandBatch = (batchId: string) => {
    setExpandedBatches((prev) => ({ ...prev, [batchId]: !prev[batchId] }));
  };

  const toggleExpandMaterials = (batchId: string) => {
    setExpandedMaterialsBatches((prev) => ({ ...prev, [batchId]: !prev[batchId] }));
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      const btn = tabRefs.current[filterTab];
      if (btn) {
        btn.scrollIntoView({
          behavior: 'smooth',
          inline: 'center',
          block: 'nearest',
        });
      }
    }, 60);
    return () => clearTimeout(timer);
  }, [filterTab]);

  // Delete Batch State
  const [deletingBatchId, setDeletingBatchId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const formatUsageQty = (qty: number | string) => {
    const n = Number(qty);
    if (isNaN(n)) return "0";
    return n % 1 === 0 ? n.toString() : parseFloat(n.toFixed(2)).toString();
  };

  const handleDeleteBatch = async () => {
    if (!deletingBatchId) return;
    setIsDeleting(true);
    try {
      await api.delete(`/production-batches/${deletingBatchId}`);
      toast.success(t('production.batchDeletedSuccess') || "Production batch deleted successfully");
      setDeletingBatchId(null);
      queryClient.invalidateQueries({ queryKey: ["production-page-batches"] });
      queryClient.invalidateQueries({ queryKey: ["production-admin-counts"] });
      queryClient.invalidateQueries({ queryKey: ["production-worker-counts"] });
    } catch (err: any) {
      toast.error(err.response?.data?.error || t("production.toastBatchDeleteFailed") || "Failed to delete production batch");
    } finally {
      setIsDeleting(false);
    }
  };

  // Query Params for Backend Pagination
  const queryParams = useMemo(() => {
    const params = new URLSearchParams();
    if (selectedBranchId) params.append("branchId", selectedBranchId);
    params.append("page", String(page));
    const fetchLimit = page === 1 && restoreLimitRef.current && restoreLimitRef.current > 10 ? restoreLimitRef.current : 10;
    params.append("limit", String(fetchLimit));

    if (isGlobalAdmin) {
      if (filterTab === "TODAY") params.append("date", todayYmd);
      else if (user?.role === "OWNER" && filterTab === "UNSEEN") params.append("seen", "UNSEEN");
      else if (user?.role === "OWNER" && filterTab === "FLAGGED") params.append("seen", "FLAGGED");
      if (shiftFilter !== "ALL") params.append("shift", shiftFilter);
      if (specificDate) params.append("date", specificDate);
      if (fromDate) params.append("from", fromDate);
      if (toDate) params.append("to", toDate);
      if (roleFilter !== "ALL") params.append("role", roleFilter);
    } else {
      params.append("date", workerTab === "TODAY" ? todayYmd : yesterdayYmd);
    }
    return params.toString();
  }, [selectedBranchId, page, isGlobalAdmin, user?.role, filterTab, shiftFilter, roleFilter, workerTab, todayYmd, yesterdayYmd]);

  // 1. Primary backend-paginated query
  const { data: pageData, isLoading, isFetching } = useQuery({
    queryKey: [
      "production-page-batches",
      selectedBranchId,
      isGlobalAdmin ? filterTab : workerTab,
      isGlobalAdmin ? shiftFilter : null,
      isGlobalAdmin ? roleFilter : null,
      page,
    ],
    refetchOnMount: "always",
    staleTime: 0,
    placeholderData: (previousData) => previousData,
    queryFn: async () => {
      const sessionParams = selectedBranchId ? { params: { branchId: selectedBranchId } } : {};
      const [resBatches, resSess] = await Promise.all([
        api.get(`/production-batches?${queryParams}`),
        api.get('/daily-sessions/active', sessionParams).catch(() => ({ data: null })),
      ]);

      const resData = resBatches.data;
      const batchesList = Array.isArray(resData) ? resData : (resData?.batches || []);
      const totalCount = resData?.total ?? batchesList.length;
      const hasMoreBatches = resData?.hasMore ?? false;

      return {
        batches: batchesList as ProductionBatch[],
        total: totalCount as number,
        hasMore: hasMoreBatches as boolean,
        activeSession: (resSess.data || null) as ActiveSession | null,
      };
    },
  });

  // Reset accumulated batches and page when switching tabs, branches, shift, or role filters
  const prevFilterRef = useRef<string>("");
  const currentFilterKey = `${selectedBranchId}-${isGlobalAdmin ? filterTab : workerTab}-${isGlobalAdmin ? shiftFilter : ""}-${isGlobalAdmin ? roleFilter : ""}`;
  useEffect(() => {
    if (prevFilterRef.current && prevFilterRef.current !== currentFilterKey) {
      setPage(1);
      setAccumulatedBatches([]);
    }
    prevFilterRef.current = currentFilterKey;
  }, [currentFilterKey]);

  // Track initial loading (show full page skeletons if fetching and 0 batches are currently loaded)
  const isInitialLoading = (isLoading || isFetching) && accumulatedBatches.length === 0;

  // Accumulate pages when user clicks "Show More"
  useEffect(() => {
    if (!pageData?.batches) return;
    if (page === 1) {
      setAccumulatedBatches(pageData.batches);
    } else {
      setAccumulatedBatches((prev) => {
        const existingIds = new Set(prev.map((b) => b.id));
        const newOnes = pageData.batches.filter((b) => !existingIds.has(b.id));
        return [...prev, ...newOnes];
      });
    }
  }, [pageData?.batches, page]);

  // Worker tab counts for Today & Yesterday
  const { data: workerCounts } = useQuery({
    queryKey: ["production-worker-counts", selectedBranchId, user?.id],
    enabled: !isGlobalAdmin,
    refetchOnMount: "always",
    queryFn: async () => {
      const branchParam = selectedBranchId ? `&branchId=${selectedBranchId}` : "";
      const [resToday, resYesterday] = await Promise.all([
        api.get(`/production-batches?date=${todayYmd}&limit=1${branchParam}`),
        api.get(`/production-batches?date=${yesterdayYmd}&limit=1${branchParam}`),
      ]);
      const todayTotal = resToday.data?.total ?? (Array.isArray(resToday.data) ? resToday.data.length : 0);
      const yesterdayTotal = resYesterday.data?.total ?? (Array.isArray(resYesterday.data) ? resYesterday.data.length : 0);
      return { today: todayTotal, yesterday: yesterdayTotal };
    },
  });

  // Admin/Owner tab counts
  const { data: adminCounts } = useQuery({
    queryKey: ["production-admin-counts", selectedBranchId, user?.role],
    enabled: isGlobalAdmin,
    refetchOnMount: "always",
    queryFn: async () => {
      const branchParam = selectedBranchId ? `&branchId=${selectedBranchId}` : "";
      if (user?.role === "OWNER") {
        const [resAll, resToday, resUnseen, resFlagged] = await Promise.all([
          api.get(`/production-batches?limit=1${branchParam}`),
          api.get(`/production-batches?date=${todayYmd}&limit=1${branchParam}`),
          api.get(`/production-batches?seen=UNSEEN&limit=1${branchParam}`),
          api.get(`/production-batches?seen=FLAGGED&limit=1${branchParam}`),
        ]);
        return {
          all: resAll.data?.total ?? 0,
          today: resToday.data?.total ?? 0,
          unseen: resUnseen.data?.total ?? 0,
          flagged: resFlagged.data?.total ?? 0,
        };
      } else {
        const [resAll, resToday] = await Promise.all([
          api.get(`/production-batches?limit=1${branchParam}`),
          api.get(`/production-batches?date=${todayYmd}&limit=1${branchParam}`),
        ]);
        return {
          all: resAll.data?.total ?? 0,
          today: resToday.data?.total ?? 0,
          unseen: 0,
          flagged: 0,
        };
      }
    },
  });

  const batches = accumulatedBatches;

  // Seen & Flag States & Actions
  const [flaggingBatch, setFlaggingBatch] = useState<ProductionBatch | null>(null);
  const [flagReasonInput, setFlagReasonInput] = useState("");
  const [isFlagSubmitting, setIsFlagSubmitting] = useState(false);
  const [markingSeenId, setMarkingSeenId] = useState<string | null>(null);

  const isBatchSeenByMe = useCallback((b: ProductionBatch) => {
    if (user?.role === "OWNER") {
      if (!b.ownerSeenAt) return false;
      if (b.editedAt && new Date(b.editedAt).getTime() > new Date(b.ownerSeenAt).getTime()) {
        return false;
      }
      return true;
    }
    return true;
  }, [user?.role]);

  const handleMarkSeen = async (batchId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setMarkingSeenId(batchId);
    try {
      await api.post(`/production-batches/${batchId}/seen`);
      toast.success(t('production.markedAsSeenSuccess') || "Marked as seen successfully");
      queryClient.invalidateQueries({ queryKey: ["production-page-batches"] });
    } catch (err: any) {
      toast.error(err.response?.data?.error || t('production.toastFailedToMarkSeen') || "Failed to mark as seen");
    } finally {
      setMarkingSeenId(null);
    }
  };

  const handleToggleFlag = async (batch: ProductionBatch, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (batch.isFlagged) {
      try {
        await api.post(`/production-batches/${batch.id}/flag`, { isFlagged: false });
        toast.success(t('production.flagClearedSuccess') || "Flag resolved successfully");
        queryClient.invalidateQueries({ queryKey: ["production-page-batches"] });
      } catch (err: any) {
        toast.error(err.response?.data?.error || t('production.toastFailedToResolveFlag') || "Failed to resolve flag");
      }
    } else {
      setFlaggingBatch(batch);
      setFlagReasonInput("");
    }
  };

  const handleConfirmFlag = async () => {
    if (!flaggingBatch) return;
    setIsFlagSubmitting(true);
    try {
      await api.post(`/production-batches/${flaggingBatch.id}/flag`, {
        isFlagged: true,
        reason: flagReasonInput.trim() || undefined,
      });
      toast.success(t('production.flagAppliedSuccess') || "Batch flagged with question sign");
      setFlaggingBatch(null);
      setFlagReasonInput("");
      queryClient.invalidateQueries({ queryKey: ["production-page-batches"] });
    } catch (err: any) {
      toast.error(err.response?.data?.error || t('production.toastFailedToFlagBatch') || "Failed to flag batch");
    } finally {
      setIsFlagSubmitting(false);
    }
  };


  const todayCount = isGlobalAdmin ? (adminCounts?.today ?? 0) : (workerCounts?.today ?? 0);
  const unseenCount = adminCounts?.unseen ?? 0;
  const flaggedCount = adminCounts?.flagged ?? 0;
  const allCount = adminCounts?.all ?? 0;

  const filteredBatches = accumulatedBatches;



  return (
    <DashboardLayout>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 mb-4 xs:mb-6">
        <div>
          <h1 className="text-xl xs:text-2xl font-extrabold text-[#2C1B10] tracking-tight">{t('production.title')}</h1>
        </div>
        <div className="flex items-center gap-2 xs:gap-3 w-full sm:w-auto min-w-0">
          {isGlobalAdmin && (
            <Button
              onClick={() => router.push('/production/history')}
              variant="outline"
              size="lg"
              className="flex-1 sm:flex-initial min-w-0 px-2.5 xs:px-4"
            >
              <History className="w-4 h-4 text-[#E87A18] shrink-0" />
              <span className="truncate">{t('production.dailyHistoryBtn') || "Daily History"}</span>
            </Button>
          )}
          <Button
            onClick={navigateToNew}
            disabled={isInitialLoading || isNavigatingNew}
            loading={isNavigatingNew}
            size="lg"
            className="flex-1 sm:flex-initial min-w-0 px-2.5 xs:px-4"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span className="truncate">{t('production.newBatch') || "Record New Batch"}</span>
          </Button>
        </div>
      </div>

      {/* Worker Tabs (Strictly Today & Yesterday for Non-Admins) */}
      {!isGlobalAdmin && (
        <div className="flex items-center gap-2 mb-4 border-b border-[#EDE4D5] pb-3">
          <button
            type="button"
            onClick={() => {
              if (workerTab !== "TODAY") {
                setWorkerTab("TODAY");
                setPage(1);
              }
            }}
            className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold transition-all flex items-center gap-1.5 cursor-pointer ${
              workerTab === "TODAY"
                ? "bg-emerald-700 text-white shadow-xs"
                : "text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200"
            }`}
          >
            <span>📅 {t("common.today") || "Today"}</span>
            <span
              className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
                workerTab === "TODAY" ? "bg-white text-emerald-800" : "bg-emerald-600 text-white"
              }`}
            >
              {workerCounts?.today ?? 0}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (workerTab !== "YESTERDAY") {
                setWorkerTab("YESTERDAY");
                setPage(1);
              }
            }}
            className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold transition-all flex items-center gap-1.5 cursor-pointer ${
              workerTab === "YESTERDAY"
                ? "bg-[#4A2E1B] text-white shadow-xs"
                : "text-[#4A2E1B] bg-amber-50 hover:bg-amber-100 border border-amber-200"
            }`}
          >
            <span>📅 {t("common.yesterday") || "Yesterday"}</span>
            <span
              className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
                workerTab === "YESTERDAY" ? "bg-white text-[#4A2E1B]" : "bg-[#4A2E1B] text-white"
              }`}
            >
              {workerCounts?.yesterday ?? 0}
            </span>
          </button>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setIsDateFilterOpen((v) => !v)}
              className={`px-3 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 border cursor-pointer ${
                isDateFilterOpen || specificDate || fromDate || toDate
                  ? "bg-[#4A2E1B] text-white border-[#4A2E1B]"
                  : "bg-white text-[#4A2E1B] border-[#EDE4D5] hover:bg-[#FAF6F0]"
              }`}
              title="Filter by date"
            >
              <span>🔍</span> Filter
            </button>
          </div>
        </div>
        {isDateFilterOpen && (
          <div className="mb-4 p-3.5 bg-white border border-[#EDE4D5] rounded-2xl shadow-xs grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
            <div>
              <label className="text-[11px] font-bold text-[#8C7361] block mb-1">Specific Date</label>
              <input
                type="date"
                value={specificDate}
                onChange={(e) => { setSpecificDate(e.target.value); setFromDate(""); setToDate(""); setPage(1); }}
                className="w-full h-9 px-3 rounded-xl border border-[#EDE4D5] bg-[#FAF6F0]/50 text-xs font-medium text-[#2C1B10]"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-[#8C7361] block mb-1">From Date</label>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => { setFromDate(e.target.value); setSpecificDate(""); setPage(1); }}
                className="w-full h-9 px-3 rounded-xl border border-[#EDE4D5] bg-[#FAF6F0]/50 text-xs font-medium text-[#2C1B10]"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-[#8C7361] block mb-1">To Date</label>
              <input
                type="date"
                value={toDate}
                onChange={(e) => { setToDate(e.target.value); setSpecificDate(""); setPage(1); }}
                className="w-full h-9 px-3 rounded-xl border border-[#EDE4D5] bg-[#FAF6F0]/50 text-xs font-medium text-[#2C1B10]"
              />
            </div>
            <div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full h-9 text-xs"
                onClick={() => { setSpecificDate(""); setFromDate(""); setToDate(""); setPage(1); }}
              >
                Clear Filters
              </Button>
            </div>
          </div>
        )}
        </>
      )}

      {/* Filter Tabs & Shift Selector (Only for Admin & Owner) */}
      {isGlobalAdmin && (
        <>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4 border-b border-[#EDE4D5] pb-3 max-w-full overflow-hidden">
          <div className="relative overflow-hidden flex-1 max-w-full">
            {/* Edge gradient hints on small screens */}
            <div className="pointer-events-none absolute left-0 top-0 bottom-0 w-6 bg-gradient-to-r from-[#FAF7EE] to-transparent z-10 sm:hidden" />
            <div className="pointer-events-none absolute right-0 top-0 bottom-0 w-6 bg-gradient-to-l from-[#FAF7EE] to-transparent z-10 sm:hidden" />

            <div
              className="flex items-center gap-1.5 xs:gap-2 overflow-x-auto no-scrollbar scroll-smooth [scroll-padding:0_2.5rem] px-0.5"
              style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
            >
              <button
                ref={(el) => { tabRefs.current["ALL"] = el; }}
                onClick={() => { setFilterTab("ALL"); setPage(1); }}
                className={`px-3 xs:px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                  filterTab === "ALL"
                    ? "bg-[#2C1B10] text-white shadow-xs"
                    : "text-[#8C7361] hover:bg-[#FAF6F0] border border-[#EDE4D5]"
                }`}
              >
                {t('production.allBatches')} ({allCount})
              </button>
              <button
                ref={(el) => { tabRefs.current["TODAY"] = el; }}
                onClick={() => { setFilterTab("TODAY"); setPage(1); }}
                className={`px-3 xs:px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                  filterTab === "TODAY"
                    ? "bg-emerald-700 text-white shadow-xs"
                    : "text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200"
                }`}
              >
                📅 {t('production.todayBatches')} ({todayCount})
              </button>
              {user?.role === "OWNER" && (
                <>
                  <button
                    ref={(el) => { tabRefs.current["UNSEEN"] = el; }}
                    onClick={() => { setFilterTab("UNSEEN"); setPage(1); }}
                    className={`px-3 xs:px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                      filterTab === "UNSEEN"
                        ? "bg-sky-700 text-white shadow-xs"
                        : "text-sky-800 bg-sky-50 hover:bg-sky-100 border border-sky-200"
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5" />
                    {t('production.unseenBatches')}
                    {unseenCount > 0 && (
                      <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold ${
                        filterTab === "UNSEEN" ? "bg-white text-sky-800" : "bg-sky-600 text-white"
                      }`}>
                        {unseenCount}
                      </span>
                    )}
                  </button>
                  <button
                    ref={(el) => { tabRefs.current["FLAGGED"] = el; }}
                    onClick={() => { setFilterTab("FLAGGED"); setPage(1); }}
                    className={`px-3 xs:px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                      filterTab === "FLAGGED"
                        ? "bg-rose-700 text-white shadow-xs"
                        : "text-rose-800 bg-rose-50 hover:bg-rose-100 border border-rose-200"
                    }`}
                  >
                    <Flag className="w-3.5 h-3.5" />
                    {t('production.flaggedBatches')}
                    {flaggedCount > 0 && (
                      <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold ${
                        filterTab === "FLAGGED" ? "bg-white text-rose-800" : "bg-rose-600 text-white"
                      }`}>
                        {flaggedCount}
                      </span>
                    )}
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Filters: Role & Shift Filter Pill Groups */}
          <div className="flex flex-wrap items-center gap-2 shrink-0 self-start sm:self-auto max-w-full">
            {/* Role Filter Pill Group */}
            <div className="flex items-center bg-[#FAF6F0] p-1 rounded-xl border border-[#EDE4D5] shrink-0 max-w-full overflow-x-auto no-scrollbar">
              <button
                onClick={() => { setRoleFilter("ALL"); setPage(1); }}
                className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                  roleFilter === "ALL" ? "bg-[#4A2E1B] text-white shadow-xs" : "text-[#8C7361] hover:text-[#2C1B10]"
                }`}
              >
                {t('common.all') || "All Roles"}
              </button>
              <button
                onClick={() => { setRoleFilter("BAKER"); setPage(1); }}
                className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                  roleFilter === "BAKER" ? "bg-amber-600 text-white shadow-xs" : "text-[#8C7361] hover:text-[#2C1B10]"
                }`}
              >
                🥖 {t('users.roleBaker') || "Baker"}
              </button>
              <button
                onClick={() => { setRoleFilter("CAKE_WORKER"); setPage(1); }}
                className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                  roleFilter === "CAKE_WORKER" ? "bg-pink-600 text-white shadow-xs" : "text-[#8C7361] hover:text-[#2C1B10]"
                }`}
              >
                🎂 {t('users.roleCakeWorker') || "Cake Worker"}
              </button>
              <button
                onClick={() => { setRoleFilter("SAMBUSA_WORKER"); setPage(1); }}
                className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                  roleFilter === "SAMBUSA_WORKER" ? "bg-orange-600 text-white shadow-xs" : "text-[#8C7361] hover:text-[#2C1B10]"
                }`}
              >
                🥟 {t('users.roleSambusaWorker') || "Sambusa"}
              </button>
            </div>

            {/* Shift Filter Pill Group */}
            <div className="flex items-center bg-[#FAF6F0] p-1 rounded-xl border border-[#EDE4D5] shrink-0 max-w-full overflow-x-auto no-scrollbar">
              <button
                onClick={() => { setShiftFilter("ALL"); setPage(1); }}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  shiftFilter === "ALL" ? "bg-[#4A2E1B] text-white shadow-xs" : "text-[#8C7361] hover:text-[#2C1B10]"
                }`}
              >
                {t('production.allShifts')}
              </button>
              <button
                onClick={() => { setShiftFilter("DAY"); setPage(1); }}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  shiftFilter === "DAY" ? "bg-amber-500 text-zinc-950 shadow-xs" : "text-[#8C7361] hover:text-[#2C1B10]"
                }`}
              >
                ☀️ {t('production.dayShift')}
              </button>
              <button
                onClick={() => { setShiftFilter("NIGHT"); setPage(1); }}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  shiftFilter === "NIGHT" ? "bg-indigo-600 text-white shadow-xs" : "text-[#8C7361] hover:text-[#2C1B10]"
                }`}
              >
                🌙 {t('production.nightShift')}
              </button>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setIsDateFilterOpen((v) => !v)}
              className={`px-3 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 border cursor-pointer ${
                isDateFilterOpen || specificDate || fromDate || toDate
                  ? "bg-[#4A2E1B] text-white border-[#4A2E1B]"
                  : "bg-white text-[#4A2E1B] border-[#EDE4D5] hover:bg-[#FAF6F0]"
              }`}
              title="Filter by date"
            >
              <span>🔍</span> Filter
            </button>
          </div>
        </div>
        {isDateFilterOpen && (
          <div className="mb-4 p-3.5 bg-white border border-[#EDE4D5] rounded-2xl shadow-xs grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
            <div>
              <label className="text-[11px] font-bold text-[#8C7361] block mb-1">Specific Date</label>
              <input
                type="date"
                value={specificDate}
                onChange={(e) => { setSpecificDate(e.target.value); setFromDate(""); setToDate(""); setPage(1); }}
                className="w-full h-9 px-3 rounded-xl border border-[#EDE4D5] bg-[#FAF6F0]/50 text-xs font-medium text-[#2C1B10]"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-[#8C7361] block mb-1">From Date</label>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => { setFromDate(e.target.value); setSpecificDate(""); setPage(1); }}
                className="w-full h-9 px-3 rounded-xl border border-[#EDE4D5] bg-[#FAF6F0]/50 text-xs font-medium text-[#2C1B10]"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-[#8C7361] block mb-1">To Date</label>
              <input
                type="date"
                value={toDate}
                onChange={(e) => { setToDate(e.target.value); setSpecificDate(""); setPage(1); }}
                className="w-full h-9 px-3 rounded-xl border border-[#EDE4D5] bg-[#FAF6F0]/50 text-xs font-medium text-[#2C1B10]"
              />
            </div>
            <div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full h-9 text-xs"
                onClick={() => { setSpecificDate(""); setFromDate(""); setToDate(""); setPage(1); }}
              >
                Clear Filters
              </Button>
            </div>
          </div>
        )}
        </>
      )}

      {/* ── Mobile Card List (block on < md) ── */}
      <div className="space-y-3 block md:hidden mb-6">
        {isInitialLoading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="bg-white rounded-2xl border border-[#EDE4D5] p-4 space-y-3 shadow-xs">
                <div className="flex justify-between items-center pb-2.5 border-b border-[#F4ECE1]">
                  <Skeleton className="h-5 w-28" />
                  <Skeleton className="h-6 w-24 rounded-full" />
                </div>
                <div className="space-y-2">
                  <Skeleton className="h-4 w-3/4" />
                  <Skeleton className="h-4 w-1/2" />
                </div>
              </div>
            ))}
          </div>
        ) : filteredBatches.length === 0 ? (
          <div className="text-center py-10 px-4 bg-white rounded-2xl border border-[#EDE4D5] text-[#8C7361] font-medium text-xs space-y-3">
            <p className="text-sm">
              {filterTab === "UNSEEN"
                ? t('production.allBatchesReviewed') || "All batches have been reviewed! 🎉"
                : filterTab === "FLAGGED"
                ? t('production.noFlaggedBatches') || "No batches are flagged for questions."
                : t('production.noBatches')}
            </p>
            {isGlobalAdmin && (filterTab !== "ALL" || shiftFilter !== "ALL" || roleFilter !== "ALL") && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setFilterTab("ALL");
                  setShiftFilter("ALL");
                  setRoleFilter("ALL");
                  setPage(1);
                }}
                className="rounded-xl border-[#EDE4D5] bg-[#FAF6F0] text-[#4A2E1B] hover:bg-[#F3ECE1] font-bold text-xs mx-auto flex items-center gap-1.5"
              >
                <X className="w-3.5 h-3.5" />
                <span>{t("common.resetFilters") || "Reset Filters"}</span>
              </Button>
            )}
          </div>
        ) : (
          filteredBatches.map((batch) => {
            const batchDateYmd = (batch.date || batch.createdAt || "").slice(0, 10);
            const isToday = batchDateYmd === todayYmd;
            const canEditBatch = isGlobalAdmin || ((user?.id === batch.user?.id || user?.id === batch.userId) && isToday);

            return (
              <div
                key={batch.id}
                data-batch-id={batch.id}
                className={`bg-white rounded-2xl border p-3.5 xs:p-4 shadow-xs space-y-3 overflow-hidden transition-all ${
                  highlightedBatchId === batch.id
                    ? "ring-2 ring-amber-500 border-amber-500"
                    : user?.role === "OWNER" && !isBatchSeenByMe(batch)
                    ? "border-sky-300 ring-1 ring-sky-100"
                    : user?.role === "OWNER" && batch.isFlagged
                    ? "border-rose-300 ring-1 ring-rose-100"
                    : "border-[#EDE4D5]"
                }`}
              >
              {/* Card Header: Date, Shift, Seen Status, Flag Badge */}
              <div className="flex items-start justify-between gap-2 border-b border-[#F4ECE1] pb-2.5">
                <div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-extrabold text-sm text-[#2C1B10]">{formatEthDate(batch.date)}</span>
                    {((batch.date || batch.createdAt || "").slice(0, 10) === todayYmd) && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase bg-emerald-100 text-emerald-800 border border-emerald-300 shadow-2xs">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 animate-pulse" />
                        {t('common.today') || "Today"}
                      </span>
                    )}
                    {((batch.date || batch.createdAt || "").slice(0, 10) === yesterdayYmd) && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase bg-amber-100 text-amber-900 border border-amber-300 shadow-2xs">
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-600" />
                        {t('common.yesterday') || "Yesterday"}
                      </span>
                    )}
                    {batch.isEdited && (
                      <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-800 border border-amber-300">
                        ✏️ {t('production.edited') || "Edited"}
                      </span>
                    )}
                    {user?.role === "OWNER" && !isBatchSeenByMe(batch) && (
                      <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-sky-100 text-sky-800 border border-sky-300">
                        🔵 {t('production.unseenForMe')}
                      </span>
                    )}
                    {user?.role === "OWNER" && batch.isFlagged && (
                      <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-rose-100 text-rose-800 border border-rose-300">
                        🚩 {t('production.flaggedBatches')}
                      </span>
                    )}
                  </div>
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#8C7361] mt-0.5">
                    {batch.shift === "NIGHT" ? `🌙 ${t('production.nightShiftFull')}` : `☀️ ${t('production.dayShiftFull')}`}
                  </span>
                </div>
              </div>

              {/* Collapsible Flagged Clarification Notice (Owner only) */}
              {user?.role === "OWNER" && batch.isFlagged && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-950 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={(e) => toggleExpandFlagNote(batch.id, e)}
                      className="flex items-center gap-1.5 text-left font-bold text-rose-900 truncate hover:text-rose-950 flex-1 min-w-0"
                    >
                      <span className="text-sm shrink-0">🚩</span>
                      <span className="truncate">{batch.flagReason || "Attention needed"}</span>
                      <span className="text-[10px] text-rose-600 font-extrabold shrink-0 underline ml-0.5">
                        {expandedFlagNotes[batch.id] ? "▲" : "..."}
                      </span>
                    </button>
                  </div>
                  {expandedFlagNotes[batch.id] && (
                    <div className="mt-2 pt-2 border-t border-rose-200/80 text-[11px] text-rose-800 space-y-1">
                      <p className="font-semibold leading-relaxed whitespace-pre-wrap">{batch.flagReason}</p>
                      <div className="text-[10px] text-rose-600 flex items-center justify-between pt-0.5">
                        <span>{t('production.flaggedNotice', { name: batch.flaggedBy || 'Management' })}</span>
                        {batch.flaggedAt && <span>{formatEthDate(batch.flaggedAt)}</span>}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Items Produced */}
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#8C7361] block mb-1.5">
                  {t('production.colProductsBaked')} ({batch.items.length})
                </span>
                {batch.items.length === 0 ? (
                  <span className="text-xs text-zinc-400 italic">{t('production.noProducts') || 'No products'}</span>
                ) : (
                  <div className="space-y-1.5">
                    <div className="inline-flex max-w-full items-center gap-1.5 px-2.5 py-1 rounded-xl bg-[#FAF6F0] border border-[#EDE4D5] text-xs font-bold text-[#2C1B10]">
                      <span className="truncate">{getItemName(batch.items[0].product)}</span>
                      <span className="text-[#E87A18] font-black shrink-0">
                        × {batch.items[0].quantityProduced} {batch.items[0].product.unitType}
                      </span>
                    </div>
                    {batch.items.length > 1 && (
                      <div>
                        <button
                          type="button"
                          onClick={(e) => navigateToBatch(batch.id, e)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-[#FAF6F0] hover:bg-[#F3ECE1] border border-[#EDE4D5] text-xs font-bold text-[#4A2E1B] transition-all cursor-pointer group shadow-2xs"
                        >
                          <span className="text-[#E87A18] font-black">+{batch.items.length - 1}</span>
                          <span className="font-semibold text-[#8C7361] group-hover:text-[#4A2E1B]">
                            {t('production.moreProductsBadge')}
                          </span>
                          <ChevronRight className="w-3 h-3 text-[#8C7361] group-hover:translate-x-0.5 transition-transform" />
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Raw Materials Deducted */}
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#8C7361] block mb-1">
                  {t('production.colRawMaterialsConsumed')}{batch.materialUsages.length > 0 ? ` (${batch.materialUsages.length})` : ""}
                </span>
                {batch.materialUsages.length === 0 ? (
                  <span className="text-xs text-zinc-400 italic">{t('production.noMaterialsDeducted')}</span>
                ) : (
                  <div className="space-y-1.5">
                    <span className="inline-flex max-w-full items-center gap-1 px-2 py-0.5 rounded-lg bg-rose-50 border border-rose-100 text-[11px] font-semibold text-rose-800">
                      <span className="truncate">{getItemName(batch.materialUsages[0].stockItem)}:</span>
                      <span className="shrink-0">-{formatUsageQty(batch.materialUsages[0].quantityUsed)} {batch.materialUsages[0].stockItem.unitType}</span>
                    </span>
                    {batch.materialUsages.length > 1 && (
                      <div>
                        <button
                          type="button"
                          onClick={(e) => navigateToBatch(batch.id, e)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-xs font-bold text-rose-800 transition-all cursor-pointer group shadow-2xs"
                        >
                          <span className="text-rose-600 font-black">+{batch.materialUsages.length - 1}</span>
                          <span className="font-semibold text-rose-700">
                            {t('production.moreMaterialsBadge')}
                          </span>
                          <ChevronRight className="w-3 h-3 text-rose-500 group-hover:translate-x-0.5 transition-transform" />
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>


              {/* Card Footer: Logged by & Direct Action Buttons */}
              <div className="flex flex-col xs:flex-row xs:items-center justify-between gap-2.5 pt-2.5 border-t border-[#F4ECE1]">
                {isGlobalAdmin ? (
                  <span className="text-[11px] text-[#8C7361] font-semibold truncate">
                    {t('production.colLoggedBy')}: <strong className="text-[#2C1B10]">{batch.user.fullName}</strong>
                  </span>
                ) : (
                  <span />
                )}

                <div className="flex items-center gap-1.5 shrink-0 justify-end flex-wrap xs:flex-nowrap" onClick={(e) => e.stopPropagation()}>
                  {user?.role === "OWNER" && !isBatchSeenByMe(batch) && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={markingSeenId === batch.id}
                      onClick={(e) => handleMarkSeen(batch.id, e)}
                      className="border-sky-300 bg-sky-50 text-sky-800 hover:bg-sky-100 font-bold text-xs h-8 px-2 rounded-xl flex items-center gap-1 shadow-2xs"
                      title={t('production.markAsSeen')}
                    >
                      <Check className="w-3.5 h-3.5 text-sky-600" />
                      <span className="hidden sm:inline">{t('production.markAsSeen')}</span>
                    </Button>
                  )}

                  {/* Dedicated mobile View button */}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={navigatingBatchId === batch.id}
                    onClick={() => navigateToBatch(batch.id)}
                    className="border-[#EDE4D5] text-[#2C1B10] hover:bg-[#FAF6F0] font-bold text-xs h-8 px-2.5 rounded-xl flex items-center gap-1 shadow-2xs cursor-pointer"
                    title={t('common.view') || "View"}
                  >
                    {navigatingBatchId === batch.id ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E87A18]" />
                        <span>{t('common.loading') || "Loading..."}</span>
                      </>
                    ) : (
                      <>
                        <Eye className="w-3.5 h-3.5 text-[#E87A18]" />
                        <span>{t('common.view') || "View"}</span>
                      </>
                    )}
                  </Button>

                  {canEditBatch && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => router.push(`/production/new?edit=${batch.id}`)}
                      className="border-[#EDE4D5] text-[#4A2E1B] hover:bg-[#FAF6F0] font-bold text-xs h-8 px-2.5 rounded-xl flex items-center gap-1 shadow-2xs cursor-pointer"
                      title={t('common.edit') || "Edit"}
                    >
                      <Edit className="w-3.5 h-3.5 text-[#8C7361]" />
                      <span>{t('common.edit') || "Edit"}</span>
                    </Button>
                  )}

                  {isGlobalAdmin && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setDeletingBatchId(batch.id)}
                      className="border-rose-200 text-rose-700 hover:bg-rose-50 hover:border-rose-300 font-bold text-xs h-8 w-8 p-0 rounded-xl flex items-center justify-center shadow-2xs cursor-pointer"
                      title={t('common.delete') || "Delete"}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  )}
                </div>
              </div>
            </div>
            );
          })
        )}

        {/* Inline loading card when fetching more pages on mobile */}
        {isFetching && page > 1 && (
          <div className="bg-white/80 rounded-2xl border border-dashed border-[#EDE4D5] p-4 space-y-2.5 animate-pulse shadow-xs">
            <div className="flex justify-between items-center pb-2 border-b border-[#F4ECE1]">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-5 w-20 rounded-full" />
            </div>
            <Skeleton className="h-3.5 w-3/4" />
            <Skeleton className="h-3.5 w-1/2" />
          </div>
        )}
      </div>

      {/* ── Desktop Table (hidden on < md, visible on md+) ── */}
      <div className="bg-white border border-[#EDE4D5] rounded-2xl shadow-xs hidden md:block overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-40">{t('production.colDateShift')}</TableHead>
              <TableHead>{t('production.colProductsBaked')}</TableHead>
              <TableHead>{t('production.colRawMaterialsConsumed')}</TableHead>
              {isGlobalAdmin && <TableHead className="w-32">{t('production.colLoggedBy')}</TableHead>}
              <TableHead className="text-right pr-6 w-36">{t('production.colBatchActions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isInitialLoading ? (
              Array.from({ length: 5 }).map((_, idx) => (
                <TableRow key={idx}>
                  <TableCell className="w-40">
                    <Skeleton className="h-4 w-24 mb-1.5" />
                    <Skeleton className="h-3 w-16" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="h-4 w-32 mb-1" />
                    <Skeleton className="h-3 w-20" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="h-4 w-28" />
                  </TableCell>
                  {isGlobalAdmin && (
                    <TableCell className="w-32">
                      <Skeleton className="h-4 w-24" />
                    </TableCell>
                  )}
                  <TableCell className="text-right pr-6 w-36">
                    <Skeleton className="h-8 w-24 ml-auto rounded-xl" />
                  </TableCell>
                </TableRow>
              ))
            ) : filteredBatches.length === 0 ? (
              <TableRow>
                <TableCell colSpan={isGlobalAdmin ? 5 : 4} className="text-center py-10 text-[#8C7361] font-medium">
                  <div className="flex flex-col items-center justify-center gap-3">
                    <p className="text-sm">
                      {filterTab === "UNSEEN"
                        ? t('production.allBatchesReviewed') || "All batches have been reviewed! 🎉"
                        : filterTab === "FLAGGED"
                        ? t('production.noFlaggedBatches') || "No batches are flagged for questions."
                        : t('production.noBatches')}
                    </p>
                    {isGlobalAdmin && (filterTab !== "ALL" || shiftFilter !== "ALL" || roleFilter !== "ALL") && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setFilterTab("ALL");
                          setShiftFilter("ALL");
                          setRoleFilter("ALL");
                          setPage(1);
                        }}
                        className="rounded-xl border-[#EDE4D5] bg-[#FAF6F0] text-[#4A2E1B] hover:bg-[#F3ECE1] font-bold text-xs flex items-center gap-1.5"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>{t("common.resetFilters") || "Reset Filters"}</span>
                      </Button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ) : filteredBatches.map(batch => {
              const batchDateYmd = (batch.date || batch.createdAt || "").slice(0, 10);
              const isToday = batchDateYmd === todayYmd;
              const canEditBatch = isGlobalAdmin || ((user?.id === batch.user?.id || user?.id === batch.userId) && isToday);

              return (
              <TableRow
                key={batch.id}
                data-batch-id={batch.id}
                onClick={() => navigateToBatch(batch.id)}
                className={`hover:bg-[#FAF8F5]/80 transition-colors cursor-pointer ${
                  highlightedBatchId === batch.id
                    ? "ring-2 ring-inset ring-amber-500 bg-amber-50/40"
                    : user?.role === "OWNER" && !isBatchSeenByMe(batch)
                    ? "bg-sky-50/40"
                    : user?.role === "OWNER" && batch.isFlagged
                    ? "bg-rose-50/30"
                    : ""
                }`}
              >
                <TableCell>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-bold text-[#2C1B10]">{formatEthDate(batch.date)}</span>
                    {((batch.date || batch.createdAt || "").slice(0, 10) === todayYmd) && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase bg-emerald-100 text-emerald-800 border border-emerald-300 shadow-2xs">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 animate-pulse" />
                        {t('common.today') || "Today"}
                      </span>
                    )}
                    {((batch.date || batch.createdAt || "").slice(0, 10) === yesterdayYmd) && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase bg-amber-100 text-amber-900 border border-amber-300 shadow-2xs">
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-600" />
                        {t('common.yesterday') || "Yesterday"}
                      </span>
                    )}
                    {batch.isEdited && (
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-800 border border-amber-300">
                        ✏️ {t('production.edited') || "Edited"}
                      </span>
                    )}
                    {user?.role === "OWNER" && !isBatchSeenByMe(batch) && (
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-extrabold bg-sky-100 text-sky-800 border border-sky-300">
                        🔵 {t('production.unseenForMe')}
                      </span>
                    )}
                    {user?.role === "OWNER" && batch.isFlagged && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-extrabold bg-rose-100 text-rose-800 border border-rose-300">
                        <span>🚩</span>
                        <span>{t('production.flagged') || 'Flagged'}</span>
                        {batch.flagReason && (
                          <button
                            type="button"
                            onClick={(e) => toggleExpandFlagNote(batch.id, e)}
                            className="text-rose-700 hover:text-rose-900 underline font-black ml-0.5 cursor-pointer text-[10px]"
                            title={expandedFlagNotes[batch.id] ? (t('production.hideNote') || 'Hide note') : (t('production.viewNote') || 'View note')}
                          >
                            {expandedFlagNotes[batch.id] ? (t('production.hideNote') || '▲') : '...'}
                          </button>
                        )}
                      </span>
                    )}
                  </div>
                  <div className="text-xs font-semibold text-[#8C7361] mt-0.5">{batch.shift === "NIGHT" ? t('production.nightShiftFull') : t('production.dayShiftFull')}</div>
                  {user?.role === "OWNER" && batch.isFlagged && batch.flagReason && expandedFlagNotes[batch.id] && (
                    <div className="mt-1.5 text-xs font-medium text-rose-900 bg-rose-50/90 p-2 rounded-lg border border-rose-200 max-w-xs shadow-xs animate-in fade-in duration-150">
                      <div className="text-[10px] uppercase tracking-wider font-bold text-rose-600 mb-0.5">Note:</div>
                      {batch.flagReason}
                    </div>
                  )}
                </TableCell>
                <TableCell>
                  {batch.items.length === 0 ? (
                    <span className="text-zinc-400 italic text-xs">{t('production.noProducts') || 'No products'}</span>
                  ) : (
                    <div className="space-y-1.5">
                      <div className="font-bold text-[#2C1B10] text-sm">
                        {getItemName(batch.items[0].product)}
                        <span className="font-extrabold text-[#E87A18]">
                          : {batch.items[0].quantityProduced} {batch.items[0].product.unitType}
                        </span>
                      </div>
                      {batch.items.length > 1 && (
                        <div>
                          <button
                            type="button"
                            onClick={(e) => navigateToBatch(batch.id, e)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold bg-[#FAF6F0] hover:bg-[#F3ECE1] text-[#4A2E1B] border border-[#EDE4D5] hover:border-[#4A2E1B]/30 transition-all cursor-pointer group shadow-2xs"
                            title={t('production.viewAllProducts') || 'View all products in batch'}
                          >
                            <span className="text-[#E87A18] font-black">+{batch.items.length - 1}</span>
                            <span className="font-semibold text-[#8C7361] group-hover:text-[#4A2E1B]">
                              {t('production.moreProductsBadge')}
                            </span>
                            <ChevronRight className="w-3 h-3 text-[#8C7361] group-hover:translate-x-0.5 transition-transform" />
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </TableCell>
                <TableCell>
                  {batch.materialUsages.length === 0 ? (
                    <span className="text-zinc-400 italic text-xs">{t('production.noMaterialsDeducted')}</span>
                  ) : (
                    <div className="space-y-1.5">
                      <div className="text-sm font-medium text-[#2C1B10]">
                        {getItemName(batch.materialUsages[0].stockItem)}: <span className="font-bold text-rose-700">-{formatUsageQty(batch.materialUsages[0].quantityUsed)} {batch.materialUsages[0].stockItem.unitType}</span>
                      </div>
                      {batch.materialUsages.length > 1 && (
                        <div>
                          <button
                            type="button"
                            onClick={(e) => navigateToBatch(batch.id, e)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 hover:border-rose-300 transition-all cursor-pointer group shadow-2xs"
                            title={t('production.viewAllMaterials') || 'View all raw materials in batch'}
                          >
                            <span className="text-rose-600 font-black">+{batch.materialUsages.length - 1}</span>
                            <span className="font-semibold text-rose-700">
                              {t('production.moreMaterialsBadge')}
                            </span>
                            <ChevronRight className="w-3 h-3 text-rose-500 group-hover:translate-x-0.5 transition-transform" />
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </TableCell>
                {isGlobalAdmin && (
                  <TableCell className="w-32">
                    <span className="text-xs font-bold text-[#2C1B10] block">{batch.user.fullName}</span>
                  </TableCell>
                )}
                <TableCell className="text-right pr-6 w-36 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                  <div className="flex items-center justify-end gap-1.5">
                    {user?.role === "OWNER" && !isBatchSeenByMe(batch) && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={markingSeenId === batch.id}
                        onClick={(e) => handleMarkSeen(batch.id, e)}
                        className="border-sky-300 bg-sky-50 text-sky-800 hover:bg-sky-100 font-bold text-xs h-8 px-2 rounded-xl shadow-2xs flex items-center gap-1 cursor-pointer"
                        title={t('production.markAsSeen')}
                      >
                        <Check className="w-3.5 h-3.5 text-sky-600" />
                        <span>{t('production.markAsSeen')}</span>
                      </Button>
                    )}

                    <Button
                      size="sm"
                      variant="outline"
                      disabled={navigatingBatchId === batch.id}
                      onClick={(e) => navigateToBatch(batch.id, e)}
                      className="border-[#EDE4D5] text-[#2C1B10] hover:bg-[#FAF6F0] font-bold text-xs h-8 px-2.5 rounded-xl flex items-center gap-1 shadow-2xs shrink-0 cursor-pointer"
                      title={t('common.view') || "View"}
                    >
                      {navigatingBatchId === batch.id ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E87A18]" />
                          <span>{t('common.loading') || "Loading..."}</span>
                        </>
                      ) : (
                        <>
                          <Eye className="w-3.5 h-3.5 text-[#E87A18]" />
                          <span>{t('common.view') || "View"}</span>
                        </>
                      )}
                    </Button>

                    {canEditBatch && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={(e) => {
                          e.stopPropagation();
                          router.push(`/production/new?edit=${batch.id}`);
                        }}
                        className="border-[#EDE4D5] text-[#4A2E1B] hover:bg-[#FAF6F0] font-bold text-xs h-8 px-2.5 rounded-xl flex items-center gap-1 shadow-2xs shrink-0 cursor-pointer"
                        title={t('common.edit') || "Edit"}
                      >
                        <Edit className="w-3.5 h-3.5 text-[#8C7361]" />
                        <span>{t('common.edit') || "Edit"}</span>
                      </Button>
                    )}

                    {isGlobalAdmin && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeletingBatchId(batch.id);
                        }}
                        className="border-rose-200 text-rose-700 hover:bg-rose-50 hover:border-rose-300 font-bold text-xs h-8 w-8 p-0 rounded-xl flex items-center justify-center shadow-2xs shrink-0 cursor-pointer"
                        title={t('common.delete') || "Delete"}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
              );
            })}

            {/* Inline loading rows when fetching more pages on desktop */}
            {isFetching && page > 1 && (
              <TableRow className="bg-[#FAF8F5]/50 animate-pulse border-dashed border-[#EDE4D5]">
                <TableCell className="w-40"><Skeleton className="h-4 w-24 mb-1" /><Skeleton className="h-3 w-16" /></TableCell>
                <TableCell><Skeleton className="h-4 w-32 mb-1" /><Skeleton className="h-3 w-20" /></TableCell>
                <TableCell><Skeleton className="h-4 w-28" /></TableCell>
                {isGlobalAdmin && <TableCell className="w-32"><Skeleton className="h-4 w-24" /></TableCell>}
                {user?.role === 'OWNER' && <TableCell className="w-36"><Skeleton className="h-4 w-20" /></TableCell>}
                <TableCell className="text-right pr-6 w-36"><Skeleton className="h-8 w-20 ml-auto rounded-xl" /></TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      {/* Show More & Show Less Pagination Controls */}
      {(pageData?.hasMore || page > 1) && (
        <div className="flex items-center justify-center gap-3 pt-5 pb-3 flex-wrap">
          {pageData?.hasMore && (
            <Button
              type="button"
              variant="outline"
              disabled={isFetching}
              loading={isFetching && page > 1}
              onClick={() => setPage((p) => p + 1)}
              className="rounded-2xl border border-[#EDE4D5] bg-white hover:bg-[#FAF6F0] text-[#4A2E1B] font-extrabold text-sm px-6 py-2.5 shadow-xs hover:shadow cursor-pointer transition-all flex items-center gap-2"
            >
              <ChevronDown className="w-4 h-4 text-[#E87A18]" />
              <span>
                {t('common.showMore') || "Show More"}
                {pageData?.total && pageData.total > accumulatedBatches.length
                  ? ` ${t('common.remainingCount', { count: pageData.total - accumulatedBatches.length }) || `(${pageData.total - accumulatedBatches.length} remaining)`}`
                  : ""}
              </span>
            </Button>
          )}

          {page > 1 && (
            <Button
              type="button"
              variant="outline"
              disabled={isFetching}
              onClick={() => {
                setPage(1);
                setAccumulatedBatches((prev) => prev.slice(0, 10));
              }}
              className="rounded-2xl border border-[#EDE4D5] bg-white hover:bg-[#FAF6F0] text-[#8C7361] hover:text-[#2C1B10] font-extrabold text-sm px-5 py-2.5 shadow-xs hover:shadow cursor-pointer transition-all flex items-center gap-2"
            >
              <ChevronUp className="w-4 h-4 text-[#8C7361]" />
              <span>{t('common.showLess') || "Show Less"}</span>
            </Button>
          )}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setIsDateFilterOpen((v) => !v)}
              className={`px-3 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 border cursor-pointer ${
                isDateFilterOpen || specificDate || fromDate || toDate
                  ? "bg-[#4A2E1B] text-white border-[#4A2E1B]"
                  : "bg-white text-[#4A2E1B] border-[#EDE4D5] hover:bg-[#FAF6F0]"
              }`}
              title="Filter by date"
            >
              <span>🔍</span> Filter
            </button>
          </div>
        </div>
        {isDateFilterOpen && (
          <div className="mb-4 p-3.5 bg-white border border-[#EDE4D5] rounded-2xl shadow-xs grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
            <div>
              <label className="text-[11px] font-bold text-[#8C7361] block mb-1">Specific Date</label>
              <input
                type="date"
                value={specificDate}
                onChange={(e) => { setSpecificDate(e.target.value); setFromDate(""); setToDate(""); setPage(1); }}
                className="w-full h-9 px-3 rounded-xl border border-[#EDE4D5] bg-[#FAF6F0]/50 text-xs font-medium text-[#2C1B10]"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-[#8C7361] block mb-1">From Date</label>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => { setFromDate(e.target.value); setSpecificDate(""); setPage(1); }}
                className="w-full h-9 px-3 rounded-xl border border-[#EDE4D5] bg-[#FAF6F0]/50 text-xs font-medium text-[#2C1B10]"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-[#8C7361] block mb-1">To Date</label>
              <input
                type="date"
                value={toDate}
                onChange={(e) => { setToDate(e.target.value); setSpecificDate(""); setPage(1); }}
                className="w-full h-9 px-3 rounded-xl border border-[#EDE4D5] bg-[#FAF6F0]/50 text-xs font-medium text-[#2C1B10]"
              />
            </div>
            <div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full h-9 text-xs"
                onClick={() => { setSpecificDate(""); setFromDate(""); setToDate(""); setPage(1); }}
              >
                Clear Filters
              </Button>
            </div>
          </div>
        )}
        </>
      )}

      {/* FLAG CLARIFICATION DIALOG */}
      <Dialog open={!!flaggingBatch} onOpenChange={(open) => !open && setFlaggingBatch(null)}>
        <DialogContent className="max-w-md bg-white rounded-3xl p-6 border border-[#EDE4D5]">
          <DialogHeader>
            <DialogTitle className="text-lg font-black text-[#2C1B10] flex items-center gap-2">
              <span className="text-xl">🚩</span>
              {t('production.flagBatchTitle')}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 pt-2">
            <p className="text-xs text-[#8C7361] leading-relaxed">
              {t('production.flagBatchDesc')}
            </p>
            <div>
              <label className="text-xs font-bold text-[#2C1B10] block mb-1.5">
                {t('production.flagClarificationReason') || "Clarification Reason / Question"}
              </label>
              <textarea
                value={flagReasonInput}
                onChange={(e) => setFlagReasonInput(e.target.value)}
                placeholder={t('production.flagReasonPlaceholder')}
                rows={3}
                className="w-full text-xs rounded-xl border border-[#EDE4D5] bg-[#FAF6F0] p-3 text-[#2C1B10] focus:outline-none focus:border-[#4A2E1B] resize-none"
              />
            </div>
          </div>
          <DialogFooter className="mt-4 flex gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setFlaggingBatch(null)}
              className="rounded-xl border-[#EDE4D5] font-bold text-xs"
            >
              {t('common.cancel') || "Cancel"}
            </Button>
            <Button
              type="button"
              onClick={handleConfirmFlag}
              disabled={isFlagSubmitting}
              className="bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-bold text-xs"
            >
              <Flag className="w-3.5 h-3.5 mr-1" />
              {t('production.flagSubmitBtn')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* DELETE BATCH CONFIRM MODAL */}
      <ConfirmModal
        isOpen={!!deletingBatchId}
        onClose={() => setDeletingBatchId(null)}
        onConfirm={handleDeleteBatch}
        isLoading={isDeleting}
        title={t("production.deleteBatchTitle") || "Delete Production Batch"}
        description={t("production.deleteBatchDesc") || "Are you sure you want to delete this production batch? This action cannot be undone."}
        confirmText={t("common.delete") || "Delete"}
        variant="danger"
      />

    </DashboardLayout>
  );
}