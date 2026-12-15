import { useEffect, useRef } from "react";
import type { RefObject } from "react";

type Ref = RefObject<HTMLElement | null>;

/**
 * Close a dropdown / popover / floating panel when the user presses outside it or hits Escape.
 *
 * `refs` is every element that counts as "inside": the panel, and the button that opens it (so the
 * button's own click still toggles instead of closing on press and re-opening on click).
 *
 * - Listens in the capture phase, so a parent that stops propagation (draggable cards, grids) cannot hide the press.
 * - Registers one tick late, so the click that opened the panel cannot close it again.
 * - `onDismiss` may change every render; the latest one is always called without re-subscribing.
 * - A press on something React already removed from the page (e.g. a row that re-rendered) is not "outside".
 * - Escape is ignored while the key event was already handled (`defaultPrevented`) by a nested control.
 */
export function useOutsideDismiss(
    open: boolean,
    refs: Ref | Ref[],
    onDismiss: () => void,
    options: { escape?: boolean } = {},
): void {
    const latest = useRef({ refs, onDismiss });
    latest.current = { refs, onDismiss };
    const escape = options.escape !== false;

    useEffect(() => {
        if (!open) return;
        const onPress = (e: Event) => {
            const target = e.target as Node | null;
            if (!target || !target.isConnected) return;
            const list = Array.isArray(latest.current.refs) ? latest.current.refs : [latest.current.refs];
            if (list.some((r) => r.current?.contains(target))) return;
            latest.current.onDismiss();
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape" && !e.defaultPrevented) latest.current.onDismiss();
        };
        const id = window.setTimeout(() => {
            document.addEventListener("pointerdown", onPress, true);
            if (escape) document.addEventListener("keydown", onKey);
        }, 0);
        return () => {
            window.clearTimeout(id);
            document.removeEventListener("pointerdown", onPress, true);
            document.removeEventListener("keydown", onKey);
        };
    }, [open, escape]);
}

/**
 * Spread onto a full-screen backdrop (`<div className="fixed inset-0 …" {...backdropDismiss(close)}>`) so a press
 * on the dimmed area closes the modal. Only a press that STARTS on the backdrop counts, so selecting text inside
 * the panel and releasing outside it does not close anything. Use it for read-only modals and pickers; a form
 * that holds typed input or a confirm prompt must not use it.
 */
export function backdropDismiss(onClose: () => void) {
    return {
        onMouseDown: (e: { target: EventTarget; currentTarget: EventTarget }) => {
            if (e.target === e.currentTarget) onClose();
        },
    };
}
