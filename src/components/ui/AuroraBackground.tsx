import React, { useMemo, useState, useEffect, useRef } from "react";
import type { CustomDashboard, UnifiedEntryRegistry } from "../../types";
import { entityAccentVars, resolveRouteEntityHex } from "../../utils/entityAccent";

interface AuroraBackgroundProps {
  activeTab: string;
  customDashboards?: CustomDashboard[];
  unifiedEntries?: UnifiedEntryRegistry[];
  className?: string;
  transitionDurationMs?: number;
}

interface ThemeColors {
  primary: string;
  secondary: string;
  accent: string;
}

const TAB_COLOR_MAP: Record<string, ThemeColors> = {
  dashboard: {
    primary: "rgba(99, 102, 241, 0.25)", // Indigo
    secondary: "rgba(6, 182, 212, 0.20)", // Cyan / Sky
    accent: "rgba(16, 185, 129, 0.18)", // Emerald
  },
  tasks: {
    primary: "rgba(255, 93, 0, 0.28)", // Flame / Bright Orange
    secondary: "rgba(245, 158, 11, 0.22)", // Amber / Gold
    accent: "rgba(244, 63, 94, 0.18)", // Rose
  },
  overview: {
    primary: "rgba(8, 145, 178, 0.25)", // Cyan
    secondary: "rgba(2, 132, 199, 0.20)", // Sky
    accent: "rgba(99, 102, 241, 0.16)", // Indigo
  },
  projects: {
    primary: "rgba(139, 92, 246, 0.26)", // Purple / Lavender
    secondary: "rgba(99, 102, 241, 0.20)", // Indigo
    accent: "rgba(217, 70, 239, 0.18)", // Fuchsia
  },
  rag_ai: {
    primary: "rgba(124, 58, 237, 0.28)", // Violet
    secondary: "rgba(192, 38, 211, 0.20)", // Fuchsia
    accent: "rgba(99, 102, 241, 0.18)", // Indigo
  },
  sai: {
    primary: "rgba(139, 92, 246, 0.25)", // Purple
    secondary: "rgba(16, 185, 129, 0.22)", // Emerald
    accent: "rgba(6, 182, 212, 0.18)", // Cyan
  },
  leads: {
    primary: "rgba(37, 99, 235, 0.26)", // Blue
    secondary: "rgba(14, 165, 233, 0.20)", // Sky
    accent: "rgba(79, 70, 229, 0.18)", // Indigo
  },
  clients: {
    primary: "rgba(5, 150, 105, 0.26)", // Emerald
    secondary: "rgba(13, 148, 136, 0.20)", // Teal
    accent: "rgba(52, 211, 153, 0.18)", // Mint
  },
  invoices: {
    primary: "rgba(99, 102, 241, 0.26)", // Indigo
    secondary: "rgba(37, 99, 235, 0.20)", // Blue
    accent: "rgba(124, 58, 237, 0.18)", // Violet
  },
  warehouse: {
    primary: "rgba(30, 58, 138, 0.26)", // Navy
    secondary: "rgba(59, 130, 246, 0.20)", // Blue
    accent: "rgba(2, 132, 199, 0.18)", // Sky
  },
  financial: {
    primary: "rgba(16, 185, 129, 0.26)", // Emerald
    secondary: "rgba(15, 118, 110, 0.20)", // Teal
    accent: "rgba(22, 163, 74, 0.18)", // Green
  },
  employees: {
    primary: "rgba(194, 155, 98, 0.28)", // Sand / Warm Bronze (#c29b62)
    secondary: "rgba(245, 158, 11, 0.22)", // Warm Amber / Honey
    accent: "rgba(16, 185, 129, 0.18)", // Emerald
  },
  agency: {
    primary: "rgba(92, 111, 40, 0.28)", // Olive (#5c6f28)
    secondary: "rgba(132, 155, 62, 0.22)", // Warm Olive / Moss
    accent: "rgba(163, 177, 107, 0.18)", // Sage Olive
  },
  employee: {
    primary: "rgba(194, 155, 98, 0.28)", // Sand / Warm Bronze (#c29b62)
    secondary: "rgba(245, 158, 11, 0.22)", // Warm Amber / Honey
    accent: "rgba(16, 185, 129, 0.18)", // Emerald
  },
  salaries: {
    primary: "rgba(194, 155, 98, 0.28)",
    secondary: "rgba(245, 158, 11, 0.22)",
    accent: "rgba(16, 185, 129, 0.18)",
  },
  vacations: {
    primary: "rgba(194, 155, 98, 0.28)",
    secondary: "rgba(245, 158, 11, 0.22)",
    accent: "rgba(16, 185, 129, 0.18)",
  },
  meetings: {
    primary: "rgba(79, 70, 229, 0.26)", // Indigo
    secondary: "rgba(2, 132, 199, 0.20)", // Sky
    accent: "rgba(99, 102, 241, 0.18)", // Violet
  },
  files: {
    primary: "rgba(217, 119, 6, 0.26)", // Amber
    secondary: "rgba(234, 88, 12, 0.20)", // Orange
    accent: "rgba(234, 179, 8, 0.18)", // Gold
  },
  email: {
    primary: "rgba(219, 39, 119, 0.26)", // Pink
    secondary: "rgba(192, 38, 211, 0.20)", // Fuchsia
    accent: "rgba(244, 63, 94, 0.18)", // Rose
  },
  automation: {
    primary: "rgba(107, 33, 168, 0.26)", // Deep Purple
    secondary: "rgba(124, 58, 237, 0.20)", // Violet
    accent: "rgba(192, 38, 211, 0.18)", // Fuchsia
  },
  social_media: {
    primary: "rgba(225, 29, 72, 0.26)", // Rose
    secondary: "rgba(236, 72, 153, 0.20)", // Pink
    accent: "rgba(245, 158, 11, 0.18)", // Amber
  },
  updates: {
    primary: "rgba(217, 119, 6, 0.26)", // Amber
    secondary: "rgba(234, 88, 12, 0.20)", // Orange
    accent: "rgba(139, 92, 246, 0.18)", // Purple
  },
  orders: {
    primary: "rgba(13, 148, 136, 0.26)", // Teal
    secondary: "rgba(5, 150, 105, 0.20)", // Emerald
    accent: "rgba(6, 182, 212, 0.18)", // Cyan
  },
  tickets: {
    primary: "rgba(225, 29, 72, 0.26)", // Rose
    secondary: "rgba(249, 115, 22, 0.20)", // Orange
    accent: "rgba(99, 102, 241, 0.18)", // Indigo
  },
  settings: {
    primary: "rgba(100, 116, 139, 0.22)", // Slate
    secondary: "rgba(79, 70, 229, 0.18)", // Indigo
    accent: "rgba(59, 130, 246, 0.16)", // Blue
  },
  "personal-settings": {
    primary: "rgba(79, 70, 229, 0.24)", // Indigo
    secondary: "rgba(14, 165, 233, 0.18)", // Sky
    accent: "rgba(100, 116, 139, 0.16)", // Slate
  },
};

/** Convert hex to rgba string */
function hexToRgba(hex: string, alpha: number): string {
  if (!hex) return `rgba(99, 102, 241, ${alpha})`;
  let cleanHex = hex.replace("#", "");
  if (cleanHex.length === 3) {
    cleanHex = cleanHex.split("").map((c) => c + c).join("");
  }
  const num = parseInt(cleanHex, 16);
  if (isNaN(num)) return `rgba(99, 102, 241, ${alpha})`;
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** `rgba(r, g, b, a)` with its alpha multiplied by `k`; any other colour string is returned as is. */
function withAlphaScale(color: string, k: number): string {
  const m = color.match(/^rgba\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*\)$/);
  if (!m) return color;
  return `rgba(${m[1]}, ${m[2]}, ${m[3]}, ${Math.round(Number(m[4]) * k * 1000) / 1000})`;
}

export const AuroraBackground: React.FC<AuroraBackgroundProps> = ({
  activeTab,
  customDashboards = [],
  unifiedEntries = [],
  className = "",
  transitionDurationMs = 230,
}) => {
  const activeHex = useMemo(
    () => resolveRouteEntityHex(activeTab, customDashboards, unifiedEntries),
    [activeTab, customDashboards, unifiedEntries]
  );

  const targetColors = useMemo<ThemeColors>(() => {
    const rawTab = (activeTab || "dashboard").replace(/^#/, "").toLowerCase();
    const baseTab = rawTab.split(/[/?#]/)[0];
    const canonicalPrimary = hexToRgba(activeHex, 0.22);

    if (TAB_COLOR_MAP[baseTab]) {
      return {
        ...TAB_COLOR_MAP[baseTab],
        primary: canonicalPrimary,
      };
    }

    const customDash = customDashboards.find(
      (d) => d.id === baseTab || `dashboard-${d.id}` === baseTab
    );
    if (customDash?.color) {
      return {
        primary: hexToRgba(customDash.color, 0.22),
        secondary: hexToRgba(customDash.color, 0.14),
        accent: "rgba(99, 102, 241, 0.14)",
      };
    }

    const customUe = unifiedEntries.find(
      (ue) => ue.id === baseTab || `ue-${ue.id}` === baseTab
    );
    if (customUe?.color) {
      return {
        primary: hexToRgba(customUe.color, 0.22),
        secondary: hexToRgba(customUe.color, 0.14),
        accent: "rgba(16, 185, 129, 0.14)",
      };
    }

    for (const key of Object.keys(TAB_COLOR_MAP)) {
      if (baseTab.startsWith(key)) {
        return {
          ...TAB_COLOR_MAP[key],
          primary: canonicalPrimary,
        };
      }
    }

    return {
      ...TAB_COLOR_MAP.dashboard,
      primary: canonicalPrimary,
    };
  }, [activeTab, activeHex, customDashboards, unifiedEntries]);

  // Dual-buffered cross-fade layers for seamless 150ms gradient color transitions
  const [layers, setLayers] = useState<{
    layerA: { colors: ThemeColors; opacity: number };
    layerB: { colors: ThemeColors; opacity: number };
    active: "A" | "B";
  }>({
    layerA: { colors: targetColors, opacity: 1 },
    layerB: { colors: targetColors, opacity: 0 },
    active: "A",
  });

  const prevColorsRef = useRef<ThemeColors>(targetColors);

  useEffect(() => {
    if (typeof document !== "undefined") {
      const vars = entityAccentVars(activeHex);
      const rootStyle = document.documentElement.style;
      for (const [k, v] of Object.entries(vars)) {
        rootStyle.setProperty(k, v);
      }
    }
    const prev = prevColorsRef.current;
    if (
      prev.primary === targetColors.primary &&
      prev.secondary === targetColors.secondary &&
      prev.accent === targetColors.accent
    ) {
      return;
    }
    prevColorsRef.current = targetColors;

    setLayers((curr) => {
      if (curr.active === "A") {
        return {
          layerA: { ...curr.layerA, opacity: 0 },
          layerB: { colors: targetColors, opacity: 1 },
          active: "B",
        };
      } else {
        return {
          layerA: { colors: targetColors, opacity: 1 },
          layerB: { ...curr.layerB, opacity: 0 },
          active: "A",
        };
      }
    });
  }, [targetColors]);

  /* The blobs are soft radial gradients that already fade to transparent at their edge, with
     no CSS `blur()`. A 110-150 px blur on three ~800 px layers that move nonstop made the GPU
     re-render every blurred surface on every frame (~35% of a core with the app idle); a
     gradient layer is drawn once and only moved. The extra stops ease the fade so it reads as
     soft as the blur did. The layer that has faded out (the other half of the cross-fade)
     stops its animations instead of drifting invisibly. */
  /* A blur spreads the colour over a wider area, so it peaks lower: the gradient starts at ~70%
     of the colour's alpha and fades out along an eased curve to match. */
  const fade = (a: string, b: string) =>
    `radial-gradient(circle closest-side at center, ${withAlphaScale(a, 0.7)} 0%, ${withAlphaScale(b, 0.58)} 30%, ${withAlphaScale(b, 0.36)} 52%, ${withAlphaScale(b, 0.16)} 72%, ${withAlphaScale(b, 0.05)} 88%, transparent 100%)`;

  const renderBlobLayer = (colors: ThemeColors, opacity: number, key: string) => {
    const animationPlayState = opacity === 0 ? "paused" : "running";
    return (
      <div
        key={key}
        className="aurora-blob-layer absolute inset-0 pointer-events-none will-change-opacity"
        style={{
          opacity,
          transition: `opacity ${transitionDurationMs}ms ease-in-out`,
        }}
      >
        {/* Aurora Ambient Blob 1 (Top Left / Upper Canvas) */}
        <div
          className="aurora-blob absolute -top-[22%] -left-[18%] w-180 h-180 md:w-250 md:h-250 rounded-full opacity-90 will-change-transform animate-aurora-pulse-1"
          style={{ background: fade(colors.primary, colors.secondary), animationPlayState }}
        />

        {/* Aurora Ambient Blob 2 (Top Right / Middle Right Canvas) */}
        <div
          className="aurora-blob absolute -top-[2%] -right-[20%] w-160 h-160 md:w-230 md:h-230 rounded-full opacity-80 will-change-transform animate-aurora-pulse-2"
          style={{ background: fade(colors.secondary, colors.accent), animationPlayState }}
        />

        {/* Aurora Ambient Blob 3 (Bottom Center / Left subtle glow) */}
        <div
          className="aurora-blob absolute -bottom-[26%] left-[12%] w-150 h-150 md:w-212.5 md:h-212.5 rounded-full opacity-70 will-change-transform animate-aurora-pulse-3"
          style={{ background: fade(colors.accent, colors.primary), animationPlayState }}
        />
      </div>
    );
  };

  return (
    <div
      className={`aurora-bg pointer-events-none fixed inset-0 overflow-hidden select-none z-0 ${className}`}
      aria-hidden="true"
    >
      {renderBlobLayer(layers.layerA.colors, layers.layerA.opacity, "layer-a")}
      {renderBlobLayer(layers.layerB.colors, layers.layerB.opacity, "layer-b")}
    </div>
  );
};
