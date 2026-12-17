import React, { useState } from "react";
import {
  getProviderModelsForConnector,
  type ConnectorType,
} from "../../utils/companyMailboxes";

interface AgentModelSelectorProps {
  connectorType?: ConnectorType | string | null;
  value: string;
  onChange: (nextModel: string) => void;
  /** Optional inherit option label (used for Subagents inheriting Main Agent's model). */
  inheritLabel?: string;
  compact?: boolean;
  className?: string;
  testId?: string;
  placeholder?: string;
}

const CUSTOM_SENTINEL = "__custom__";

export const AgentModelSelector: React.FC<AgentModelSelectorProps> = ({
  connectorType,
  value,
  onChange,
  inheritLabel,
  compact = false,
  className = "",
  testId = "agent-model-select",
  placeholder = "model-id...",
}) => {
  const presets = getProviderModelsForConnector(connectorType);
  const trimmed = value.trim();
  const isPreset = presets.some((p) => p.id === trimmed);
  const [forceCustom, setForceCustom] = useState(false);

  const showingCustom =
    forceCustom || (trimmed !== "" && !isPreset);

  const selectValue = showingCustom
    ? CUSTOM_SENTINEL
    : trimmed === "" && inheritLabel
      ? ""
      : isPreset
        ? trimmed
        : inheritLabel
          ? ""
          : (presets[0]?.id ?? "");

  return (
    <div className={`flex flex-wrap items-center gap-1.5 ${className}`}>
      <select
        data-testid={testId}
        value={selectValue}
        onChange={(e) => {
          const next = e.target.value;
          if (next === CUSTOM_SENTINEL) {
            setForceCustom(true);
            return;
          }
          setForceCustom(false);
          onChange(next);
        }}
        className={
          compact
            ? "px-2 py-0.5 rounded-md bg-white/90 border border-gray-200 text-micro font-bold text-gray-700 cursor-pointer"
            : "w-full px-3 py-2 rounded-md bg-white border border-gray-200 text-caption font-semibold text-gray-800"
        }
      >
        {inheritLabel && <option value="">{inheritLabel}</option>}
        {presets.map((m) => (
          <option key={m.id} value={m.id}>
            {m.label}
          </option>
        ))}
        <option value={CUSTOM_SENTINEL}>Custom model ID…</option>
      </select>

      {showingCustom && (
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className={
            compact
              ? "px-2 py-0.5 rounded-md bg-white border border-gray-300 text-micro font-mono text-gray-800 w-40"
              : "w-full px-3 py-1.5 rounded-md bg-white border border-gray-300 text-caption font-mono text-gray-800"
          }
        />
      )}
    </div>
  );
};
