import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowLeft,
  Bold,
  CalendarClock,
  Cpu,
  GripVertical,
  Italic,
  List,
  LoaderCircle,
  Monitor,
  Plus,
  RefreshCw,
  Save,
  Search,
  Timer,
  Trash2,
  Type,
  X,
} from "lucide-react";
import type { Language } from "../../utils/translations";
import { useSystemTitle } from "../../utils/brand";
import { getDeviceModel, type DeviceCaps, type ExternalDevice } from "../../utils/deviceCatalog";
import { matchesSearch } from "../../utils/searchText";
import {
  createDefaultWidget,
  findFirstOpenSlot,
  getTrmnlGridSpec,
  moveWidgetToCell,
  normalizeTrmnlConfig,
  resizeWidget,
  resolveTrmnlDeadlines,
  widgetAtCell,
  type DeviceScreen,
  type TrmnlBarPosition,
  type TrmnlDashboardConfig,
  type TrmnlDeadlineWidgetSettings,
  type TrmnlProjectsDeadlinesData,
  type TrmnlRoomWidgetSettings,
  type TrmnlScheduleRule,
  type TrmnlTextWidgetSettings,
  type TrmnlWidget,
  type TrmnlWidgetType,
} from "../../utils/trmnlLayout";
import { renderTrmnlHtml, type TrmnlRoomsTodayData } from "../../utils/trmnlRenderer";
import { CustomSelect, type DropdownOption } from "../ui/CustomSelect";
import { useConfirmDialog } from "../ui/ConfirmDialog";

/** Scaled 1:1 monochrome HTML / Device PNG preview frame shared by Screen Editor and Device View. */
export const TrmnlPreviewFrame: React.FC<{
  modelKey: string;
  config: TrmnlDashboardConfig;
  systemName: string;
  deviceName: string;
  roomsData: TrmnlRoomsTodayData | null;
  projectsData?: TrmnlProjectsDeadlinesData | null;
  lang: Language;
}> = ({ modelKey, config, systemName, deviceName, roomsData, projectsData, lang }) => {
  const t = (en: string, sk: string, hu: string) => (lang === "sk" ? sk : lang === "hu" ? hu : en);
  const spec = getTrmnlGridSpec(modelKey);
  const hostRef = useRef<HTMLDivElement>(null);
  const [hostWidth, setHostWidth] = useState(720);
  const [mode, setMode] = useState<"html" | "png">("html");
  const [pngUrl, setPngUrl] = useState<string | null>(null);
  const [pngBytes, setPngBytes] = useState<number>(0);
  const [pngLoading, setPngLoading] = useState(false);
  const [pngError, setPngError] = useState<string | null>(null);
  const [pngNonce, setPngNonce] = useState(0);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      if (w > 0) setHostWidth(w);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (mode !== "png") return;
    let cancelled = false;
    let createdUrl: string | null = null;
    setPngLoading(true);
    setPngError(null);
    fetch("api/devices.php", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "preview_png",
        modelKey,
        deviceName,
        layout: config,
        lang,
      }),
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        if (cancelled) return;
        createdUrl = URL.createObjectURL(blob);
        setPngBytes(blob.size);
        setPngUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return createdUrl;
        });
      })
      .catch((err: unknown) => {
        if (!cancelled) setPngError(err instanceof Error ? err.message : "Failed");
      })
      .finally(() => {
        if (!cancelled) setPngLoading(false);
      });
    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [mode, modelKey, deviceName, config, lang, pngNonce]);

  const availableWidth = Math.max(200, hostWidth - 28);
  const scale = Math.min(1, availableWidth / spec.width);
  const scaledWidth = Math.round(spec.width * scale);
  const scaledHeight = Math.max(120, Math.round(spec.height * scale));
  const html = useMemo(
    () =>
      renderTrmnlHtml({
        modelKey,
        config,
        systemName,
        deviceName,
        roomsData,
        projectsData,
        lang,
      }),
    [modelKey, config, systemName, deviceName, roomsData, projectsData, lang]
  );

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-micro text-gray-500">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-gray-700">1:1 {spec.label}</span>
          <span>· {Math.round(scale * 100)}%</span>
          {mode === "png" && pngBytes > 0 && (
            <span className="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-gray-700">
              {(pngBytes / 1024).toFixed(1)} KB
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {mode === "png" && (
            <button
              type="button"
              onClick={() => setPngNonce((n) => n + 1)}
              title={t("Refresh PNG", "Obnoviť PNG", "PNG frissítése")}
              className="p-1 rounded border border-gray-200 bg-white hover:bg-gray-50 text-gray-600 cursor-pointer"
            >
              <RefreshCw className={`size-3 ${pngLoading ? "animate-spin" : ""}`} />
            </button>
          )}
          <div className="inline-flex rounded border border-gray-300 bg-gray-50 p-0.5" role="group">
            <button
              type="button"
              onClick={() => setMode("html")}
              className={`px-2 py-0.5 rounded text-micro font-semibold cursor-pointer ${
                mode === "html" ? "bg-entity-solid text-white" : "text-gray-600 hover:text-gray-900"
              }`}
              data-testid="preview-mode-html"
            >
              HTML
            </button>
            <button
              type="button"
              onClick={() => setMode("png")}
              className={`px-2 py-0.5 rounded text-micro font-semibold cursor-pointer ${
                mode === "png" ? "bg-entity-solid text-white" : "text-gray-600 hover:text-gray-900"
              }`}
              data-testid="preview-mode-png"
            >
              {t("Device PNG", "PNG zariadenia", "Eszköz PNG")}
            </button>
          </div>
        </div>
      </div>
      <div ref={hostRef} className="w-full flex justify-center">
        <div className="rounded-lg border-2 border-gray-900 bg-gray-900 p-2 sm:p-3 shadow-sm max-w-full">
          <div
            className="overflow-hidden rounded-sm bg-white relative"
            style={{ width: scaledWidth, height: scaledHeight }}
          >
            {mode === "html" ? (
              <iframe
                title="TRMNL 1:1 Preview"
                srcDoc={html}
                sandbox=""
                style={{
                  width: spec.width,
                  height: spec.height,
                  transform: `scale(${scale})`,
                  transformOrigin: "top left",
                  border: 0,
                  display: "block",
                }}
                data-testid="trmnl-preview-iframe"
              />
            ) : pngError ? (
              <div className="flex h-full items-center justify-center p-4 text-caption text-rose-700">
                {pngError}
              </div>
            ) : pngUrl ? (
              <img
                src={pngUrl}
                alt="TRMNL Device PNG Preview"
                className="w-full h-full object-contain block"
                data-testid="trmnl-preview-png"
              />
            ) : (
              <div className="flex h-full items-center justify-center text-gray-500">
                <LoaderCircle className="size-5 animate-spin" />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

const REFRESH_INTERVAL_OPTIONS: Array<{ seconds: number; en: string; sk: string; hu: string }> = [
  { seconds: 60, en: "1 min", sk: "1 min", hu: "1 perc" },
  { seconds: 300, en: "5 min", sk: "5 min", hu: "5 perc" },
  { seconds: 900, en: "15 min", sk: "15 min", hu: "15 perc" },
  { seconds: 1800, en: "30 min", sk: "30 min", hu: "30 perc" },
  { seconds: 3600, en: "1 hour", sk: "1 hodina", hu: "1 óra" },
  { seconds: 7200, en: "2 hours", sk: "2 hodiny", hu: "2 óra" },
  { seconds: 14400, en: "4 hours", sk: "4 hodiny", hu: "4 óra" },
  { seconds: 21600, en: "6 hours", sk: "6 hodín", hu: "6 óra" },
  { seconds: 43200, en: "12 hours", sk: "12 hodín", hu: "12 óra" },
];

const minToTimeStr = (min: number): string => {
  const m = Math.max(0, Math.min(1439, min));
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

const timeStrToMin = (str: string, fallback: number): number => {
  const m = /^(\d{2}):(\d{2})$/.exec(str);
  if (!m) return fallback;
  const mins = Number(m[1]) * 60 + Number(m[2]);
  return mins === 0 ? 0 : Math.min(1439, mins);
};

export interface TrmnlScreenEditorProps {
  screenId: string;
  initialScreen?: DeviceScreen | null;
  allScreens: DeviceScreen[];
  allDevices: ExternalDevice[];
  caps: DeviceCaps;
  lang: Language;
  onBack: () => void;
  onUpdated: (screen: DeviceScreen) => void;
  onDeleted: (screenId: string) => void;
  onOpenDevice: (deviceId: string) => void;
  onRequest: <T>(method: "GET" | "POST", url: string, body?: unknown) => Promise<T>;
  errorText: (code: string) => string;
}

type DragPayload =
  | { kind: "new"; widgetType: TrmnlWidgetType }
  | { kind: "move"; widgetId: string };

export const TrmnlScreenEditor: React.FC<TrmnlScreenEditorProps> = ({
  screenId,
  initialScreen,
  allScreens,
  allDevices,
  caps,
  lang,
  onBack,
  onUpdated,
  onDeleted,
  onOpenDevice,
  onRequest,
  errorText,
}) => {
  const t = (en: string, sk: string, hu: string) => (lang === "sk" ? sk : lang === "hu" ? hu : en);
  const fallbackSystemTitle = useSystemTitle();
  const [confirm, confirmDialog] = useConfirmDialog();

  const [screen, setScreen] = useState<DeviceScreen | null>(initialScreen ?? null);
  const [loading, setLoading] = useState(!initialScreen);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [name, setName] = useState(initialScreen?.name ?? "");
  const [config, setConfig] = useState<TrmnlDashboardConfig>(() =>
    normalizeTrmnlConfig(initialScreen?.layout, initialScreen?.modelKey)
  );
  const [selectedWidgetId, setSelectedWidgetId] = useState<string | null>(
    () => normalizeTrmnlConfig(initialScreen?.layout, initialScreen?.modelKey).widgets[0]?.id ?? null
  );
  const [roomsData, setRoomsData] = useState<TrmnlRoomsTodayData | null>(null);
  const [projectsData, setProjectsData] = useState<TrmnlProjectsDeadlinesData | null>(null);
  const [projectSearch, setProjectSearch] = useState("");
  const [previewDeviceId, setPreviewDeviceId] = useState<string>("");
  const [dragPayload, setDragPayload] = useState<DragPayload | null>(null);
  const [dropCellKey, setDropCellKey] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const bodyTextareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    let alive = true;
    onRequest<TrmnlRoomsTodayData>("GET", "api/devices.php?action=rooms_today")
      .then((res) => {
        if (alive) setRoomsData(res);
      })
      .catch(() => {});
    onRequest<TrmnlProjectsDeadlinesData>("GET", "api/devices.php?action=projects_deadlines")
      .then((res) => {
        if (alive) setProjectsData(res);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (initialScreen && initialScreen.id === screenId) {
      setScreen(initialScreen);
      setName(initialScreen.name);
      const norm = normalizeTrmnlConfig(initialScreen.layout, initialScreen.modelKey);
      setConfig(norm);
      setSelectedWidgetId((prev) => (norm.widgets.some((w) => w.id === prev) ? prev : norm.widgets[0]?.id ?? null));
      setLoading(false);
      setLoadError(null);
      return;
    }
    let alive = true;
    setLoading(true);
    setLoadError(null);
    onRequest<{ screen: DeviceScreen }>("GET", `api/devices.php?action=get_screen&id=${encodeURIComponent(screenId)}`)
      .then((res) => {
        if (!alive) return;
        setScreen(res.screen);
        setName(res.screen.name);
        const norm = normalizeTrmnlConfig(res.screen.layout, res.screen.modelKey);
        setConfig(norm);
        setSelectedWidgetId(norm.widgets[0]?.id ?? null);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setLoadError(errorText(err instanceof Error ? err.message : "error"));
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [screenId, initialScreen]); // eslint-disable-line react-hooks/exhaustive-deps

  const assignedDevices = useMemo(
    () => allDevices.filter((d) => d.screenId === screenId),
    [allDevices, screenId]
  );

  useEffect(() => {
    if (assignedDevices.length > 0 && !assignedDevices.some((d) => d.id === previewDeviceId)) {
      setPreviewDeviceId(assignedDevices[0].id);
    }
  }, [assignedDevices, previewDeviceId]);

  if (loading) {
    return (
      <div className="flex items-center justify-center p-12 text-gray-500">
        <LoaderCircle className="size-5 animate-spin" />
      </div>
    );
  }

  if (loadError || !screen) {
    return (
      <div className="p-6 space-y-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-caption font-semibold text-entity-text hover:underline cursor-pointer"
        >
          <ArrowLeft className="size-4" />
          <span>{t("Back to Screens", "Späť na Obrazovky", "Vissza a képernyőkhöz")}</span>
        </button>
        <div className="rounded-lg border border-rose-200 bg-rose-50 p-5 text-caption text-rose-700">
          {loadError || errorText("not_found")}
        </div>
      </div>
    );
  }

  const gridSpec = getTrmnlGridSpec(screen.modelKey);
  const modelSpec = getDeviceModel(screen.modelKey);
  const savedNorm = normalizeTrmnlConfig(screen.layout, screen.modelKey);
  const dirty = name.trim() !== screen.name || JSON.stringify(config) !== JSON.stringify(savedNorm);

  const selectedWidget = config.widgets.find((w) => w.id === selectedWidgetId) ?? null;
  const previewDevice = assignedDevices.find((d) => d.id === previewDeviceId) ?? null;
  const previewDeviceName = previewDevice?.name || t("Preview Device", "Náhľad zariadenia", "Előnézeti eszköz");
  const systemName = roomsData?.systemName || fallbackSystemTitle;

  const setBarPosition = (position: TrmnlBarPosition) => {
    if (!caps.edit) return;
    setConfig((prev) => ({ ...prev, bar: { position } }));
  };

  const addWidgetAt = (type: TrmnlWidgetType, targetRow?: number, targetCol?: number) => {
    if (!caps.edit) return;
    const defaultRoomId = roomsData?.rooms[0]?.id ?? "";
    setConfig((prev) => {
      const slot =
        targetRow !== undefined && targetCol !== undefined && !widgetAtCell(prev.widgets, targetRow, targetCol)
          ? { row: targetRow, col: targetCol }
          : findFirstOpenSlot(prev.widgets, gridSpec);
      if (!slot) {
        (window as any).showToast?.(
          t("No free sector left. Resize or remove a widget first.", "Žiadny voľný sektor. Zmeňte šírku alebo odstráňte widget.", "Nincs szabad szektor. Méretezzen át vagy távolítson el egy widgetet.")
        );
        return prev;
      }
      const nextWidget = createDefaultWidget(type, slot.row, slot.col, defaultRoomId);
      setSelectedWidgetId(nextWidget.id);
      return { ...prev, widgets: [...prev.widgets, nextWidget] };
    });
  };

  const handleCellDrop = (row: number, col: number) => {
    setDropCellKey(null);
    if (!caps.edit || !dragPayload) return;
    if (dragPayload.kind === "new") {
      addWidgetAt(dragPayload.widgetType, row, col);
    } else {
      setConfig((prev) => {
        const moved = moveWidgetToCell(prev.widgets, dragPayload.widgetId, row, col, gridSpec);
        return moved ? { ...prev, widgets: moved } : prev;
      });
    }
    setDragPayload(null);
  };

  const handleResize = (widget: TrmnlWidget, colSpan: 1 | 2 | 3, rowSpan: 1 | 2) => {
    if (!caps.edit) return;
    setConfig((prev) => {
      const next = resizeWidget(prev.widgets, widget.id, colSpan, rowSpan, gridSpec);
      if (!next) {
        (window as any).showToast?.(
          t("Not enough free space in adjacent sectors.", "V susedných sektoroch nie je dosť voľného miesta.", "Nincs elég szabad hely a szomszédos szektorokban.")
        );
        return prev;
      }
      return { ...prev, widgets: next };
    });
  };

  const handleRemoveWidget = (widgetId: string) => {
    if (!caps.edit) return;
    setConfig((prev) => {
      const widgets = prev.widgets.filter((w) => w.id !== widgetId);
      if (selectedWidgetId === widgetId) setSelectedWidgetId(widgets[0]?.id ?? null);
      return { ...prev, widgets };
    });
  };

  const updateSelectedSettings = (
    patch:
      | Partial<TrmnlRoomWidgetSettings>
      | Partial<TrmnlTextWidgetSettings>
      | Partial<TrmnlDeadlineWidgetSettings>
  ) => {
    if (!caps.edit || !selectedWidget) return;
    setConfig((prev) => ({
      ...prev,
      widgets: prev.widgets.map((w) =>
        w.id === selectedWidget.id ? { ...w, settings: { ...w.settings, ...patch } as any } : w
      ),
    }));
  };

  const toggleDeadlineFilterValue = (
    key: "projectIds" | "projectTypeIds" | "divisions" | "statuses" | "managerIds" | "employeeIds",
    value: string
  ) => {
    if (!selectedWidget || selectedWidget.type !== "project_deadlines") return;
    const cur = (selectedWidget.settings as TrmnlDeadlineWidgetSettings)[key];
    const next = cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value];
    updateSelectedSettings({ [key]: next });
  };

  const applyTextFormat = (kind: "bold" | "italic" | "bullet") => {
    if (!selectedWidget || selectedWidget.type !== "text") return;
    const settings = selectedWidget.settings as TrmnlTextWidgetSettings;
    const el = bodyTextareaRef.current;
    const body = settings.body;
    const start = el?.selectionStart ?? body.length;
    const end = el?.selectionEnd ?? body.length;
    const selected = body.slice(start, end);

    let nextBody = body;
    if (kind === "bold") {
      const inner = selected || t("bold text", "tučný text", "félkövér szöveg");
      nextBody = `${body.slice(0, start)}**${inner}**${body.slice(end)}`;
    } else if (kind === "italic") {
      const inner = selected || t("italic text", "kurzíva", "dőlt szöveg");
      nextBody = `${body.slice(0, start)}*${inner}*${body.slice(end)}`;
    } else {
      const prefix = start > 0 && body[start - 1] !== "\n" ? "\n- " : "- ";
      const inner = selected || t("List item", "Položka zoznamu", "Listaelem");
      nextBody = `${body.slice(0, start)}${prefix}${inner}${body.slice(end)}`;
    }
    updateSelectedSettings({ body: nextBody });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!caps.edit || saving) return;
    if (!name.trim()) {
      setFormError(errorText("name_required"));
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const res = await onRequest<{ screen: DeviceScreen }>("POST", "api/devices.php", {
        action: "update_screen",
        id: screen.id,
        name: name.trim(),
        layout: config,
      });
      setScreen(res.screen);
      setName(res.screen.name);
      setConfig(normalizeTrmnlConfig(res.screen.layout, res.screen.modelKey));
      onUpdated(res.screen);
      (window as any).showToast?.(t("Screen saved", "Obrazovka uložená", "Képernyő mentve"));
    } catch (err: unknown) {
      setFormError(errorText(err instanceof Error ? err.message : "server_error"));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!caps.delete || deleting) return;
    const ok = await confirm({
      title: t("Delete screen?", "Odstrániť obrazovku?", "Törli a képernyőt?"),
      message:
        assignedDevices.length > 0
          ? t(
              `Remove "${screen.name}"? ${assignedDevices.length} assigned device(s) will be unassigned (not deleted).`,
              `Odstrániť „${screen.name}“? ${assignedDevices.length} priradené zariadenia zostanú bez obrazovky (nezmažú sa).`,
              `Eltávolítja a(z) „${screen.name}” képernyőt? ${assignedDevices.length} hozzárendelt eszköz leválasztásra kerül (nem törlődik).`
            )
          : t(
              `Remove "${screen.name}"? It will be kept in the recycle bin for 30 days.`,
              `Odstrániť „${screen.name}“? Obrazovka zostane v koši 30 dní.`,
              `Eltávolítja a(z) „${screen.name}” képernyőt? 30 napig a lomtárban marad.`
            ),
      confirmLabel: t("Delete", "Odstrániť", "Törlés"),
      cancelLabel: t("Cancel", "Zrušiť", "Mégse"),
      danger: true,
    });
    if (!ok) return;
    setDeleting(true);
    try {
      await onRequest("POST", "api/devices.php", { action: "delete_screen", id: screen.id });
      (window as any).showToast?.(t("Screen deleted", "Obrazovka odstránená", "Képernyő törölve"));
      onDeleted(screen.id);
    } catch (err: unknown) {
      setFormError(errorText(err instanceof Error ? err.message : "server_error"));
      setDeleting(false);
    }
  };

  const roomOptions: DropdownOption[] = (roomsData?.rooms ?? []).map((r) => ({
    value: r.id,
    label: r.name,
  }));

  const previewDeviceOptions: DropdownOption[] = [
    { value: "", label: t("Preview Device (default)", "Náhľad zariadenia (predvolené)", "Előnézeti eszköz (alapértelmezett)") },
    ...assignedDevices.map((d) => ({ value: d.id, label: d.name })),
  ];

  const schedule = config.schedule ?? { defaultRefreshSeconds: 900, rules: [] };
  const refreshOptions: DropdownOption[] = REFRESH_INTERVAL_OPTIONS.map((opt) => ({
    value: String(opt.seconds),
    label: t(opt.en, opt.sk, opt.hu),
  }));
  const altScreenOptions: DropdownOption[] = [
    { value: "", label: t("Keep this screen", "Ponechať túto obrazovku", "Jelenlegi képernyő megtartása") },
    ...allScreens
      .filter((s) => s.modelKey === screen.modelKey && s.id !== screen.id)
      .map((s) => ({ value: s.id, label: s.name })),
  ];
  const dayLabels = [
    { id: 1, label: t("Mon", "Po", "Hé") },
    { id: 2, label: t("Tue", "Ut", "Ke") },
    { id: 3, label: t("Wed", "St", "Sze") },
    { id: 4, label: t("Thu", "Št", "Cs") },
    { id: 5, label: t("Fri", "Pi", "Pé") },
    { id: 6, label: t("Sat", "So", "Szo") },
    { id: 7, label: t("Sun", "Ne", "Va") },
  ];

  const setDefaultRefresh = (seconds: number) => {
    if (!caps.edit) return;
    setConfig((prev) => ({
      ...prev,
      schedule: { ...(prev.schedule ?? { defaultRefreshSeconds: 900, rules: [] }), defaultRefreshSeconds: seconds },
    }));
  };

  const addScheduleRule = () => {
    if (!caps.edit) return;
    const rule: TrmnlScheduleRule = {
      id: `rule-${Date.now().toString(36)}`,
      label: t("Work hours", "Pracovný čas", "Munkaidő"),
      days: [1, 2, 3, 4, 5],
      fromMinute: 480,
      toMinute: 1080,
      refreshSeconds: 300,
      screenId: null,
    };
    setConfig((prev) => {
      const cur = prev.schedule ?? { defaultRefreshSeconds: 900, rules: [] };
      return { ...prev, schedule: { ...cur, rules: [...cur.rules, rule] } };
    });
  };

  const updateScheduleRule = (ruleId: string, patch: Partial<TrmnlScheduleRule>) => {
    if (!caps.edit) return;
    setConfig((prev) => {
      const cur = prev.schedule ?? { defaultRefreshSeconds: 900, rules: [] };
      return {
        ...prev,
        schedule: { ...cur, rules: cur.rules.map((r) => (r.id === ruleId ? { ...r, ...patch } : r)) },
      };
    });
  };

  const removeScheduleRule = (ruleId: string) => {
    if (!caps.edit) return;
    setConfig((prev) => {
      const cur = prev.schedule ?? { defaultRefreshSeconds: 900, rules: [] };
      return { ...prev, schedule: { ...cur, rules: cur.rules.filter((r) => r.id !== ruleId) } };
    });
  };

  // Build ordered sector cells for rendering CSS grid slots + placed widgets
  const occupiedKeys = new Set<string>();
  for (const w of config.widgets) {
    for (let r = w.row; r < w.row + w.rowSpan; r++) {
      for (let c = w.col; c < w.col + w.colSpan; c++) {
        occupiedKeys.add(`${r}:${c}`);
      }
    }
  }
  const emptyCells: Array<{ row: number; col: number }> = [];
  for (let r = 0; r < gridSpec.rows; r++) {
    for (let c = 0; c < gridSpec.cols; c++) {
      if (!occupiedKeys.has(`${r}:${c}`)) emptyCells.push({ row: r, col: c });
    }
  }

  return (
    <div className="p-4 sm:p-6 space-y-5" data-testid="trmnl-screen-editor">
      {confirmDialog}

      {/* Top Navigation & Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-caption font-semibold text-entity-text hover:underline cursor-pointer"
          data-testid="screen-back-button"
        >
          <ArrowLeft className="size-4" />
          <span>{t("Screens", "Obrazovky", "Képernyők")}</span>
        </button>

        {caps.delete && (
          <button
            type="button"
            onClick={handleDelete}
            disabled={deleting}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-rose-200 bg-white hover:bg-rose-50 text-caption font-semibold text-rose-700 transition-colors disabled:opacity-50 cursor-pointer"
            data-testid="screen-delete-button"
          >
            <Trash2 className="size-3.5" />
            <span>{t("Delete screen", "Odstrániť obrazovku", "Képernyő törlése")}</span>
          </button>
        )}
      </div>

      {/* Screen Identity & Bar Controls */}
      <form onSubmit={handleSave} className="rounded-lg border border-gray-200 bg-white p-4 sm:p-5 shadow-2xs space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex-1 min-w-60 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <label className="type-label text-gray-700">
                {t("Screen name", "Názov obrazovky", "Képernyő neve")}
              </label>
              <span className="inline-flex items-center rounded-md bg-entity-subtle border border-entity-border px-2 py-0.5 text-micro font-semibold text-entity-text">
                {modelSpec?.modelName ?? screen.modelName} · {gridSpec.width}×{gridSpec.height}
              </span>
            </div>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={!caps.edit}
              maxLength={160}
              required
              className="w-full h-9 px-3 rounded-md border border-gray-300 bg-white text-ui text-gray-900 focus:outline-none focus:border-entity-solid focus:ring-2 focus:ring-entity-ring disabled:bg-gray-50"
              data-testid="screen-name-input"
            />
          </div>

          <div className="space-y-1.5">
            <span className="block type-label text-gray-700">
              {t("Localization bar", "Lokalizačná lišta", "Helymeghatározó sáv")}
            </span>
            <div className="inline-flex rounded-md border border-gray-300 bg-gray-50 p-0.5" role="group">
              {(
                [
                  { id: "top", label: t("Top", "Hore", "Fent") },
                  { id: "bottom", label: t("Bottom", "Dole", "Lent") },
                  { id: "disabled", label: t("Off", "Vypnutá", "Ki") },
                ] as const
              ).map((opt) => {
                const active = config.bar.position === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={!caps.edit}
                    onClick={() => setBarPosition(opt.id)}
                    className={`px-3 py-1 rounded text-caption font-semibold transition-colors cursor-pointer ${
                      active ? "bg-entity-solid text-white shadow-2xs" : "text-gray-600 hover:text-gray-900"
                    }`}
                    data-testid={`bar-pos-${opt.id}`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {caps.edit && (
            <button
              type="submit"
              disabled={!dirty || saving}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md bg-entity-solid hover:bg-entity-solid-hover text-white text-caption font-semibold shadow-2xs transition-colors disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              data-testid="screen-save-button"
            >
              {saving ? <LoaderCircle className="size-4 animate-spin" /> : <Save className="size-4" />}
              <span>{t("Save screen", "Uložiť obrazovku", "Képernyő mentése")}</span>
            </button>
          )}
        </div>

        {formError && (
          <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-caption text-rose-700">
            {formError}
          </div>
        )}

        {/* Assigned Devices Strip */}
        <div className="pt-3 border-t border-gray-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-caption font-medium text-gray-500">
              {t("Assigned devices:", "Priradené zariadenia:", "Hozzárendelt eszközök:")}
            </span>
            {assignedDevices.length === 0 ? (
              <span className="text-caption text-gray-400">
                {t("None yet — assign from a device's edit page", "Zatiaľ žiadne — priraďte na karte zariadenia", "Még nincs — rendelje hozzá az eszköz oldalán")}
              </span>
            ) : (
              assignedDevices.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => onOpenDevice(d.id)}
                  className="inline-flex items-center gap-1 rounded-md border border-gray-200 bg-gray-50 hover:border-entity-border hover:bg-entity-subtle px-2 py-0.5 text-caption font-medium text-gray-800 cursor-pointer"
                >
                  <Monitor className="size-3 text-entity-text" />
                  <span>{d.name}</span>
                </button>
              ))
            )}
          </div>

          {assignedDevices.length > 0 && (
            <div className="flex items-center gap-2">
              <span className="text-caption text-gray-500 shrink-0">
                {t("Preview as:", "Náhľad pre:", "Előnézet:")}
              </span>
              <div className="w-48">
                <CustomSelect
                  size="sm"
                  value={previewDeviceId}
                  onChange={setPreviewDeviceId}
                  options={previewDeviceOptions}
                />
              </div>
            </div>
          )}
        </div>
      </form>

      {/* Main Editor Grid: 1:1 Preview + Refresh Schedule on left, Sector Layout above Widget Settings on right */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-6 space-y-5">
          {/* 1:1 Monochrome HTML Preview */}
          <section className="rounded-lg border border-gray-200 bg-white p-4 shadow-2xs space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="type-title text-gray-900">
                {t("1:1 Screen Preview", "1:1 náhľad obrazovky", "1:1 képernyő-előnézet")}
              </h2>
              <span className="text-micro text-gray-500">
                {t("Rendered HTML for device bitmap", "HTML náhľad pre bitmapu zariadenia", "Eszköz-bitképre renderelt HTML")}
              </span>
            </div>
            <TrmnlPreviewFrame
              modelKey={screen.modelKey}
              config={config}
              systemName={systemName}
              deviceName={previewDeviceName}
              roomsData={roomsData}
              projectsData={projectsData}
              lang={lang}
            />
          </section>

          <section className="rounded-lg border border-gray-200 bg-white p-4 sm:p-5 shadow-2xs space-y-4" data-testid="screen-schedule-card">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-3">
              <div>
                <h2 className="type-title text-gray-900">
                  {t("Refresh Schedule", "Plán obnovovania", "Frissítési ütemterv")}
                </h2>
                <p className="text-caption text-gray-500">
                  {t(
                    "Override refresh interval or switch to another screen by time & day.",
                    "Zmeňte interval obnovovania alebo prepnite na inú obrazovku podľa času a dňa.",
                    "Módosítsa a frissítési időközt vagy váltson másik képernyőre idő és nap szerint."
                  )}
                </p>
              </div>
              {caps.edit && (
                <button
                  type="button"
                  onClick={addScheduleRule}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-entity-border bg-entity-subtle hover:bg-entity-muted text-caption font-semibold text-entity-text cursor-pointer"
                  data-testid="add-schedule-rule-button"
                >
                  <Plus className="size-3.5" />
                  <span>{t("Add rule", "Pridať pravidlo", "Szabály hozzáadása")}</span>
                </button>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="block type-label text-gray-700">
                {t("Default refresh interval", "Predvolený interval obnovovania", "Alapértelmezett frissítési időköz")}
              </label>
              <CustomSelect
                value={String(schedule.defaultRefreshSeconds)}
                onChange={(v) => setDefaultRefresh(Number(v) || 900)}
                options={refreshOptions}
                disabled={!caps.edit}
              />
            </div>

            {schedule.rules.length > 0 && (
              <div className="space-y-3">
                {schedule.rules.map((rule) => (
                  <div
                    key={rule.id}
                    className="rounded-md border border-gray-200 bg-gray-50/70 p-3 space-y-2.5"
                    data-testid={`schedule-rule-${rule.id}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <input
                        type="text"
                        value={rule.label}
                        onChange={(e) => updateScheduleRule(rule.id, { label: e.target.value })}
                        disabled={!caps.edit}
                        maxLength={80}
                        placeholder={t("Rule label", "Názov pravidla", "Szabály neve")}
                        className="flex-1 h-8 px-2.5 rounded-md border border-gray-300 bg-white text-caption font-semibold text-gray-900 focus:outline-none focus:border-entity-solid"
                      />
                      {caps.edit && (
                        <button
                          type="button"
                          onClick={() => removeScheduleRule(rule.id)}
                          className="p-1 rounded text-gray-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1">
                      {dayLabels.map((d) => {
                        const on = rule.days.includes(d.id);
                        return (
                          <button
                            key={d.id}
                            type="button"
                            disabled={!caps.edit}
                            onClick={() => {
                              const nextDays = on
                                ? rule.days.filter((x) => x !== d.id)
                                : [...rule.days, d.id].sort((a, b) => a - b);
                              updateScheduleRule(rule.id, { days: nextDays });
                            }}
                            className={`px-2 py-0.5 rounded text-micro font-semibold border cursor-pointer ${
                              on
                                ? "bg-entity-solid text-white border-entity-solid"
                                : "bg-white text-gray-600 border-gray-300 hover:bg-gray-100"
                            }`}
                          >
                            {d.label}
                          </button>
                        );
                      })}
                      {caps.edit && (
                        <>
                          <button
                            type="button"
                            onClick={() => updateScheduleRule(rule.id, { days: [1, 2, 3, 4, 5] })}
                            className="ml-1 px-1.5 py-0.5 rounded text-micro text-entity-text hover:underline cursor-pointer"
                          >
                            {t("Mon–Fri", "Po–Pi", "Hé–Pé")}
                          </button>
                          <button
                            type="button"
                            onClick={() => updateScheduleRule(rule.id, { days: [6, 7] })}
                            className="px-1.5 py-0.5 rounded text-micro text-entity-text hover:underline cursor-pointer"
                          >
                            {t("Weekend", "Víkend", "Hétvége")}
                          </button>
                        </>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <label className="space-y-1">
                        <span className="block text-micro text-gray-500">{t("From", "Od", "Mikortól")}</span>
                        <input
                          type="time"
                          value={minToTimeStr(rule.fromMinute)}
                          onChange={(e) => updateScheduleRule(rule.id, { fromMinute: timeStrToMin(e.target.value, rule.fromMinute) })}
                          disabled={!caps.edit}
                          className="w-full h-8 px-2 rounded-md border border-gray-300 bg-white text-caption text-gray-900"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="block text-micro text-gray-500">{t("To", "Do", "Meddig")}</span>
                        <input
                          type="time"
                          value={rule.toMinute >= 1440 ? "23:59" : minToTimeStr(rule.toMinute)}
                          onChange={(e) => {
                            const val = e.target.value === "23:59" ? 1440 : timeStrToMin(e.target.value, rule.toMinute);
                            updateScheduleRule(rule.id, { toMinute: val });
                          }}
                          disabled={!caps.edit}
                          className="w-full h-8 px-2 rounded-md border border-gray-300 bg-white text-caption text-gray-900"
                        />
                      </label>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <span className="block text-micro text-gray-500">{t("Refresh every", "Interval", "Frissítés")}</span>
                        <CustomSelect
                          size="sm"
                          value={String(rule.refreshSeconds)}
                          onChange={(v) => updateScheduleRule(rule.id, { refreshSeconds: Number(v) || 900 })}
                          options={refreshOptions}
                          disabled={!caps.edit}
                        />
                      </div>
                      <div className="space-y-1">
                        <span className="block text-micro text-gray-500">{t("Screen to show", "Zobraziť obrazovku", "Megjelenített képernyő")}</span>
                        <CustomSelect
                          size="sm"
                          value={rule.screenId ?? ""}
                          onChange={(v) => updateScheduleRule(rule.id, { screenId: v || null })}
                          options={altScreenOptions}
                          disabled={!caps.edit}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right Column: Interactive Sector Layout above Selected Widget Settings Inspector */}
        <div className="xl:col-span-6 space-y-5">
          {/* Interactive Sector Canvas + Palette */}
          <section className="rounded-lg border border-gray-200 bg-white p-4 shadow-2xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="type-title text-gray-900">
                  {t("Sector Layout", "Rozloženie sektorov", "Szektor elrendezés")}
                </h2>
                <p className="text-caption text-gray-500">
                  {gridSpec.rows === 1
                    ? t("Drag widgets into the 3 sectors and set 1/3, 2/3 or full width.", "Potiahnite widgety do 3 sektorov a nastavte šírku 1/3, 2/3 alebo celú.", "Húzza a widgeteket a 3 szektorba (1/3, 2/3 vagy teljes szélesség).")
                    : t("Drag widgets across the 2×3 sector grid and adjust width or row height.", "Potiahnite widgety do mriežky 2×3 sektorov a upravte šírku alebo výšku.", "Húzza a widgeteket a 2×3 szektorrácsba és állítsa a szélességet vagy magasságot.")}
                </p>
              </div>
            </div>

            {/* Draggable Widget Palette */}
            {caps.edit && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-caption font-medium text-gray-500 mr-1">
                  {t("Widgets:", "Widgety:", "Widgetek:")}
                </span>
                {(
                  [
                    {
                      type: "meeting_room_occupancy" as const,
                      icon: CalendarClock,
                      label: t("Room occupancy", "Obsadenosť zasadačky", "Tárgyaló foglaltság"),
                    },
                    {
                      type: "project_deadlines" as const,
                      icon: Timer,
                      label: t("Deadlines", "Termíny", "Határidők"),
                    },
                    {
                      type: "text" as const,
                      icon: Type,
                      label: t("Text", "Text", "Szöveg"),
                    },
                  ] as const
                ).map((item) => {
                  const Icon = item.icon;
                  return (
                    <div
                      key={item.type}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.effectAllowed = "copy";
                        e.dataTransfer.setData("text/plain", item.type);
                        setDragPayload({ kind: "new", widgetType: item.type });
                      }}
                      onDragEnd={() => {
                        setDragPayload(null);
                        setDropCellKey(null);
                      }}
                      className="inline-flex items-center gap-2 rounded-md border border-gray-300 bg-gray-50 hover:border-entity-border hover:bg-entity-subtle px-2.5 py-1.5 text-caption font-semibold text-gray-800 cursor-grab active:cursor-grabbing select-none"
                      data-testid={`palette-widget-${item.type}`}
                    >
                      <GripVertical className="size-3.5 text-gray-400" />
                      <Icon className="size-3.5 text-entity-text" />
                      <span>{item.label}</span>
                      <button
                        type="button"
                        onClick={() => addWidgetAt(item.type)}
                        title={t("Add to first free sector", "Pridať do prvého voľného sektora", "Hozzáadás az első szabad szektorhoz")}
                        className="ml-1 inline-flex size-5 items-center justify-center rounded bg-white border border-gray-200 hover:bg-entity-solid hover:text-white hover:border-entity-solid text-gray-600 cursor-pointer"
                        data-testid={`add-widget-${item.type}`}
                      >
                        <Plus className="size-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Sector Grid */}
            <div
              className="grid grid-cols-3 gap-2 pt-1"
              style={{ gridTemplateRows: `repeat(${gridSpec.rows}, minmax(108px, auto))` }}
              data-testid="sector-grid"
            >
              {config.widgets.map((w) => {
                const isSelected = w.id === selectedWidgetId;
                const isRoom = w.type === "meeting_room_occupancy";
                const isDeadlines = w.type === "project_deadlines";
                const roomName = isRoom
                  ? roomsData?.rooms.find((r) => r.id === (w.settings as TrmnlRoomWidgetSettings).roomId)?.name
                  : null;
                const deadlineCardLabel = isDeadlines
                  ? (() => {
                      const ds = w.settings as TrmnlDeadlineWidgetSettings;
                      if (ds.mode === "custom") return ds.customLabel.trim() || ds.title.trim() || t("Custom Deadline", "Vlastný termín", "Egyéni határidő");
                      const count = resolveTrmnlDeadlines(ds, projectsData).length;
                      if (ds.selection === "selected" && ds.projectIds.length === 1) {
                        return (
                          projectsData?.projects.find((p) => p.id === ds.projectIds[0])?.name ||
                          t("Project Deadline", "Termín projektu", "Projekt határidő")
                        );
                      }
                      return `${ds.title.trim() || t("Deadlines", "Termíny", "Határidők")} (${count})`;
                    })()
                  : null;
                const textTitle = !isRoom && !isDeadlines ? (w.settings as TrmnlTextWidgetSettings).title.trim() : "";

                return (
                  <div
                    key={w.id}
                    draggable={caps.edit}
                    onClick={() => setSelectedWidgetId(w.id)}
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData("text/plain", w.id);
                      setDragPayload({ kind: "move", widgetId: w.id });
                    }}
                    onDragOver={(e) => {
                      if (!caps.edit) return;
                      e.preventDefault();
                      setDropCellKey(`${w.row}:${w.col}`);
                    }}
                    onDragLeave={() => setDropCellKey((prev) => (prev === `${w.row}:${w.col}` ? null : prev))}
                    onDrop={(e) => {
                      e.preventDefault();
                      handleCellDrop(w.row, w.col);
                    }}
                    onDragEnd={() => {
                      setDragPayload(null);
                      setDropCellKey(null);
                    }}
                    style={{
                      gridColumn: `${w.col + 1} / span ${w.colSpan}`,
                      gridRow: `${w.row + 1} / span ${w.rowSpan}`,
                    }}
                    className={`rounded-lg border p-2.5 flex flex-col justify-between gap-2 transition-all cursor-pointer ${
                      isSelected
                        ? "border-entity-solid bg-entity-subtle/60 ring-2 ring-entity-ring"
                        : "border-gray-300 bg-white hover:border-entity-border"
                    }`}
                    data-testid={`sector-widget-${w.id}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {caps.edit && <GripVertical className="size-3.5 text-gray-400 shrink-0 cursor-grab" />}
                        {isRoom ? (
                          <CalendarClock className="size-4 text-entity-text shrink-0" />
                        ) : isDeadlines ? (
                          <Timer className="size-4 text-entity-text shrink-0" />
                        ) : (
                          <Type className="size-4 text-entity-text shrink-0" />
                        )}
                        <span className="text-caption font-semibold text-gray-900 truncate">
                          {isRoom
                            ? roomName || t("Room Occupancy", "Obsadenosť zasadačky", "Tárgyaló")
                            : isDeadlines
                              ? deadlineCardLabel
                              : textTitle || t("Text Widget", "Textový widget", "Szöveg")}
                        </span>
                      </div>
                      {caps.edit && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemoveWidget(w.id);
                          }}
                          className="p-0.5 rounded text-gray-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                          data-testid={`remove-widget-${w.id}`}
                        >
                          <X className="size-3.5" />
                        </button>
                      )}
                    </div>

                    {caps.edit && (
                      <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t border-gray-200/80">
                        <div className="inline-flex rounded border border-gray-200 bg-white p-0.5">
                          {([1, 2, 3] as const).map((span) => (
                            <button
                              key={span}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleResize(w, span, w.rowSpan);
                              }}
                              className={`px-1.5 py-0.5 rounded text-micro font-semibold cursor-pointer ${
                                w.colSpan === span ? "bg-entity-solid text-white" : "text-gray-600 hover:bg-gray-100"
                              }`}
                              data-testid={`span-col-${w.id}-${span}`}
                            >
                              {span === 3 ? t("Full", "Celá", "Teljes") : `${span}/3`}
                            </button>
                          ))}
                        </div>

                        {gridSpec.rows === 2 && (
                          <div className="inline-flex rounded border border-gray-200 bg-white p-0.5">
                            {([1, 2] as const).map((rSpan) => (
                              <button
                                key={rSpan}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleResize(w, w.colSpan, rSpan);
                                }}
                                className={`px-1.5 py-0.5 rounded text-micro font-semibold cursor-pointer ${
                                  w.rowSpan === rSpan ? "bg-entity-solid text-white" : "text-gray-600 hover:bg-gray-100"
                                }`}
                                data-testid={`span-row-${w.id}-${rSpan}`}
                              >
                                {rSpan}r
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              {emptyCells.map(({ row, col }) => {
                const key = `${row}:${col}`;
                const over = dropCellKey === key;
                return (
                  <div
                    key={key}
                    onDragOver={(e) => {
                      if (!caps.edit) return;
                      e.preventDefault();
                      setDropCellKey(key);
                    }}
                    onDragLeave={() => setDropCellKey((prev) => (prev === key ? null : prev))}
                    onDrop={(e) => {
                      e.preventDefault();
                      handleCellDrop(row, col);
                    }}
                    style={{ gridColumn: col + 1, gridRow: row + 1 }}
                    className={`rounded-lg border-2 border-dashed flex flex-col items-center justify-center p-3 text-center transition-colors ${
                      over ? "border-entity-solid bg-entity-subtle text-entity-text" : "border-gray-200 bg-gray-50/70 text-gray-400"
                    }`}
                    data-testid={`empty-sector-${row}-${col}`}
                  >
                    <span className="text-micro font-semibold">
                      {t(`Sector ${row * 3 + col + 1}`, `Sektor ${row * 3 + col + 1}`, `Szektor ${row * 3 + col + 1}`)}
                    </span>
                    <span className="text-micro">
                      {t("Drop widget here", "Sem potiahnite widget", "Húzza ide a widgetet")}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>

        <aside className="rounded-lg border border-gray-200 bg-white p-4 sm:p-5 shadow-2xs space-y-4" data-testid="widget-inspector">
          <div className="flex items-center justify-between gap-2 border-b border-gray-100 pb-3">
            <h2 className="type-title text-gray-900">
              {t("Widget Settings", "Nastavenia widgetu", "Widget beállítások")}
            </h2>
            {selectedWidget && (
              <span className="inline-flex items-center rounded bg-entity-subtle px-2 py-0.5 text-micro font-semibold text-entity-text">
                {selectedWidget.colSpan === 3 ? "3/3" : `${selectedWidget.colSpan}/3`}
                {gridSpec.rows === 2 ? ` · ${selectedWidget.rowSpan}r` : ""}
              </span>
            )}
          </div>

          {!selectedWidget ? (
            <div className="py-8 text-center space-y-2 text-gray-500">
              <Cpu className="size-6 mx-auto text-gray-300" />
              <p className="type-caption">
                {t(
                  "Add or select a widget in the sector grid to configure it.",
                  "Pridajte alebo vyberte widget v mriežke sektorov pre jeho nastavenie.",
                  "Adjon hozzá vagy válasszon ki egy widgetet a beállításhoz."
                )}
              </p>
            </div>
          ) : selectedWidget.type === "meeting_room_occupancy" ? (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label className="block type-label text-gray-700">
                  {t("Meeting room", "Zasadačka", "Tárgyaló")}
                </label>
                {roomOptions.length === 0 ? (
                  <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-caption text-amber-800">
                    {t(
                      "No active meeting rooms found. Add rooms in Settings → Meeting rooms.",
                      "Nenašli sa žiadne aktívne zasadačky. Pridajte ich v Nastavenia → Zasadačky.",
                      "Nincsenek aktív tárgyalók. Adjon hozzá a Beállítások → Tárgyalók menüben."
                    )}
                  </p>
                ) : (
                  <CustomSelect
                    value={(selectedWidget.settings as TrmnlRoomWidgetSettings).roomId}
                    onChange={(val) => updateSelectedSettings({ roomId: val })}
                    options={roomOptions}
                    placeholder={t("Select a meeting room...", "Vyberte zasadačku...", "Válasszon tárgyalót...")}
                    disabled={!caps.edit}
                  />
                )}
              </div>

              <label className="flex items-center gap-2 text-caption text-gray-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={(selectedWidget.settings as TrmnlRoomWidgetSettings).showRoomName}
                  onChange={(e) => updateSelectedSettings({ showRoomName: e.target.checked })}
                  disabled={!caps.edit}
                  className="rounded border-gray-300 text-entity-solid focus:ring-entity-ring"
                />
                <span>{t("Show room name header", "Zobraziť názov zasadačky", "Tárgyaló nevének megjelenítése")}</span>
              </label>
            </div>
          ) : selectedWidget.type === "project_deadlines" ? (
            (() => {
              const ds = selectedWidget.settings as TrmnlDeadlineWidgetSettings;
              const matchedCount = resolveTrmnlDeadlines(ds, projectsData).length;
              const matchingProjects = (projectsData?.projects ?? []).filter(
                (p) => !projectSearch.trim() || matchesSearch(projectSearch, p.name, p.clientName, p.projectTypeName)
              );
              const filterGroups = [
                {
                  key: "projectTypeIds" as const,
                  label: t("Project types", "Typy projektov", "Projekttípusok"),
                  items: (projectsData?.projectTypes ?? []).map((x) => ({ id: x.id, label: x.name })),
                  selected: ds.projectTypeIds,
                },
                {
                  key: "divisions" as const,
                  label: t("Divisions", "Divízie", "Divíziók"),
                  items: (projectsData?.divisions ?? []).map((d) => ({ id: d, label: d })),
                  selected: ds.divisions,
                },
                {
                  key: "statuses" as const,
                  label: t("Statuses (empty = all open)", "Stavy (prázdne = všetky otvorené)", "Állapotok (üres = nyitottak)"),
                  items: (projectsData?.statuses ?? []).map((s) => ({ id: s.key, label: s.label })),
                  selected: ds.statuses,
                },
                {
                  key: "managerIds" as const,
                  label: t("Project managers", "Projektoví manažéri", "Projektmenedzserek"),
                  items: (projectsData?.users ?? []).map((u) => ({ id: u.id, label: u.name })),
                  selected: ds.managerIds,
                },
                {
                  key: "employeeIds" as const,
                  label: t("Employees", "Zamestnanci", "Munkatársak"),
                  items: (projectsData?.users ?? []).map((u) => ({ id: u.id, label: u.name })),
                  selected: ds.employeeIds,
                },
              ];

              return (
                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <span className="block type-label text-gray-700">{t("Source", "Zdroj", "Forrás")}</span>
                    <div className="inline-flex rounded-md border border-gray-300 bg-gray-50 p-0.5" role="group">
                      {(
                        [
                          { id: "projects", label: t("CRM Projects", "CRM Projekty", "CRM Projektek") },
                          { id: "custom", label: t("Custom Date", "Vlastný dátum", "Egyéni dátum") },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={!caps.edit}
                          onClick={() => updateSelectedSettings({ mode: opt.id })}
                          className={`px-3 py-1 rounded text-caption font-semibold cursor-pointer ${
                            ds.mode === opt.id ? "bg-entity-solid text-white" : "text-gray-600 hover:text-gray-900"
                          }`}
                          data-testid={`deadline-mode-${opt.id}`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block type-label text-gray-700">
                      {t("Heading (optional)", "Nadpis (voliteľné)", "Címsor (opcionális)")}
                    </label>
                    <input
                      type="text"
                      value={ds.title}
                      onChange={(e) => updateSelectedSettings({ title: e.target.value })}
                      disabled={!caps.edit}
                      maxLength={120}
                      placeholder={t("e.g. Q4 Deadlines", "napr. Termíny projektov", "pl. Projekt határidők")}
                      className="w-full h-9 px-3 rounded-md border border-gray-300 bg-white text-ui text-gray-900 focus:outline-none focus:border-entity-solid focus:ring-2 focus:ring-entity-ring disabled:bg-gray-50"
                      data-testid="deadline-title-input"
                    />
                  </div>

                  {ds.mode === "custom" ? (
                    <div className="space-y-3">
                      <div className="space-y-1.5">
                        <label className="block type-label text-gray-700">
                          {t("Countdown label", "Názov udalosti", "Esemény neve")}
                        </label>
                        <input
                          type="text"
                          value={ds.customLabel}
                          onChange={(e) => updateSelectedSettings({ customLabel: e.target.value })}
                          disabled={!caps.edit}
                          maxLength={120}
                          placeholder={t("e.g. Product Launch", "napr. Spustenie projektu", "pl. Termékindítás")}
                          className="w-full h-9 px-3 rounded-md border border-gray-300 bg-white text-ui text-gray-900 focus:outline-none focus:border-entity-solid focus:ring-2 focus:ring-entity-ring disabled:bg-gray-50"
                          data-testid="deadline-custom-label-input"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label className="block type-label text-gray-700">
                          {t("Target date", "Cieľový dátum", "Céldátum")}
                        </label>
                        <input
                          type="date"
                          value={ds.customDate}
                          onChange={(e) => updateSelectedSettings({ customDate: e.target.value })}
                          disabled={!caps.edit}
                          className="w-full h-9 px-3 rounded-md border border-gray-300 bg-white text-ui text-gray-900 focus:outline-none focus:border-entity-solid focus:ring-2 focus:ring-entity-ring disabled:bg-gray-50"
                          data-testid="deadline-custom-date-input"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="inline-flex rounded-md border border-gray-300 bg-gray-50 p-0.5" role="group">
                          {(
                            [
                              { id: "all", label: t("All open", "Všetky otvorené", "Összes nyitott") },
                              { id: "filtered", label: t("Filtered", "Filtrované", "Szűrt") },
                              { id: "selected", label: t("Pick projects", "Vybrať projekty", "Projektek kiválasztása") },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              disabled={!caps.edit}
                              onClick={() => updateSelectedSettings({ selection: opt.id })}
                              className={`px-2.5 py-1 rounded text-caption font-semibold cursor-pointer ${
                                ds.selection === opt.id ? "bg-entity-solid text-white" : "text-gray-600 hover:text-gray-900"
                              }`}
                              data-testid={`deadline-scope-${opt.id}`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                        <span className="rounded bg-entity-subtle border border-entity-border px-2 py-0.5 text-micro font-semibold text-entity-text">
                          {matchedCount} {t(matchedCount === 1 ? "match" : "matches", "zhôd", "találat")}
                        </span>
                      </div>

                      {ds.selection === "filtered" && (
                        <div className="space-y-3 rounded-md border border-gray-200 bg-gray-50/70 p-3">
                          {filterGroups.map((grp) => (
                            <div key={grp.key} className="space-y-1">
                              <span className="block text-micro font-semibold text-gray-600">{grp.label}</span>
                              {grp.items.length === 0 ? (
                                <span className="text-micro text-gray-400">—</span>
                              ) : (
                                <div className="flex flex-wrap gap-1">
                                  {grp.items.map((item) => {
                                    const active = grp.selected.includes(item.id);
                                    return (
                                      <button
                                        key={item.id}
                                        type="button"
                                        disabled={!caps.edit}
                                        onClick={() => toggleDeadlineFilterValue(grp.key, item.id)}
                                        className={`px-2 py-0.5 rounded border text-micro font-medium cursor-pointer ${
                                          active
                                            ? "bg-entity-solid text-white border-entity-solid"
                                            : "bg-white text-gray-700 border-gray-300 hover:border-entity-border"
                                        }`}
                                      >
                                        {item.label}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      {ds.selection === "selected" && (
                        <div className="space-y-2 rounded-md border border-gray-200 bg-gray-50/70 p-3">
                          <div className="relative">
                            <Search className="size-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              type="text"
                              value={projectSearch}
                              onChange={(e) => setProjectSearch(e.target.value)}
                              placeholder={t("Filter projects...", "Hľadať projekty...", "Projektek szűrése...")}
                              className="w-full h-8 pl-8 pr-2.5 rounded-md border border-gray-300 bg-white text-caption text-gray-900 focus:outline-none focus:border-entity-solid"
                            />
                          </div>
                          <div className="max-h-48 overflow-y-auto space-y-1 pr-1">
                            {matchingProjects.length === 0 ? (
                              <p className="text-micro text-gray-400 py-2 text-center">
                                {t("No projects with a deadline found.", "Nenašli sa projekty s termínom.", "Nincs határidős projekt.")}
                              </p>
                            ) : (
                              matchingProjects.map((p) => {
                                const checked = ds.projectIds.includes(p.id);
                                return (
                                  <label
                                    key={p.id}
                                    className="flex items-center justify-between gap-2 rounded px-2 py-1.5 hover:bg-white cursor-pointer text-caption"
                                  >
                                    <span className="flex items-center gap-2 min-w-0">
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        disabled={!caps.edit}
                                        onChange={() => toggleDeadlineFilterValue("projectIds", p.id)}
                                        className="rounded border-gray-300 text-entity-solid focus:ring-entity-ring shrink-0"
                                      />
                                      <span className="truncate font-medium text-gray-800">{p.name}</span>
                                    </span>
                                    <span className="text-micro font-mono text-gray-500 shrink-0">{p.completionDeadline}</span>
                                  </label>
                                );
                              })
                            )}
                          </div>
                        </div>
                      )}

                      <div className="space-y-1.5 pt-1">
                        <label className="flex items-center gap-2 text-caption text-gray-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={ds.includeOverdue}
                            onChange={(e) => updateSelectedSettings({ includeOverdue: e.target.checked })}
                            disabled={!caps.edit}
                            className="rounded border-gray-300 text-entity-solid focus:ring-entity-ring"
                          />
                          <span>{t("Include overdue projects", "Zahrnúť projekty po termíne", "Lejárt projektek megjelenítése")}</span>
                        </label>
                        <label className="flex items-center gap-2 text-caption text-gray-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={ds.showClient}
                            onChange={(e) => updateSelectedSettings({ showClient: e.target.checked })}
                            disabled={!caps.edit}
                            className="rounded border-gray-300 text-entity-solid focus:ring-entity-ring"
                          />
                          <span>{t("Show client name", "Zobraziť klienta", "Ügyfél nevének megjelenítése")}</span>
                        </label>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()
          ) : (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label className="block type-label text-gray-700">
                  {t("Heading (optional)", "Nadpis (voliteľné)", "Címsor (opcionális)")}
                </label>
                <input
                  type="text"
                  value={(selectedWidget.settings as TrmnlTextWidgetSettings).title}
                  onChange={(e) => updateSelectedSettings({ title: e.target.value })}
                  disabled={!caps.edit}
                  maxLength={120}
                  placeholder={t("e.g. Wi-Fi & Notices", "napr. Oznamy", "pl. Közlemények")}
                  className="w-full h-9 px-3 rounded-md border border-gray-300 bg-white text-ui text-gray-900 focus:outline-none focus:border-entity-solid focus:ring-2 focus:ring-entity-ring disabled:bg-gray-50"
                  data-testid="text-widget-title-input"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="type-label text-gray-700">
                    {t("Text content", "Obsah textu", "Szöveg tartalma")}
                  </label>
                  {caps.edit && (
                    <div className="inline-flex items-center gap-1 rounded border border-gray-200 bg-gray-50 p-0.5">
                      <button
                        type="button"
                        onClick={() => applyTextFormat("bold")}
                        title={t("Bold (**text**)", "Tučné (**text**)", "Félkövér (**text**)")}
                        className="p-1 rounded hover:bg-white text-gray-700 cursor-pointer"
                      >
                        <Bold className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => applyTextFormat("italic")}
                        title={t("Italic (*text*)", "Kurzíva (*text*)", "Dőlt (*text*)")}
                        className="p-1 rounded hover:bg-white text-gray-700 cursor-pointer"
                      >
                        <Italic className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => applyTextFormat("bullet")}
                        title={t("Bullet list (- item)", "Odrážky (- položka)", "Felsorolás (- elem)")}
                        className="p-1 rounded hover:bg-white text-gray-700 cursor-pointer"
                      >
                        <List className="size-3.5" />
                      </button>
                    </div>
                  )}
                </div>
                <textarea
                  ref={bodyTextareaRef}
                  value={(selectedWidget.settings as TrmnlTextWidgetSettings).body}
                  onChange={(e) => updateSelectedSettings({ body: e.target.value })}
                  disabled={!caps.edit}
                  rows={5}
                  placeholder={t(
                    "Use **bold**, *italic*, or - bullet lines",
                    "Použite **tučné**, *kurzívu* alebo - odrážky",
                    "Használjon **félkövér**, *dőlt* vagy - felsorolás sorokat"
                  )}
                  className="w-full px-3 py-2 rounded-md border border-gray-300 bg-white text-ui text-gray-900 focus:outline-none focus:border-entity-solid focus:ring-2 focus:ring-entity-ring disabled:bg-gray-50"
                  data-testid="text-widget-body-input"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <span className="block type-label text-gray-700">{t("Text size", "Veľkosť textu", "Betűméret")}</span>
                  <div className="inline-flex rounded-md border border-gray-300 bg-gray-50 p-0.5">
                    {(["sm", "md", "lg"] as const).map((sz) => {
                      const active = (selectedWidget.settings as TrmnlTextWidgetSettings).size === sz;
                      return (
                        <button
                          key={sz}
                          type="button"
                          disabled={!caps.edit}
                          onClick={() => updateSelectedSettings({ size: sz })}
                          className={`px-2.5 py-1 rounded text-caption font-semibold uppercase cursor-pointer ${
                            active ? "bg-entity-solid text-white" : "text-gray-600 hover:text-gray-900"
                          }`}
                        >
                          {sz}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="block type-label text-gray-700">{t("Align", "Zarovnanie", "Igazítás")}</span>
                  <div className="inline-flex rounded-md border border-gray-300 bg-gray-50 p-0.5">
                    {(
                      [
                        { id: "left", icon: AlignLeft },
                        { id: "center", icon: AlignCenter },
                        { id: "right", icon: AlignRight },
                      ] as const
                    ).map(({ id, icon: Icon }) => {
                      const active = (selectedWidget.settings as TrmnlTextWidgetSettings).align === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          disabled={!caps.edit}
                          onClick={() => updateSelectedSettings({ align: id })}
                          className={`p-1.5 rounded cursor-pointer ${
                            active ? "bg-entity-solid text-white" : "text-gray-600 hover:text-gray-900"
                          }`}
                        >
                          <Icon className="size-3.5" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <label className="flex items-center gap-2 text-caption text-gray-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={(selectedWidget.settings as TrmnlTextWidgetSettings).invert}
                  onChange={(e) => updateSelectedSettings({ invert: e.target.checked })}
                  disabled={!caps.edit}
                  className="rounded border-gray-300 text-entity-solid focus:ring-entity-ring"
                  data-testid="text-widget-invert-checkbox"
                />
                <span>
                  {t(
                    "Invert monochrome (white text on pure black)",
                    "Invertovať farby (biely text na čiernej)",
                    "Monokróm invertálása (fehér szöveg fekete háttéren)"
                  )}
                </span>
              </label>
            </div>
          )}
        </aside>
        </div>
      </div>
    </div>
  );
};
