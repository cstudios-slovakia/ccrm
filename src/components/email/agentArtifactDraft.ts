import type { AgentConnectorState } from "../../utils/companyMailboxes";

export interface ResolvedAgentArtifactDraft {
  content: string;
  title: string;
  subPrompt?: string;
  subSkillPackId?: string;
  subModel?: string;
}

export function resolveAgentArtifactDraft(
  state: AgentConnectorState,
  key: string | null,
): ResolvedAgentArtifactDraft | null {
  if (!key) return null;
  if (key === "memory:main") {
    return { content: state.memoryMd ?? "", title: "memory.md" };
  }
  if (key === "cron:main") {
    return {
      content:
        state.autonomousMode?.instructions ??
        "Review your memory.md, artifacts, and CCRM state via MCP. Execute any pending autonomous goals, follow-ups, or subagent delegations recorded in memory.md. Update memory.md with your progress. If no autonomous actions are needed right now, reply with [IDLE].",
      title: "Autonomous Cron (cron.php)",
    };
  }
  if (key.startsWith("artifact:")) {
    const artId = key.slice("artifact:".length);
    const found = (state.artifacts ?? []).find((a) => a.id === artId);
    return found ? { content: found.content ?? "", title: found.title || found.id } : null;
  }
  if (key.startsWith("subagent:")) {
    const subId = key.slice("subagent:".length);
    const found = (state.subagents ?? []).find((s) => s.id === subId);
    return found
      ? {
          content: found.memoryMd ?? "",
          title: `${found.name} (${found.id})`,
          subPrompt: found.systemPrompt ?? "",
          subSkillPackId: found.skillPackId ?? "",
          subModel: found.agentModel ?? "",
        }
      : null;
  }
  if (key.startsWith("skillfile:")) {
    const subKey = key.slice("skillfile:".length);
    const pool = [...(state.skills ?? []), ...(state.starterTemplates ?? [])];
    const activeSk =
      state.activeSkill ??
      (state.effectiveSkillPackId ? pool.find((s) => s.id === state.effectiveSkillPackId) : null) ??
      null;
    if (!activeSk) return null;
    if (subKey === "instructions") {
      return {
        content: activeSk.instructions ?? activeSk.skillMd ?? "",
        title: `🧩 ${activeSk.name} / INSTRUCTIONS.md`,
      };
    }
    if (subKey === "harness") {
      return {
        content: JSON.stringify(activeSk.harness, null, 2),
        title: `🧩 ${activeSk.name} / HARNESS.json`,
      };
    }
    if (subKey.startsWith("skill:")) {
      const modId = subKey.slice("skill:".length);
      const mod = (activeSk.skills ?? []).find((m) => m.id === modId);
      return {
        content: mod?.content ?? "",
        title: `🧩 ${activeSk.name} / skills/${modId}.md`,
      };
    }
    if (subKey.startsWith("reference:")) {
      const refName = subKey.slice("reference:".length);
      const rf = (activeSk.references ?? []).find((r) => r.name === refName);
      return {
        content: rf?.content ?? "",
        title: `🧩 ${activeSk.name} / references/${refName}`,
      };
    }
  }
  if (key.startsWith("task:")) {
    const taskId = key.slice("task:".length);
    const found = (state.tasks ?? []).find((tk) => tk.id === taskId);
    return found ? { content: found.prompt ?? "", title: found.title || found.id } : null;
  }
  return null;
}
