import React, { useState, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import {
  Plus, GripVertical, Bold, Italic, Underline, Strikethrough, Code,
  Link2, Palette, Trash, Heading1, Heading2, Heading3, Type, CheckSquare,
  List, ListOrdered, ChevronRight, Info, AlertTriangle, CheckCircle2,
  XCircle, Terminal, Quote, FileText, Highlighter, Copy, Check, Download,
  Paperclip, Image as ImageIcon, Maximize2, Loader2,
} from "lucide-react";
import type { TaskFile } from "../types";
import { TaskInlineFileBlock } from "./tasks/TaskInlineFileBlock";
import { BLOCK_ROW_ATTR, useBlockSelection } from "./blockEditor/useBlockSelection";
import { isBlockContentEmpty, isListBlockType, matchListShortcut } from "./blockEditor/listShortcuts";
import { cn } from "../utils/cn";
import { getTranslation } from "../utils/translations";
import { sanitizeRichHtml, htmlToText, escapeHtml } from "../utils/safeHtml";
import {
  type EditorBlock,
  BANNER_COLORS,
  BANNER_THEMES,
  blocksToMarkdown,
  exportMarkdownFilename,
  getBannerStyles,
} from "../utils/blockNotes";
import { foldSearch } from "../utils/searchText";

export type { EditorBlock };

interface BlockEditorProps {
  initialBlocks?: EditorBlock[];
  onChange: (blocks: EditorBlock[]) => void;
  systemLanguage?: "en" | "sk" | "hu";
  /**
   * Stretch the editor over the whole height of its container and treat the empty
   * space below the last block as part of the writing area. Without it the editor
   * is only as tall as its text, so a tall bordered wrapper looks like a big text
   * field while only the first line actually accepts clicks.
   */
  fillHeight?: boolean;
  /** Compact spacing & inset gutter for drawers/modals (e.g. Task Description). */
  compact?: boolean;
  /** Render blocks non-editable (for view-only task permissions). */
  readOnly?: boolean;
  /** Override empty paragraph placeholder text. */
  placeholder?: string;
  /** Show Copy .md / Export .md controls on the editor (enabled everywhere by default). */
  showMarkdownExport?: boolean;
  /** Optional title used to derive the `.md` filename when downloading. */
  exportTitle?: string;
  /** Async handler invoked when files are attached via /file, /image, paste, drop, or toolbar button. */
  onUploadFile?: (file: File) => Promise<TaskFile | null>;
  /** Handler invoked when an inline file block is clicked to preview. */
  onPreviewFile?: (file: TaskFile) => void;
  /** Incrementing signal to insert an existing TaskFile into the description blocks. */
  insertFileSignal?: { nonce: number; file: TaskFile } | null;
  /** Called once `insertFileSignal` has been consumed so remounts never replay it. */
  onInsertFileHandled?: (nonce: number) => void;
  /** Optional callback to open fullscreen editor mode. */
  onOpenFullscreen?: () => void;
  /** Optional tooltip / label for fullscreen button. */
  fullscreenLabel?: string;
  /**
   * Render the Attach / Copy .md / Export .md / Fullscreen buttons into this element (a card
   * header) as quiet buttons, instead of the boxed bar above the blocks.
   */
  toolbarTarget?: HTMLElement | null;
}

const DEFAULT_BLOCKS: EditorBlock[] = [
  { id: "b-1", type: "paragraph", content: "" },
];

interface EditableBlockProps {
  content: string;
  onChange: (html: string) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => void;
  onBlur: (e: React.FocusEvent<HTMLDivElement>) => void;
  className?: string;
  style?: React.CSSProperties;
  innerRef: (el: HTMLDivElement | null) => void;
  placeholder?: string;
  readOnly?: boolean;
}

const EditableBlock: React.FC<EditableBlockProps> = ({
  content,
  onChange,
  onKeyDown,
  onBlur,
  className,
  style,
  innerRef,
  placeholder,
  readOnly = false,
}) => {
  const elementRef = useRef<HTMLDivElement | null>(null);
  const lastContentRef = useRef(content);

  useEffect(() => {
    const el = elementRef.current;
    if (!el) return;
    // Block content is shared workspace data (notes, AI/e-mail summaries), so it is
    // sanitised before it reaches the DOM. Markup that came from this very element
    // (the user typing) already equals the DOM and is left alone, so the caret stays.
    if (el.innerHTML === content) return;
    const safe = sanitizeRichHtml(content, "block");
    if (el.innerHTML !== safe) {
      el.innerHTML = safe;
    }
    lastContentRef.current = safe;
  }, [content]);

  const handleInput = (e: React.FormEvent<HTMLDivElement>) => {
    if (readOnly) return;
    const html = e.currentTarget.innerHTML;
    lastContentRef.current = html;
    onChange(html);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    if (readOnly) return;
    e.preventDefault();
    const text = e.clipboardData.getData("text/plain");
    
    // Clean up list bullets, custom arrow artifacts, and inline bullets:
    // This targets markers like ->, =>, -->, ==>, bullet symbols, and unicode arrows
    const cleanedText = text
      .replace(/^[\s]*([-\u2014\u2013=>➔➜➢➤➝➞➟➣➥➦➛➪➫➬➭➮➯➱➲➳➴➵➶➷➸•◦▪▫]+|\-\-+|\=\=+)\s+/gm, "")
      .replace(/[\u2022\u25E6\u25AA\u25AB\u2023\u2043\u25C8]/g, "");

    document.execCommand("insertText", false, cleanedText);
  };

  return (
    <div
      ref={(el) => {
        elementRef.current = el;
        innerRef(el);
      }}
      contentEditable={!readOnly}
      suppressContentEditableWarning
      onInput={handleInput}
      onKeyDown={readOnly ? undefined : onKeyDown}
      onBlur={readOnly ? undefined : onBlur}
      onPaste={readOnly ? undefined : handlePaste}
      className={className}
      style={style}
      data-placeholder={readOnly ? undefined : placeholder}
    />
  );
};

const BLOCK_OPTIONS = [
  { id: "paragraph", type: "paragraph", label: "Normal Text", group: "basic", icon: Type },
  { id: "h1", type: "h1", label: "Heading 1", group: "basic", icon: Heading1 },
  { id: "h2", type: "h2", label: "Heading 2", group: "basic", icon: Heading2 },
  { id: "h3", type: "h3", label: "Heading 3", group: "basic", icon: Heading3 },
  { id: "todo", type: "todo", label: "Checklist", group: "basic", icon: CheckSquare },
  { id: "bullet", type: "bullet", label: "Bulleted List", group: "basic", icon: List },
  { id: "number", type: "number", label: "Numbered List", group: "basic", icon: ListOrdered },
  { id: "toggle", type: "toggle", label: "Toggle List", group: "basic", icon: ChevronRight },
  
  { id: "banner-info", type: "banner", label: "Info Banner", group: "advanced", icon: Info, extra: { bannerType: "info" } },
  { id: "banner-warning", type: "banner", label: "Warning Banner", group: "advanced", icon: AlertTriangle, extra: { bannerType: "warning" } },
  { id: "banner-success", type: "banner", label: "Success Banner", group: "advanced", icon: CheckCircle2, extra: { bannerType: "success" } },
  { id: "banner-danger", type: "banner", label: "Danger Banner", group: "advanced", icon: XCircle, extra: { bannerType: "danger" } },
  { id: "code", type: "code", label: "Code Block", group: "advanced", icon: Terminal },
  { id: "quote", type: "quote", label: "Block Quote", group: "advanced", icon: Quote },
  { id: "pullquote", type: "pullquote", label: "Pull Quote", group: "advanced", icon: FileText },
  { id: "file", type: "file", label: "File Attachment", group: "advanced", icon: Paperclip },
  { id: "image", type: "file", label: "Image Attachment", group: "advanced", icon: ImageIcon, extra: { imageOnly: true } },
  { id: "delete", type: "delete" as any, label: "Delete Block", group: "advanced", icon: Trash }
];

// Slash-menu labels live next to the option list rather than inside it so
// BLOCK_OPTIONS stays a plain module constant while the visible text (and the
// text the slash-search matches against) follows the workspace language.
const BLOCK_LABELS: Record<string, [string, string, string]> = {
  paragraph: ["Normal Text", "Bežný text", "Normál szöveg"],
  h1: ["Heading 1", "Nadpis 1", "Címsor 1"],
  h2: ["Heading 2", "Nadpis 2", "Címsor 2"],
  h3: ["Heading 3", "Nadpis 3", "Címsor 3"],
  todo: ["Checklist", "Zoznam úloh", "Teendőlista"],
  bullet: ["Bulleted List", "Odrážkový zoznam", "Felsorolás"],
  number: ["Numbered List", "Číslovaný zoznam", "Számozott lista"],
  toggle: ["Toggle List", "Rozbaľovací zoznam", "Lenyíló lista"],
  "banner-info": ["Info Banner", "Informačný banner", "Információs sáv"],
  "banner-warning": ["Warning Banner", "Varovný banner", "Figyelmeztető sáv"],
  "banner-success": ["Success Banner", "Banner úspechu", "Sikeres sáv"],
  "banner-danger": ["Danger Banner", "Banner nebezpečenstva", "Veszély sáv"],
  code: ["Code Block", "Blok kódu", "Kódblokk"],
  quote: ["Block Quote", "Citát", "Idézet"],
  pullquote: ["Pull Quote", "Zvýraznený citát", "Kiemelt idézet"],
  file: ["File Attachment (/file)", "Priložiť súbor (/file)", "Fájl csatolása (/file)"],
  image: ["Image Attachment (/image)", "Priložiť obrázok (/image)", "Kép csatolása (/image)"],
  delete: ["Delete Block", "Odstrániť blok", "Blokk törlése"],
};

export const BlockBannerIcon: React.FC<{ color: string; variant: string; className?: string }> = ({
  color,
  variant,
  className = "h-5 w-5",
}) => {
  const iconClass = `${className} shrink-0 select-none ${variant === "saturated" ? "text-white" : ""}`;
  const colorClass = variant === "saturated" ? "" : (
    color === "yellow" ? "text-amber-500" :
    color === "green" ? "text-emerald-500" :
    color === "red" ? "text-rose-500" :
    color === "purple" ? "text-purple-500" :
    color === "orange" ? "text-orange-500" :
    color === "gray" ? "text-slate-500" :
    "text-blue-500"
  );
  const finalClass = `${iconClass} ${colorClass}`;
  if (color === "yellow") return <AlertTriangle className={finalClass} />;
  if (color === "green") return <CheckCircle2 className={finalClass} />;
  if (color === "red") return <XCircle className={finalClass} />;
  return <Info className={finalClass} />;
};

/** `node` portaled into `target` when one is given, else in place. */
const inTarget = (target: HTMLElement | null | undefined, node: React.ReactElement) =>
  target ? createPortal(node, target) : node;

export const BlockEditor: React.FC<BlockEditorProps> = ({
  initialBlocks,
  onChange,
  systemLanguage = "en",
  fillHeight = false,
  compact = false,
  readOnly = false,
  placeholder,
  showMarkdownExport = true,
  exportTitle,
  onUploadFile,
  onPreviewFile,
  insertFileSignal,
  onInsertFileHandled,
  onOpenFullscreen,
  fullscreenLabel,
  toolbarTarget,
}) => {
  const t = (en: string, sk: string, hu: string) => systemLanguage === "sk" ? sk : systemLanguage === "hu" ? hu : en;
  /** The Attach / Copy .md / Export .md / Fullscreen buttons: boxed above the blocks, or quiet in the host's header. */
  const barBtn = toolbarTarget
    ? "inline-flex h-8 items-center gap-1.5 px-2.5 rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-900 disabled:opacity-40 disabled:cursor-not-allowed transition-colors text-caption font-semibold cursor-pointer"
    : "inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-200 bg-white/95 hover:bg-slate-50 text-slate-600 hover:text-slate-900 disabled:opacity-40 disabled:cursor-not-allowed transition-colors text-micro font-semibold cursor-pointer shadow-2xs";
  const barIcon = toolbarTarget ? "size-3.5 shrink-0" : "h-3 w-3 shrink-0";
  const [blocks, setBlocks] = useState<EditorBlock[]>(() => {
    if (initialBlocks && initialBlocks.length > 0) return initialBlocks;
    return DEFAULT_BLOCKS;
  });
  const [copiedMarkdown, setCopiedMarkdown] = useState(false);
  const copiedTimerRef = useRef<number | null>(null);
  const fileUploadInputRef = useRef<HTMLInputElement | null>(null);
  const pendingTargetBlockIdRef = useRef<string | null>(null);
  const lastInsertNonceRef = useRef<number | null>(null);
  const [uploadingCount, setUploadingCount] = useState(0);
  const [editorDragOver, setEditorDragOver] = useState(false);

  const makeFileBlock = (id: string, uploaded: TaskFile): EditorBlock => ({
    id,
    type: "file",
    content: "",
    fileId: uploaded.id,
    fileName: uploaded.fileName,
    fileUrl: uploaded.url,
    fileMime: uploaded.mimeType,
    fileSize: uploaded.sizeBytes,
    fileIsImage: uploaded.isImage,
  });

  const makeEmptyParagraph = (): EditorBlock => ({
    id: `b-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    type: "paragraph",
    content: "",
  });

  const isBlockEmptyParagraph = (b: EditorBlock | undefined): boolean =>
    Boolean(
      b &&
        b.type === "paragraph" &&
        !b.content.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim(),
    );

  const appendOrReplaceFileBlock = (uploaded: TaskFile, replaceBlockId?: string | null) => {
    setBlocks((prev) => {
      if (replaceBlockId && prev.some((b) => b.id === replaceBlockId)) {
        const replaced = prev.map((b) => (b.id === replaceBlockId ? makeFileBlock(b.id, uploaded) : b));
        const idx = replaced.findIndex((b) => b.id === replaceBlockId);
        if (idx === replaced.length - 1) {
          return [...replaced, makeEmptyParagraph()];
        }
        return replaced;
      }
      const nextBlock = makeFileBlock(
        `b-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        uploaded,
      );
      if (prev.length > 0 && isBlockEmptyParagraph(prev[prev.length - 1])) {
        const copy = [...prev];
        copy.splice(copy.length - 1, 0, nextBlock);
        return copy;
      }
      return [...prev, nextBlock, makeEmptyParagraph()];
    });
  };

  const handleUploadFiles = async (incoming: FileList | File[], replaceBlockId?: string | null) => {
    if (readOnly || !onUploadFile) return;
    const files = Array.from(incoming);
    if (files.length === 0) return;
    let targetId = replaceBlockId ?? null;
    setUploadingCount((c) => c + files.length);
    try {
      for (const file of files) {
        const uploaded = await onUploadFile(file);
        if (uploaded) {
          appendOrReplaceFileBlock(uploaded, targetId);
          targetId = null;
        }
      }
    } finally {
      setUploadingCount((c) => Math.max(0, c - files.length));
    }
  };

  useEffect(() => {
    if (!insertFileSignal || insertFileSignal.nonce === lastInsertNonceRef.current) return;
    lastInsertNonceRef.current = insertFileSignal.nonce;
    appendOrReplaceFileBlock(insertFileSignal.file);
    onInsertFileHandled?.(insertFileSignal.nonce);
  }, [insertFileSignal?.nonce]);
  useEffect(() => () => {
    if (copiedTimerRef.current) window.clearTimeout(copiedTimerRef.current);
  }, []);

  const hasMarkdownContent = useMemo(
    () =>
      showMarkdownExport &&
      blocks.some((b) => {
        if (
          b.type === "code" ||
          b.type === "banner" ||
          b.type === "todo" ||
          b.type === "bullet" ||
          b.type === "number" ||
          b.type === "file"
        ) {
          return true;
        }
        if (b.content && htmlToText(b.content).trim().length > 0) return true;
        if (b.type === "toggle" && b.toggleContent && htmlToText(b.toggleContent).trim().length > 0) {
          return true;
        }
        return false;
      }),
    [blocks, showMarkdownExport],
  );

  const handleCopyMarkdown = async () => {
    const markdown = showMarkdownExport ? blocksToMarkdown(blocks) : "";
    if (!markdown) return;
    let copied = false;
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(markdown);
        copied = true;
      } catch {
        // Fallback for non-HTTPS LAN origins
      }
    }
    if (!copied && typeof document !== "undefined") {
      const ta = document.createElement("textarea");
      ta.value = markdown;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        copied = document.execCommand("copy");
      } finally {
        document.body.removeChild(ta);
      }
    }
    if (copied) {
      setCopiedMarkdown(true);
      if (copiedTimerRef.current) window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = window.setTimeout(() => setCopiedMarkdown(false), 1800);
      (window as any).showToast?.(
        t("Markdown copied to clipboard", "Markdown bol skopírovaný do schránky", "Markdown a vágólapra másolva"),
      );
    }
  };

  const handleDownloadMarkdown = () => {
    const markdown = showMarkdownExport ? blocksToMarkdown(blocks) : "";
    if (!markdown || typeof document === "undefined") return;
    const blob = new Blob([`${markdown}\n`], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = exportMarkdownFilename(exportTitle);
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  // Track the ID of the block that should be focused
  const [focusBlockId, setFocusBlockId] = useState<string | null>(null);
  
  // Selection toolbar state (fixed viewport coordinates so drawer/modal overflow never clips)
  const [showToolbar, setShowToolbar] = useState(false);
  const [toolbarCoords, setToolbarCoords] = useState({ top: 0, left: 0 });
  const containerRef = useRef<HTMLDivElement | null>(null);

  // Several blocks selected at once (drag across blocks, second Ctrl+A): see useBlockSelection.
  const { selectedIds: selectedBlockIds } = useBlockSelection({
    containerRef,
    blocks,
    setBlocks,
    readOnly,
    focusBlock: setFocusBlockId,
    makeEmptyParagraph,
    makeId: () => makeEmptyParagraph().id,
  });

  // Block menu/popover state (fixed viewport coordinates, portaled to document.body)
  const [activeMenuBlockId, setActiveMenuBlockId] = useState<string | null>(null);
  const [slashQuery, setSlashQuery] = useState("");
  const [selectedMenuIndex, setSelectedMenuIndex] = useState(0);
  const [menuPos, setMenuPos] = useState<{ left: number; top?: number; bottom?: number; maxHeight: number } | null>(null);
  const blockRowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const menuPopoverRef = useRef<HTMLDivElement | null>(null);
  const didMountRef = useRef(false);

  const filteredOptions = BLOCK_OPTIONS
    .filter(opt => (opt.id !== "file" && opt.id !== "image") || Boolean(onUploadFile))
    .map(opt => {
      const label = BLOCK_LABELS[opt.id];
      return label ? { ...opt, label: t(label[0], label[1], label[2]) } : opt;
    })
    .filter(opt => {
      const q = foldSearch(slashQuery);
      return foldSearch(opt.label).includes(q) || foldSearch(opt.id).includes(q);
    });

  const basicFiltered = filteredOptions.filter(o => o.group === "basic");
  const advancedFiltered = filteredOptions.filter(o => o.group === "advanced");

  // Reset selected menu index when query changes to prevent out of bounds
  useEffect(() => {
    setSelectedMenuIndex(0);
  }, [slashQuery]);

  // Refs for focusing contenteditable nodes
  const blockRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // Notify parent on user-driven block changes (skip initial mount so untouched drafts stay clean)
  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true;
      return;
    }
    onChange(blocks);
  }, [blocks]);

  // Anchor the slash/format popover to the active block row in viewport coordinates
  useLayoutEffect(() => {
    if (!activeMenuBlockId) {
      setMenuPos(null);
      return;
    }
    const updateMenuPos = () => {
      const row = blockRowRefs.current[activeMenuBlockId];
      if (!row) return;
      const r = row.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const menuWidth = Math.min(460, vw - 16);
      const left = Math.max(8, Math.min(r.left, vw - menuWidth - 8));
      const clampedTop = Math.max(8, Math.min(r.bottom + 4, vh - 180));
      const clampedBottom = Math.max(8, Math.min(vh - r.top + 4, vh - 180));
      const belowRaw = vh - r.bottom - 8;
      const aboveRaw = r.top - 8;
      if (belowRaw >= 260 || belowRaw >= aboveRaw) {
        setMenuPos({
          left,
          top: clampedTop,
          maxHeight: Math.max(160, Math.min(vh - clampedTop - 8, vh - 16)),
        });
      } else {
        setMenuPos({
          left,
          bottom: clampedBottom,
          maxHeight: Math.max(160, Math.min(vh - clampedBottom - 8, vh - 16)),
        });
      }
    };
    updateMenuPos();
    window.addEventListener("scroll", updateMenuPos, true);
    window.addEventListener("resize", updateMenuPos);
    return () => {
      window.removeEventListener("scroll", updateMenuPos, true);
      window.removeEventListener("resize", updateMenuPos);
    };
  }, [activeMenuBlockId]);

  // Dismiss slash menu when clicking outside both the editor block and the portaled menu
  useEffect(() => {
    if (!activeMenuBlockId) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (menuPopoverRef.current?.contains(target)) return;
      if (blockRowRefs.current[activeMenuBlockId]?.contains(target)) return;
      setActiveMenuBlockId(null);
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [activeMenuBlockId]);

  // Focus block when ID changes
  useEffect(() => {
    if (focusBlockId) {
      const el = blockRefs.current[focusBlockId];
      if (el) {
        el.focus();
        // Move caret to end of block content
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(el);
        range.collapse(false); // collapse to end
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
      setFocusBlockId(null);
    }
  }, [focusBlockId]);

  // Inline formatting selection detection (confined strictly to selections inside this editor)
  const handleEditorSelectionChange = () => {
    if (readOnly) {
      setShowToolbar(false);
      return;
    }
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0 || !selection.toString().trim()) {
      setShowToolbar(false);
      return;
    }

    const range = selection.getRangeAt(0);
    const container = containerRef.current;
    if (!container || !container.contains(range.commonAncestorContainer)) {
      setShowToolbar(false);
      return;
    }
    const rect = range.getBoundingClientRect();
    const vw = window.innerWidth;
    const toolbarHalf = 160;
    const left = Math.max(8, Math.min(rect.left + rect.width / 2 - toolbarHalf, vw - toolbarHalf * 2 - 8));
    const top = rect.top < 56 ? Math.min(window.innerHeight - 52, rect.bottom + 8) : rect.top - 48;

    setToolbarCoords({ top, left });
    setShowToolbar(true);
  };

  useEffect(() => {
    document.addEventListener("selectionchange", handleEditorSelectionChange);
    return () => {
      document.removeEventListener("selectionchange", handleEditorSelectionChange);
    };
  }, [readOnly]);

  // Modify block content by index
  const updateBlockContent = (id: string, newContent: string) => {
    if (readOnly) return;

    // Auto-convert markdown list/checklist shortcuts as soon as the user types space
    const current = blocks.find(b => b.id === id);
    if (current && (current.type === "paragraph" || current.type === "bullet")) {
      const shortcut = matchListShortcut(newContent, current.type, "space");
      if (shortcut) {
        setBlocks(prev =>
          prev.map(b =>
            b.id === id
              ? {
                  ...b,
                  type: shortcut.type,
                  content: shortcut.content,
                  ...(shortcut.type === "todo" ? { checked: Boolean(shortcut.checked) } : {}),
                }
              : b,
          ),
        );
        if (activeMenuBlockId === id) {
          setActiveMenuBlockId(null);
          setSlashQuery("");
        }
        setFocusBlockId(id);
        return;
      }
    }

    setBlocks(prev => prev.map(b => b.id === id ? { ...b, content: newContent } : b));

    // Check if user typed '/' to trigger formatting options popover
    // Read the text out of an inert document: assigning stored markup to a detached
    // element's innerHTML would still fire <img onerror> handlers.
    const text = htmlToText(newContent);

    // Match '/' followed by characters at the end of the text
    const match = text.match(/\/([^\/\s]*)$/);
    if (match) {
      const query = match[1];
      setSlashQuery(query);
      setActiveMenuBlockId(id);
    } else {
      if (activeMenuBlockId === id) {
        setActiveMenuBlockId(null);
        setSlashQuery("");
      }
    }
  };

  const updateBannerStyle = (id: string, color: string, variant: 'light' | 'saturated') => {
    setBlocks(prev => prev.map(b => b.id === id ? { ...b, bannerColor: color as any, bannerVariant: variant } : b));
  };

  // Insert block below current
  const insertBlockBelow = (currentId: string, type: EditorBlock["type"] = "paragraph", props = {}) => {
    const idx = blocks.findIndex(b => b.id === currentId);
    const newBlock: EditorBlock = {
      id: `b-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
      type,
      content: "",
      ...props
    };

    setBlocks(prev => {
      const copy = [...prev];
      copy.splice(idx + 1, 0, newBlock);
      return copy;
    });

    setFocusBlockId(newBlock.id);
  };

  // Put the caret back into the note when the user clicks the empty area under
  // the last block: reuse that block if it is still an empty paragraph, and open
  // a fresh one otherwise.
  const focusTrailingBlock = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const last = blocks[blocks.length - 1];
    if (!last) return;
    const isEmptyParagraph =
      last.type === "paragraph" &&
      !last.content.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim();
    if (isEmptyParagraph) {
      const el = blockRefs.current[last.id];
      if (el) el.focus();
      setFocusBlockId(last.id);
      return;
    }
    insertBlockBelow(last.id, "paragraph");
  };

  // Delete block and shift focus
  const deleteBlock = (id: string) => {
    if (blocks.length <= 1) {
      // Don't delete last remaining block, just clear it
      setBlocks([{ id: "b-1", type: "paragraph", content: "" }]);
      setFocusBlockId("b-1");
      return;
    }

    const idx = blocks.findIndex(b => b.id === id);
    const focusId = idx > 0 ? blocks[idx - 1].id : blocks[idx + 1].id;

    setBlocks(prev => prev.filter(b => b.id !== id));
    setFocusBlockId(focusId);
    setActiveMenuBlockId(null);
  };

  // Convert block type
  const convertBlockType = (id: string, type: EditorBlock["type"] | "delete", extra = {}) => {
    if (type === "delete") {
      deleteBlock(id);
      setActiveMenuBlockId(null);
      setSlashQuery("");
      setSelectedMenuIndex(0);
      return;
    }

    if (type === "file") {
      setBlocks(prev => prev.map(b => {
        if (b.id === id) {
          let cleanContent = b.content;
          let text = htmlToText(cleanContent);
          const match = text.match(/\/([^\/\s]*)$/);
          if (match) {
            const index = text.lastIndexOf(match[0]);
            if (index !== -1) text = text.slice(0, index);
            cleanContent = escapeHtml(text).replace(/\n/g, "<br>");
          }
          return { ...b, content: cleanContent };
        }
        return b;
      }));
      setActiveMenuBlockId(null);
      setSlashQuery("");
      setSelectedMenuIndex(0);
      if (!readOnly && onUploadFile && fileUploadInputRef.current) {
        pendingTargetBlockIdRef.current = id;
        fileUploadInputRef.current.accept = (extra as any)?.imageOnly ? "image/*" : "*/*";
        fileUploadInputRef.current.click();
      }
      return;
    }

    setBlocks(prev => prev.map(b => {
      if (b.id === id) {
        // Strip out the '/' character and query that triggered the menu (e.g. "/heading")
        let cleanContent = b.content;
        let text = htmlToText(cleanContent);
        const match = text.match(/\/([^\/\s]*)$/);
        if (match) {
          const index = text.lastIndexOf(match[0]);
          if (index !== -1) {
            text = text.slice(0, index);
          }
          cleanContent = escapeHtml(text).replace(/\n/g, "<br>");
        }
        return { ...b, type, content: cleanContent, ...extra };
      }
      return b;
    }));
    setActiveMenuBlockId(null);
    setSlashQuery("");
    setSelectedMenuIndex(0);
    setFocusBlockId(id);
  };

  // Key Event Handlers (Enter to split, Backspace to merge/convert)
  const handleBlockKeyDown = (e: React.KeyboardEvent<HTMLDivElement>, block: EditorBlock, idx: number) => {
    // Intercept keyboard events if the slash command menu is open
    if (activeMenuBlockId === block.id && filteredOptions.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedMenuIndex(prev => (prev + 1) % filteredOptions.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedMenuIndex(prev => (prev - 1 + filteredOptions.length) % filteredOptions.length);
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        const selectedOption = filteredOptions[selectedMenuIndex];
        if (selectedOption) {
          convertBlockType(block.id, selectedOption.type, selectedOption.extra);
        }
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setActiveMenuBlockId(null);
        setSlashQuery("");
        return;
      }
    }

    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      // If code block, enter just inserts a newline in the editor
      if (block.type === "code") {
        document.execCommand("insertHTML", false, "\n");
        return;
      }

      const liveHtml = blockRefs.current[block.id]?.innerHTML ?? block.content;

      // Case 1: Inside a bullet, numbered, or checklist block
      if (isListBlockType(block.type)) {
        if (block.type === "bullet") {
          const bulletUpgrade = matchListShortcut(liveHtml, "bullet", "enter");
          if (bulletUpgrade) {
            const newId = bulletUpgrade.insertNext
              ? `b-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`
              : null;
            setBlocks(prev => {
              const i = prev.findIndex(b => b.id === block.id);
              if (i === -1) return prev;
              const copy = [...prev];
              copy[i] = {
                ...copy[i],
                type: "todo",
                checked: Boolean(bulletUpgrade.checked),
                content: bulletUpgrade.content,
              };
              if (newId) {
                copy.splice(i + 1, 0, {
                  id: newId,
                  type: "todo",
                  checked: false,
                  content: "",
                });
              }
              return copy;
            });
            setFocusBlockId(newId ?? block.id);
            return;
          }
        }
        // Empty list/checklist item: exit the list back to a normal paragraph
        if (isBlockContentEmpty(liveHtml)) {
          setBlocks(prev =>
            prev.map(b =>
              b.id === block.id
                ? { ...b, type: "paragraph", content: "", checked: undefined }
                : b,
            ),
          );
          setFocusBlockId(block.id);
          return;
        }
        // Non-empty list/checklist item: continue with another item of the same type
        insertBlockBelow(block.id, block.type, block.type === "todo" ? { checked: false } : {});
        return;
      }

      // Case 2: Paragraph starting with a list/checklist shortcut marker
      if (block.type === "paragraph") {
        const shortcut = matchListShortcut(liveHtml, "paragraph", "enter");
        if (shortcut) {
          const newId = shortcut.insertNext
            ? `b-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`
            : null;
          setBlocks(prev => {
            const i = prev.findIndex(b => b.id === block.id);
            if (i === -1) return prev;
            const copy = [...prev];
            copy[i] = {
              ...copy[i],
              type: shortcut.type,
              content: shortcut.content,
              ...(shortcut.type === "todo" ? { checked: Boolean(shortcut.checked) } : {}),
            };
            if (newId) {
              copy.splice(i + 1, 0, {
                id: newId,
                type: shortcut.type,
                content: "",
                ...(shortcut.type === "todo" ? { checked: false } : {}),
              });
            }
            return copy;
          });
          setFocusBlockId(newId ?? block.id);
          return;
        }
      }

      insertBlockBelow(block.id, "paragraph");
    }

    if (e.key === "Backspace") {
      const el = blockRefs.current[block.id];
      const cursorAtStart = window.getSelection()?.anchorOffset === 0;

      // If block text is empty, convert block back to paragraph first or merge
      if (el && (isBlockContentEmpty(el.innerHTML) || cursorAtStart)) {
        e.preventDefault();
        
        if (block.type !== "paragraph") {
          // Convert to paragraph first
          setBlocks(prev =>
            prev.map(b =>
              b.id === block.id
                ? { ...b, type: "paragraph", checked: undefined }
                : b,
            ),
          );
          setActiveMenuBlockId(null);
          setSlashQuery("");
          setSelectedMenuIndex(0);
          setFocusBlockId(block.id);
        } else if (idx > 0) {
          // Merge with previous block
          const prevBlock = blocks[idx - 1];
          const prevContent = prevBlock.content;
          const mergedContent = prevContent + block.content;
          
          updateBlockContent(prevBlock.id, mergedContent);
          
          // Delete current block
          setBlocks(prev => prev.filter(b => b.id !== block.id));
          setFocusBlockId(prevBlock.id);
        }
      }
    }

    // Arrow keys traversal
    if (e.key === "ArrowUp" && idx > 0) {
      e.preventDefault();
      setFocusBlockId(blocks[idx - 1].id);
    }
    if (e.key === "ArrowDown" && idx < blocks.length - 1) {
      e.preventDefault();
      setFocusBlockId(blocks[idx + 1].id);
    }
  };

  // Inline formatting helper
  const applyInlineStyle = (command: string, val: string = "") => {
    document.execCommand(command, false, val);
    
    // Sync active block HTML with state
    const activeEl = document.activeElement as HTMLDivElement;
    if (activeEl) {
      const blockId = Object.keys(blockRefs.current).find(key => blockRefs.current[key] === activeEl);
      if (blockId) {
        updateBlockContent(blockId, activeEl.innerHTML);
      }
    }

    handleEditorSelectionChange();
  };

  const applyCustomSpan = (className: string) => {
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed) {
      const range = selection.getRangeAt(0);
      const span = document.createElement("span");
      span.className = className;
      
      try {
        range.surroundContents(span);
      } catch (err) {
        // Fallback insertion
        span.innerText = range.toString();
        range.deleteContents();
        range.insertNode(span);
      }

      // Sync active block HTML with state
      const activeEl = document.activeElement as HTMLDivElement;
      if (activeEl) {
        const blockId = Object.keys(blockRefs.current).find(key => blockRefs.current[key] === activeEl);
        if (blockId) {
          updateBlockContent(blockId, activeEl.innerHTML);
        }
      }
    }
  };

  const getSequentialNumber = (blockId: string) => {
    let count = 0;
    for (const b of blocks) {
      if (b.type === "number") {
        count++;
        if (b.id === blockId) return count;
      } else {
        // Reset count so separate numbered lists restart at 1.
        count = 0;
      }
    }
    return count;
  };

  const isEditorEmpty = blocks.every(
    (b) =>
      b.type === "paragraph" &&
      (b.content || "")
        .replace(/<br\s*\/?>/gi, "")
        .replace(/&nbsp;/gi, " ")
        .replace(/<[^>]*>/g, "")
        .trim() === "",
  );

    return (
    <div
      ref={containerRef}
      tabIndex={readOnly ? undefined : -1}
      onDragOver={(e) => {
        if (!readOnly && onUploadFile && Array.from(e.dataTransfer.types).includes("Files")) {
          e.preventDefault();
          setEditorDragOver(true);
        }
      }}
      onDragLeave={() => setEditorDragOver(false)}
      onDrop={(e) => {
        if (!readOnly && onUploadFile && e.dataTransfer.files?.length) {
          e.preventDefault();
          e.stopPropagation();
          setEditorDragOver(false);
          void handleUploadFiles(e.dataTransfer.files);
        }
      }}
      onPasteCapture={(e) => {
        if (readOnly || !onUploadFile) return;
        const files = e.clipboardData?.files;
        if (files && files.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          void handleUploadFiles(files);
        }
      }}
      className={cn(
        "relative w-full select-text bg-transparent border-none shadow-none p-0 m-0 rounded-xl transition-shadow focus:outline-none",
        selectedBlockIds.length > 0 && "[&_[contenteditable]]:select-none",
        editorDragOver && "ring-2 ring-entity-solid/60 bg-entity-subtle/20",
        fillHeight && "flex flex-col grow"
      )}
    >
      {!readOnly && onUploadFile && (
        <input
          ref={fileUploadInputRef}
          type="file"
          multiple
          data-testid="block-editor-file-input"
          className="hidden"
          onChange={(e) => {
            const targetId = pendingTargetBlockIdRef.current;
            pendingTargetBlockIdRef.current = null;
            if (e.target.files?.length) {
              void handleUploadFiles(e.target.files, targetId);
            }
            e.target.value = "";
          }}
        />
      )}
      
      {/* FLOATING TEXT SELECTION FORMATTING BAR (portaled so overflow containers never clip) */}
      {showToolbar && !readOnly && typeof document !== "undefined" &&
        createPortal(
          <div
            style={{ top: toolbarCoords.top, left: toolbarCoords.left }}
            className="fixed z-[100025] flex items-center gap-1.5 bg-white border border-slate-200 text-slate-700 rounded-2xl px-3 py-2 shadow-2xl animate-in fade-in zoom-in-95 duration-150"
            onMouseDown={(e) => e.preventDefault()} // prevent loss of selection focus
          >
            {/* Style Controls */}
            <button
              type="button"
              onClick={() => applyInlineStyle("bold")}
              className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-500 hover:text-slate-900 transition-colors cursor-pointer animate-none"
              title={t("Bold", "Tučné", "Félkövér")}
            >
              <Bold className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => applyInlineStyle("italic")}
              className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-500 hover:text-slate-900 transition-colors cursor-pointer animate-none"
              title={t("Italic", "Kurzíva", "Dőlt")}
            >
              <Italic className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => applyInlineStyle("underline")}
              className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-500 hover:text-slate-900 transition-colors cursor-pointer animate-none"
              title={t("Underline", "Podčiarknuté", "Aláhúzott")}
            >
              <Underline className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => applyInlineStyle("strikeThrough")}
              className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-500 hover:text-slate-900 transition-colors cursor-pointer animate-none"
              title={t("Strikethrough", "Prečiarknuté", "Áthúzott")}
            >
              <Strikethrough className="h-3.5 w-3.5" />
            </button>

            <div className="h-4 w-px bg-slate-200 mx-1" />

            {/* Inline Code */}
            <button
              type="button"
              onClick={() => applyCustomSpan("bg-slate-100 text-pink-600 px-1 py-0.5 rounded font-mono text-ui")}
              className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-500 hover:text-slate-900 transition-colors cursor-pointer animate-none"
              title={t("Code tag", "Značka kódu", "Kód címke")}
            >
              <Code className="h-3.5 w-3.5" />
            </button>

            {/* Text Color - Quick Palette dropdown */}
            <div className="relative group">
              <button
                type="button"
                className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-500 hover:text-slate-900 transition-colors cursor-pointer animate-none"
                title={t("Text Color", "Farba textu", "Szövegszín")}
              >
                <Palette className="h-3.5 w-3.5" />
              </button>
              <div className="absolute left-1/2 -translate-x-1/2 bottom-full pb-2 hidden group-hover:block z-50">
                <div className="flex bg-white border border-slate-200 p-2 rounded-xl gap-1.5 shadow-xl">
                  <button type="button" onClick={() => applyInlineStyle("foreColor", "#ef4444")} className="h-4 w-4 rounded-full bg-red-500 hover:scale-110 transition-transform cursor-pointer" />
                  <button type="button" onClick={() => applyInlineStyle("foreColor", "#eab308")} className="h-4 w-4 rounded-full bg-yellow-500 hover:scale-110 transition-transform cursor-pointer" />
                  <button type="button" onClick={() => applyInlineStyle("foreColor", "#22c55e")} className="h-4 w-4 rounded-full bg-green-500 hover:scale-110 transition-transform cursor-pointer" />
                  <button type="button" onClick={() => applyInlineStyle("foreColor", "#3b82f6")} className="h-4 w-4 rounded-full bg-blue-500 hover:scale-110 transition-transform cursor-pointer" />
                  <button type="button" onClick={() => applyInlineStyle("foreColor", "#6366f1")} className="h-4 w-4 rounded-full bg-indigo-500 hover:scale-110 transition-transform cursor-pointer" />
                  <button type="button" onClick={() => applyInlineStyle("foreColor", "#0f172a")} className="h-4 w-4 rounded-full bg-slate-950 border border-slate-200 hover:scale-110 transition-transform cursor-pointer" />
                </div>
              </div>
            </div>

            {/* Text Highlight / Highlighter - Quick Palette dropdown */}
            <div className="relative group">
              <button
                type="button"
                className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-500 hover:text-slate-900 transition-colors cursor-pointer animate-none"
                title={t("Highlight Color", "Farba zvýraznenia", "Kiemelés színe")}
              >
                <Highlighter className="h-3.5 w-3.5" />
              </button>
              <div className="absolute left-1/2 -translate-x-1/2 bottom-full pb-2 hidden group-hover:block z-50">
                <div className="flex bg-white border border-slate-200 p-2 rounded-xl gap-1.5 shadow-xl">
                  <button type="button" onClick={() => applyInlineStyle("hiliteColor", "#fef08a")} className="h-4 w-4 rounded-full bg-yellow-200 border border-yellow-300 hover:scale-110 transition-transform cursor-pointer" />
                  <button type="button" onClick={() => applyInlineStyle("hiliteColor", "#bbf7d0")} className="h-4 w-4 rounded-full bg-green-200 border border-green-300 hover:scale-110 transition-transform cursor-pointer" />
                  <button type="button" onClick={() => applyInlineStyle("hiliteColor", "#bfdbfe")} className="h-4 w-4 rounded-full bg-blue-200 border border-blue-300 hover:scale-110 transition-transform cursor-pointer" />
                  <button type="button" onClick={() => applyInlineStyle("hiliteColor", "#fbcfe8")} className="h-4 w-4 rounded-full bg-pink-200 border border-pink-300 hover:scale-110 transition-transform cursor-pointer" />
                  <button type="button" onClick={() => applyInlineStyle("hiliteColor", "#ddd6fe")} className="h-4 w-4 rounded-full bg-purple-200 border border-purple-300 hover:scale-110 transition-transform cursor-pointer" />
                  <button type="button" onClick={() => applyInlineStyle("hiliteColor", "transparent")} className="h-4 w-4 rounded-full bg-white border border-slate-300 hover:scale-110 transition-transform cursor-pointer flex items-center justify-center text-micro text-slate-400 font-bold font-sans">✕</button>
                </div>
              </div>
            </div>

            <div className="h-4 w-px bg-slate-200 mx-1" />

            {/* Link Insertion */}
            <button
              type="button"
              onClick={() => {
                const url = prompt(t("Enter URL link:", "Zadajte URL odkaz:", "Adja meg az URL hivatkozást:"));
                if (url) applyInlineStyle("createLink", url);
              }}
              className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-500 hover:text-slate-900 transition-colors cursor-pointer animate-none"
              title={t("Insert Link", "Vložiť odkaz", "Hivatkozás beszúrása")}
            >
              <Link2 className="h-3.5 w-3.5" />
            </button>
          </div>,
          document.body,
        )}

      {/* MARKDOWN EXPORT & FILE / FULLSCREEN TOOLBAR */}
      {(showMarkdownExport || (!readOnly && onUploadFile) || onOpenFullscreen) && inTarget(toolbarTarget,
        <div
          data-testid="block-editor-export-bar"
          className={cn(
            "flex flex-wrap items-center justify-end select-none",
            toolbarTarget ? "gap-0.5" : cn("gap-1.5", compact ? "mb-1" : "mb-3"),
          )}
        >
          {!readOnly && onUploadFile && (
            <button
              type="button"
              data-testid="block-editor-attach-btn"
              disabled={uploadingCount > 0}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={() => {
                pendingTargetBlockIdRef.current = null;
                if (fileUploadInputRef.current) {
                  fileUploadInputRef.current.accept = "*/*";
                  fileUploadInputRef.current.click();
                }
              }}
              title={t("Attach file (/file)", "Priložiť súbor (/file)", "Fájl csatolása (/file)")}
              className={barBtn}
            >
              {uploadingCount > 0 ? (
                <Loader2 className={cn(barIcon, "animate-spin")} />
              ) : (
                <Paperclip className={barIcon} />
              )}
              <span>{t("Attach file", "Priložiť", "Csatolás")}</span>
            </button>
          )}
          {showMarkdownExport && (
            <>
              <button
                type="button"
                disabled={!hasMarkdownContent}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => void handleCopyMarkdown()}
                title={t("Copy content as Markdown", "Kopírovať obsah ako Markdown", "Tartalom másolása Markdownként")}
                className={barBtn}
              >
                {copiedMarkdown ? (
                  <Check className={cn(barIcon, "text-emerald-600")} />
                ) : (
                  <Copy className={barIcon} />
                )}
                <span>
                  {copiedMarkdown
                    ? t("Copied", "Skopírované", "Másolva")
                    : t("Copy .md", "Kopírovať .md", "Másolás .md")}
                </span>
              </button>
              <button
                type="button"
                disabled={!hasMarkdownContent}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={handleDownloadMarkdown}
                title={t("Download Markdown (.md)", "Stiahnuť ako Markdown (.md)", "Letöltés Markdownként (.md)")}
                className={barBtn}
              >
                <Download className={barIcon} />
                <span>{t("Export .md", "Export .md", "Export .md")}</span>
              </button>
            </>
          )}
          {onOpenFullscreen && (
            <button
              type="button"
              data-testid="block-editor-fullscreen-btn"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={onOpenFullscreen}
              title={fullscreenLabel || t("Fullscreen description", "Celá obrazovka", "Teljes képernyő")}
              className={barBtn}
            >
              <Maximize2 className={barIcon} />
              <span className={toolbarTarget ? "sr-only" : undefined}>{t("Fullscreen", "Celá obrazovka", "Teljes képernyő")}</span>
            </button>
          )}
        </div>,
      )}

      {/* RENDER BLOCKS VERTICAL LIST */}
      <div className={cn(compact ? "space-y-1 pl-9" : "space-y-4")}>
        {blocks.map((block, idx) => {
          const isMenuOpen = !readOnly && activeMenuBlockId === block.id;
          const bannerInfo = block.type === "banner" ? getBannerStyles(block) : null;
          // Selected blocks read as one band: the highlight also fills the gap down to a selected
          // neighbour (the rows are spaced by a margin, which a background cannot paint).
          const isBlockSelected = selectedBlockIds.includes(block.id);
          const joinsPrev = isBlockSelected && idx > 0 && selectedBlockIds.includes(blocks[idx - 1].id);
          const joinsNext = isBlockSelected && idx < blocks.length - 1 && selectedBlockIds.includes(blocks[idx + 1].id);

          return (
            <div
              key={block.id}
              ref={(el) => { blockRowRefs.current[block.id] = el; }}
              {...{ [BLOCK_ROW_ATTR]: block.id }}
              data-block-selected={isBlockSelected ? "true" : undefined}
              data-block-joined-next={joinsNext ? "true" : undefined}
              className={cn(
                "group relative flex items-start gap-2 w-full",
                isBlockSelected && "bg-entity-subtle/70",
                isBlockSelected && !joinsPrev && "rounded-t-md",
                isBlockSelected && !joinsNext && "rounded-b-md",
                joinsNext &&
                  cn(
                    "after:absolute after:inset-x-0 after:top-full after:bg-entity-subtle/70 after:pointer-events-none",
                    compact ? "after:h-1" : "after:h-4",
                  ),
              )}
            >
              {/* LEFT HOVER / FOCUS MENUS CONTAINER */}
              {!readOnly && (
                <div
                  className={cn(
                    "absolute flex items-center opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity z-10 duration-200",
                    compact ? "-left-9 top-1" : "-left-12 top-1.5",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => insertBlockBelow(block.id, "paragraph")}
                    className={cn(
                      "hover:bg-slate-100 text-slate-400 hover:text-slate-600 rounded-md transition-colors cursor-pointer",
                      compact ? "p-0.5" : "p-1",
                    )}
                    title={t("Insert block below", "Vložiť blok nižšie", "Blokk beszúrása alá")}
                  >
                    <Plus className={compact ? "h-3.5 w-3.5" : "h-4 w-4"} />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSlashQuery("");
                      setActiveMenuBlockId(isMenuOpen ? null : block.id);
                    }}
                    className={cn(
                      "hover:bg-slate-100 text-slate-400 hover:text-slate-600 rounded-md transition-colors cursor-pointer",
                      compact ? "p-0.5" : "p-1",
                    )}
                    title={t("Block settings & formats", "Nastavenia a formáty bloku", "Blokk beállításai és formátumai")}
                  >
                    <GripVertical className={compact ? "h-3.5 w-3.5" : "h-4 w-4"} />
                  </button>
                </div>
              )}

              {/* BLOCK TYPE RENDERING STRUCTURE */}
              <div className={cn("flex-1 w-full min-w-0 flex items-start", compact ? "gap-2.5" : "gap-3")}>
                {/* 1. Checklist block */}
                {block.type === "todo" && (
                  <div className="flex items-center pt-1.5 shrink-0 select-none">
                    <input
                      type="checkbox"
                      checked={block.checked || false}
                      disabled={readOnly}
                      onChange={() => {
                        if (readOnly) return;
                        setBlocks(prev => prev.map(b => b.id === block.id ? { ...b, checked: !b.checked } : b));
                      }}
                      className="h-4.5 w-4.5 text-slate-900 border-slate-300 rounded focus:ring-slate-900 cursor-pointer disabled:cursor-default"
                    />
                  </div>
                )}

                {/* 2. Bullet list block */}
                {block.type === "bullet" && (
                  <div className="pt-2.5 shrink-0 select-none">
                    <span className="h-2 w-2 rounded-full bg-slate-900 block" />
                  </div>
                )}

                {/* 3. Numbered list block */}
                {block.type === "number" && (
                  <div className="pt-1 select-none text-ui font-bold text-slate-400 w-5 shrink-0 text-right pr-1 font-heading">
                    {getSequentialNumber(block.id)}.
                  </div>
                )}

                {/* 4. Toggle list block */}
                {block.type === "toggle" && (
                  <button
                    type="button"
                    onClick={() => {
                      setBlocks(prev => prev.map(b => b.id === block.id ? { ...b, toggled: !b.toggled } : b));
                    }}
                    className="pt-1.5 text-slate-400 hover:text-slate-700 shrink-0 select-none cursor-pointer transition-transform"
                    style={{ transform: block.toggled ? "rotate(90deg)" : "rotate(0deg)" }}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                )}

                {/* 5. Banner block icon wrapper */}
                {block.type === "banner" && bannerInfo && (
                  <div className="pt-2.5 shrink-0 select-none">
                    <BlockBannerIcon color={bannerInfo.color} variant={bannerInfo.variant} />
                  </div>
                )}

                {/* 6. Code block language header */}
                {block.type === "code" && (
                  <div className="pt-1.5 shrink-0 select-none">
                    <Terminal className="h-4.5 w-4.5 text-slate-400" />
                  </div>
                )}

                {/* 7. Quote block bar indicator */}
                {block.type === "quote" && (
                  <div className="w-1 self-stretch bg-indigo-500 rounded-full shrink-0 select-none" />
                )}

                {/* EDITABLE WRAPPER FRAME */}
                <div className="flex-1 w-full min-w-0 relative group/banner">
                  {block.type === "file" ? (
                    <TaskInlineFileBlock
                      block={block}
                      readOnly={readOnly}
                      compact={compact}
                      systemLanguage={systemLanguage}
                      onPreview={onPreviewFile}
                      onRemove={() => deleteBlock(block.id)}
                    />
                  ) : (
                  <>
                  <EditableBlock
                    innerRef={(el) => { blockRefs.current[block.id] = el; }}
                    content={block.content}
                    readOnly={readOnly}
                    onChange={(html) => updateBlockContent(block.id, html)}
                    onKeyDown={(e) => handleBlockKeyDown(e, block, idx)}
                    onBlur={(e) => updateBlockContent(block.id, e.currentTarget.innerHTML)}
                    placeholder={
                      block.type === "paragraph"
                        ? (isEditorEmpty && idx === 0
                            ? (placeholder ??
                              t(
                                "Write meeting notes here... (type '/' for commands)",
                                "Napíšte sem poznámky... (napíšte '/' pre príkazy)",
                                "Írja ide a jegyzeteket... (parancsokhoz írjon '/' jelet)",
                              ))
                            : undefined)
                        : block.type === "todo"
                          ? t("To-do", "Úloha", "Teendő")
                          : block.type === "bullet" || block.type === "number"
                            ? t("List item", "Položka zoznamu", "Listaelem")
                            : t("Write block text...", "Napíšte text...", "Írja be a blokk szövegét...")
                    }
                    className={cn(
                      "outline-none text-slate-800 transition-all w-full leading-relaxed select-text empty:before:content-[attr(data-placeholder)] empty:before:text-slate-400 empty:before:pointer-events-none",
                      compact ? "py-0.5" : "py-1",
                      block.type === "paragraph" && "text-body",
                      block.type === "h1" && (compact ? "text-title font-heading font-extrabold text-slate-900 pt-1 pb-0.5 tracking-tight" : "type-page-title text-slate-900 pt-3 pb-1"),
                      block.type === "h2" && (compact ? "text-title-sm font-heading font-bold text-slate-900 pt-1 pb-0.5" : "text-title font-heading font-extrabold text-slate-900 pt-2 pb-1 tracking-tight"),
                      block.type === "h3" && (compact ? "text-body font-heading font-bold text-slate-900 pt-0.5" : "text-title font-heading font-extrabold text-slate-900 pt-1.5 pb-0.5 tracking-tight"),
                      block.type === "h4" && (compact ? "text-ui font-heading font-bold text-slate-800 pt-0.5" : "text-title-sm font-heading font-bold text-slate-800 pt-1 pb-0.5"),
                      block.type === "todo" && cn("text-body", block.checked && "line-through text-slate-400 font-medium"),
                      block.type === "bullet" && "text-body",
                      block.type === "number" && "text-body",
                      block.type === "toggle" && "text-body font-semibold text-slate-800",
                      block.type === "banner" && bannerInfo && cn(
                        "text-ui font-semibold rounded-2xl border w-full relative",
                        compact ? "p-2.5 pr-9" : "p-3.5 pr-10",
                        bannerInfo.classes,
                      ),
                      block.type === "code" && cn(
                        "font-mono text-ui bg-slate-900 text-slate-200 rounded-2xl whitespace-pre overflow-x-auto border border-slate-800 w-full",
                        compact ? "p-3" : "p-4",
                      ),
                      block.type === "quote" && cn(
                        "italic pl-3 text-slate-600 border-l-0 bg-slate-50/50 rounded-r-xl",
                        compact ? "text-ui py-1.5" : "text-body py-2",
                      ),
                      block.type === "pullquote" && cn(
                        "text-center font-heading font-bold text-slate-700 italic border-y border-slate-100 max-w-lg mx-auto",
                        compact ? "py-3 px-3 text-body" : "py-6 px-4 text-title-sm",
                      ),
                    )}
                    style={{
                      textAlign: block.align || "left",
                      minHeight: block.type === "code" ? (compact ? "48px" : "60px") : "24px",
                    }}
                  />
                  </>
                  )}

                  {/* Banner color options popup on top right (visible on hover) */}
                  {block.type === "banner" && bannerInfo && !readOnly && (
                    <div className="absolute right-2 top-1.5 z-30 opacity-0 group-hover/banner:opacity-100 transition-opacity flex items-center gap-1 bg-white border border-slate-200 p-1 rounded-xl shadow-md">
                      <div className="relative group/palette">
                        <button
                          type="button"
                          className="p-1 hover:bg-slate-100 rounded-lg text-slate-500 hover:text-slate-900 transition-colors cursor-pointer"
                          title={t("Banner style options", "Možnosti štýlu panela", "Banner stílus beállításai")}
                        >
                          <Palette className="h-3.5 w-3.5" />
                        </button>
                        {/* 14 colors dropdown panel */}
                        <div className="absolute right-0 top-full mt-1.5 pb-2 hidden group-hover/palette:block z-40">
                          <div className="bg-white border border-slate-200 p-2.5 rounded-xl shadow-xl space-y-2.5 w-52.5 select-none text-left">
                            <div className="type-overline text-slate-400">
                              {t("Light variants", "Svetlé varianty", "Világos változatok")}
                            </div>
                            <div className="grid grid-cols-7 gap-1.5">
                              {BANNER_COLORS.map(c => {
                                const isSelected = bannerInfo.color === c && bannerInfo.variant === "light";
                                return (
                                  <button
                                    key={`light-${c}`}
                                    type="button"
                                    onClick={() => updateBannerStyle(block.id, c, "light")}
                                    className={cn(
                                      "h-5.5 w-5.5 rounded-full cursor-pointer transition-transform hover:scale-115 border",
                                      BANNER_THEMES[c].previewLight,
                                      isSelected ? "ring-2 ring-slate-800 ring-offset-1" : "border-slate-200/50",
                                    )}
                                    title={`${t("Light", "Svetlá", "Világos")} ${c}`}
                                  />
                                );
                              })}
                            </div>

                            <div className="type-overline text-slate-400 pt-1 border-t border-slate-100">
                              {t("Saturated variants", "Sýte varianty", "Telített változatok")}
                            </div>
                            <div className="grid grid-cols-7 gap-1.5">
                              {BANNER_COLORS.map(c => {
                                const isSelected = bannerInfo.color === c && bannerInfo.variant === "saturated";
                                return (
                                  <button
                                    key={`sat-${c}`}
                                    type="button"
                                    onClick={() => updateBannerStyle(block.id, c, "saturated")}
                                    className={cn(
                                      "h-5.5 w-5.5 rounded-full cursor-pointer transition-transform hover:scale-115 border",
                                      BANNER_THEMES[c].previewSat,
                                      isSelected ? "ring-2 ring-slate-800 ring-offset-1" : "border-slate-200/20",
                                    )}
                                    title={`${t("Saturated", "Sýta", "Telített")} ${c}`}
                                  />
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Toggle Content details render */}
                  {block.type === "toggle" && block.toggled && (
                    <div className="pl-6 border-l border-slate-100/80 mt-2 text-ui text-slate-500 font-medium animate-in fade-in slide-in-from-top-1 duration-200">
                      <EditableBlock
                        innerRef={() => {}}
                        content={block.toggleContent || ""}
                        readOnly={readOnly}
                        onChange={(html) => {
                          if (readOnly) return;
                          setBlocks(prev => prev.map(b => b.id === block.id ? { ...b, toggleContent: html } : b));
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault();
                            document.execCommand("insertHTML", false, "\n");
                          }
                        }}
                        onBlur={(e) => {
                          if (readOnly) return;
                          setBlocks(prev => prev.map(b => b.id === block.id ? { ...b, toggleContent: e.currentTarget.innerHTML } : b));
                        }}
                        className="outline-none min-h-5 text-slate-600 font-normal py-0.5 leading-relaxed empty:before:content-[attr(data-placeholder)] empty:before:text-slate-300"
                        placeholder={getTranslation(systemLanguage, "editor.toggle_placeholder")}
                      />
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Portaled slash command / block format menu so overflow containers never clip */}
      {!readOnly && activeMenuBlockId && menuPos && typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuPopoverRef}
            style={{
              position: "fixed",
              left: menuPos.left,
              top: menuPos.top,
              bottom: menuPos.bottom,
              maxHeight: menuPos.maxHeight,
              zIndex: 100020,
            }}
            className="w-[min(28.75rem,calc(100vw-1rem))] overflow-y-auto bg-white border border-slate-200 shadow-2xl rounded-2xl p-1 flex flex-col select-none animate-in fade-in slide-in-from-top-2 duration-150"
            onMouseDown={(e) => e.preventDefault()}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 sm:divide-x divide-slate-100 p-2.5">
              {/* Basic elements column */}
              <div className="space-y-0.5 sm:pr-2">
                <div className="px-2.5 py-1 type-overline text-slate-400 mb-1 border-b border-slate-100/50 pb-1">
                  {t("Basic Elements", "Základné prvky", "Alapelemek")}
                </div>
                {basicFiltered.length === 0 ? (
                  <div className="text-micro text-slate-400 italic px-2.5 py-1.5">{t("No matches", "Žiadne zhody", "Nincs találat")}</div>
                ) : (
                  basicFiltered.map(opt => {
                    const globalIdx = filteredOptions.findIndex(o => o.id === opt.id);
                    const isSelected = globalIdx === selectedMenuIndex;
                    const Icon = opt.icon;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => convertBlockType(activeMenuBlockId, opt.type, opt.extra)}
                        className={cn(
                          "w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-left text-ui font-semibold cursor-pointer transition-colors",
                          isSelected ? "bg-slate-900 text-white" : "text-slate-700 hover:bg-slate-50",
                        )}
                      >
                        <Icon className={cn("h-3.5 w-3.5 shrink-0", isSelected ? "text-white" : "text-slate-400")} />
                        {opt.label}
                      </button>
                    );
                  })
                )}
              </div>

              {/* Advanced elements column */}
              <div className="space-y-0.5 sm:pl-3">
                <div className="px-2.5 py-1 type-overline text-slate-400 mb-1 border-b border-slate-100/50 pb-1">
                  {t("Advanced Elements", "Pokročilé prvky", "Speciális elemek")}
                </div>
                {advancedFiltered.length === 0 ? (
                  <div className="text-micro text-slate-400 italic px-2.5 py-1.5">{t("No matches", "Žiadne zhody", "Nincs találat")}</div>
                ) : (
                  advancedFiltered.map(opt => {
                    const globalIdx = filteredOptions.findIndex(o => o.id === opt.id);
                    const isSelected = globalIdx === selectedMenuIndex;
                    const Icon = opt.icon;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => convertBlockType(activeMenuBlockId, opt.type, opt.extra)}
                        className={cn(
                          "w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-left text-ui font-semibold cursor-pointer transition-colors",
                          isSelected ? "bg-slate-900 text-white" : "text-slate-700 hover:bg-slate-50",
                        )}
                      >
                        <Icon className={cn("h-3.5 w-3.5 shrink-0", isSelected ? "text-white" : "text-slate-400")} />
                        {opt.label}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* Clicking the empty space below the blocks continues writing, the way a
          plain textarea would. */}
      {fillHeight && !readOnly && (
        <div
          className={cn("flex-1 cursor-text", compact ? "min-h-24" : "min-h-7")}
          onMouseDown={focusTrailingBlock}
        />
      )}
    </div>
  );
};

export default BlockEditor;
