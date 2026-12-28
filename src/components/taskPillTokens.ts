export type MentionEntityType =
    | "user"
    | "employee"
    | "project"
    | "client"
    | "lead"
    | "ticket"
    | "task";

export interface MentionEntity {
    id: string;
    name: string;
    type: MentionEntityType;
    detail?: string;
    subtitle?: string;
}

export type ParsedTaskToken =
    | { kind: "newline"; text: string }
    | { kind: "tag"; text: string; tag: string }
    | { kind: "mention"; text: string; mentionName: string; entity?: MentionEntity }
    | { kind: "text"; text: string };

/**
 * Extracts all unique #tags from a text string.
 * Supports letters, numbers, underscores, and hyphens (e.g. #urgent, #client_review, #v1-release).
 */
export function extractTagsFromText(text: string): string[] {
    if (!text) return [];
    const matches = text.match(/#([a-zA-Z0-9_\u00C0-\u024F\u1E00-\u1EFF-]+)/g);
    if (!matches) return [];
    const unique = new Set(matches.map((m) => m.slice(1).trim()).filter(Boolean));
    return Array.from(unique);
}

const ENTITY_BOUNDARY_AFTER = /[\s,;:!?)\]}\n]/;
const PRECEDING_IDENTIFIER_CHAR = /[a-zA-Z0-9_.\u00C0-\u024F\u1E00-\u1EFF]/;

interface SortedEntityIndex {
    sorted: MentionEntity[];
    byLower: Map<string, MentionEntity>;
}

const sortedEntityCache = new WeakMap<readonly MentionEntity[], SortedEntityIndex>();

function getSortedEntityIndex(knownEntities: readonly MentionEntity[]): SortedEntityIndex {
    const cached = sortedEntityCache.get(knownEntities);
    if (cached) return cached;

    const sorted: MentionEntity[] = [];
    const byLower = new Map<string, MentionEntity>();

    for (const entity of knownEntities) {
        const trimmed = entity.name ? entity.name.trim() : "";
        if (!trimmed) continue;
        sorted.push(entity);
        const nameLower = trimmed.toLowerCase();
        if (!byLower.has(nameLower)) byLower.set(nameLower, entity);
        const underscoreLower = nameLower.replace(/\s+/g, "_");
        if (underscoreLower !== nameLower && !byLower.has(underscoreLower)) {
            byLower.set(underscoreLower, entity);
        }
    }

    sorted.sort((a, b) => b.name.trim().length - a.name.trim().length);
    const index: SortedEntityIndex = { sorted, byLower };
    sortedEntityCache.set(knownEntities, index);
    return index;
}

/**
 * Tokenizes card/task text into plain text, newlines, `#tag`s, and `@mention`s.
 * When `knownEntities` is provided, multi-word entity names (e.g. `@Novák Stavby s.r.o.`)
 * are matched longest-first alongside underscore-escaped `@Entity_Name` forms.
 */
export function parseTaskTokens(
    text: string,
    knownEntities: readonly MentionEntity[] = [],
): ParsedTaskToken[] {
    if (!text) return [];
    if (!text.includes("@") && !text.includes("#") && !text.includes("\n")) {
        return [{ kind: "text", text }];
    }

    const entityIndex = text.includes("@") ? getSortedEntityIndex(knownEntities) : null;
    const sortedEntities = entityIndex ? entityIndex.sorted : [];

    const tokens: ParsedTaskToken[] = [];
    let plainStart = 0;
    let i = 0;

    const flushPlain = (end: number) => {
        if (end > plainStart) {
            tokens.push({ kind: "text", text: text.slice(plainStart, end) });
        }
    };

    while (i < text.length) {
        const ch = text[i];

        if (ch === "\n") {
            flushPlain(i);
            tokens.push({ kind: "newline", text: "\n" });
            i += 1;
            plainStart = i;
            continue;
        }

        if (ch === "#") {
            const match = text.slice(i).match(/^#([a-zA-Z0-9_\u00C0-\u024F\u1E00-\u1EFF-]+)/);
            if (match) {
                flushPlain(i);
                tokens.push({ kind: "tag", text: match[0], tag: match[1] });
                i += match[0].length;
                plainStart = i;
                continue;
            }
        }

        if (ch === "@" && (i === 0 || !PRECEDING_IDENTIFIER_CHAR.test(text[i - 1]))) {
            const afterAt = text.slice(i + 1);
            const afterAtLower = afterAt.toLowerCase();

            // 1. Try matching full entity names (longest-first, supports multi-word names)
            let matchedEntity: MentionEntity | undefined;
            let matchedLen = 0;

            for (const entity of sortedEntities) {
                const trimmedName = entity.name.trim();
                const nameLower = trimmedName.toLowerCase();
                const underscoreLower = nameLower.replace(/\s+/g, "_");

                if (afterAtLower.startsWith(nameLower)) {
                    const nextChar = afterAt[trimmedName.length];
                    if (nextChar === undefined || ENTITY_BOUNDARY_AFTER.test(nextChar)) {
                        matchedEntity = entity;
                        matchedLen = trimmedName.length;
                        break;
                    }
                } else if (underscoreLower !== nameLower && afterAtLower.startsWith(underscoreLower)) {
                    const nextChar = afterAt[underscoreLower.length];
                    if (nextChar === undefined || ENTITY_BOUNDARY_AFTER.test(nextChar)) {
                        matchedEntity = entity;
                        matchedLen = underscoreLower.length;
                        break;
                    }
                }
            }

            if (matchedEntity && matchedLen > 0) {
                flushPlain(i);
                const fullToken = text.slice(i, i + 1 + matchedLen);
                tokens.push({
                    kind: "mention",
                    text: fullToken,
                    mentionName: matchedEntity.name.trim(),
                    entity: matchedEntity,
                });
                i += fullToken.length;
                plainStart = i;
                continue;
            }

            // 2. Fallback: single-token @mention
            const fallbackMatch = text.slice(i).match(/^@([\w\u00C0-\u024F\u1E00-\u1EFF.-]+)/);
            if (fallbackMatch) {
                flushPlain(i);
                const rawName = fallbackMatch[1];
                const rawLower = rawName.toLowerCase();
                const found = entityIndex?.byLower.get(rawLower);
                tokens.push({
                    kind: "mention",
                    text: fallbackMatch[0],
                    mentionName: found ? found.name.trim() : rawName,
                    entity: found,
                });
                i += fallbackMatch[0].length;
                plainStart = i;
                continue;
            }
        }

        i += 1;
    }

    flushPlain(text.length);
    return tokens;
}
