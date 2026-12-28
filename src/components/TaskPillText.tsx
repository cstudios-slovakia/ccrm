import React from "react";
import {
    Hash,
    User,
    UserCheck,
    Briefcase,
    FolderKanban,
    Target,
    Ticket as TicketIcon,
    CheckSquare,
} from "lucide-react";
import { entityAccentStyle } from "../utils/entityAccent";
import {
    extractTagsFromText,
    parseTaskTokens,
    type MentionEntity,
    type MentionEntityType,
    type ParsedTaskToken,
} from "./taskPillTokens";

export {
    extractTagsFromText,
    parseTaskTokens,
    type MentionEntity,
    type MentionEntityType,
    type ParsedTaskToken,
};

export const MENTION_STYLE_MAP: Record<
    MentionEntityType,
    { badgeClass: string; Icon: React.ComponentType<{ className?: string }> }
> = {
    user: { badgeClass: "bg-purple-50 text-purple-700 border-purple-200", Icon: User },
    employee: { badgeClass: "bg-teal-50 text-teal-800 border-teal-200", Icon: UserCheck },
    project: { badgeClass: "bg-amber-50 text-amber-800 border-amber-200", Icon: FolderKanban },
    client: { badgeClass: "bg-emerald-50 text-emerald-800 border-emerald-200", Icon: Briefcase },
    lead: { badgeClass: "bg-sky-50 text-sky-800 border-sky-200", Icon: Target },
    ticket: { badgeClass: "bg-rose-50 text-rose-800 border-rose-200", Icon: TicketIcon },
    task: { badgeClass: "bg-indigo-50 text-indigo-800 border-indigo-200", Icon: CheckSquare },
};

interface TaskPillTextProps {
    text: string;
    onTagClick?: (tag: string) => void;
    onMentionClick?: (entity: MentionEntity | undefined, mentionName: string) => void;
    className?: string;
    knownEntities?: MentionEntity[];
}

export const TaskPillText: React.FC<TaskPillTextProps> = ({
    text,
    onTagClick,
    onMentionClick,
    className = "",
    knownEntities = [],
}) => {
    if (!text) return null;

    const tokens = parseTaskTokens(text, knownEntities);

    return (
        <span className={`inline ${className}`}>
            {tokens.map((token, index) => {
                if (token.kind === "newline") {
                    return <br key={index} />;
                }

                if (token.kind === "tag") {
                    const tag = token.tag;
                    return (
                        <span
                            key={index}
                            onClick={(e) => {
                                if (onTagClick) {
                                    e.stopPropagation();
                                    onTagClick(tag);
                                }
                            }}
                            style={{ boxDecorationBreak: "clone", WebkitBoxDecorationBreak: "clone" }}
                            className={`inline px-1.5 py-0.5 rounded-md text-micro font-semibold mx-0.5 select-none transition-all box-decoration-clone align-baseline border ${
                                onTagClick
                                    ? "bg-entity-subtle hover:bg-entity-muted text-entity-text border-entity-border cursor-pointer"
                                    : "bg-entity-subtle text-entity-text border-entity-border"
                            }`}
                            title={onTagClick ? `#${tag}` : undefined}
                        >
                            <Hash className="inline h-2.5 w-2.5 mr-0.5 -mt-0.5 opacity-75" />
                            <span>{tag}</span>
                        </span>
                    );
                }

                if (token.kind === "mention") {
                    const entityType: MentionEntityType = token.entity?.type || "user";
                    const style = MENTION_STYLE_MAP[entityType] || MENTION_STYLE_MAP.user;
                    const IconComponent = style.Icon;
                    const mentionAccent = entityAccentStyle(entityType) as React.CSSProperties;

                    return (
                        <span
                            key={index}
                            data-entity-ref={entityType}
                            onClick={(e) => {
                                if (onMentionClick) {
                                    e.stopPropagation();
                                    onMentionClick(token.entity, token.mentionName);
                                }
                            }}
                            style={{
                                ...mentionAccent,
                                boxDecorationBreak: "clone",
                                WebkitBoxDecorationBreak: "clone",
                            }}
                            className={`inline px-1.5 py-0.5 rounded-md text-micro font-semibold mx-0.5 select-none border bg-entity-subtle text-entity-text border-entity-border box-decoration-clone align-baseline ${
                                onMentionClick ? "cursor-pointer hover:bg-entity-muted transition-all" : ""
                            }`}
                        >
                            <IconComponent className="inline h-2.5 w-2.5 mr-0.5 -mt-0.5 opacity-80" />
                            <span>{token.text}</span>
                        </span>
                    );
                }

                return <React.Fragment key={index}>{token.text}</React.Fragment>;
            })}
        </span>
    );
};
