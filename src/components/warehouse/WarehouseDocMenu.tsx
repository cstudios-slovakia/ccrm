import React, { useEffect, useRef, useState } from "react";
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, ChevronDown, FilePlus2 } from "lucide-react";
import type { Language } from "../../utils/translations";

type T = (en: string, sk: string, hu: string) => string;

/** One "New document" menu replacing the three coloured Receipt / Issue / Transfer buttons. */
export function WarehouseDocMenu({
  t,
  onReceipt,
  onIssue,
  onTransfer,
}: {
  t: T;
  onReceipt: () => void;
  onIssue: () => void;
  onTransfer: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close, true);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close, true);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const items = [
    { icon: ArrowDownLeft, accent: "text-emerald-600", label: t("Receipt (PRI)", "Príjemka (PRI)", "Bevételezés"), run: onReceipt },
    { icon: ArrowUpRight, accent: "text-entity-text", label: t("Issue (VYD)", "Výdajka (VYD)", "Kiadás"), run: onIssue },
    { icon: ArrowLeftRight, accent: "text-gray-500", label: t("Transfer", "Prevodka", "Átadás"), run: onTransfer },
  ];

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex items-center gap-2 px-4 py-2.5 bg-white hover:bg-gray-50 text-gray-700 border border-gray-200 rounded-lg text-ui font-semibold shadow-xs transition cursor-pointer whitespace-nowrap"
      >
        <FilePlus2 className="w-4 h-4" />
        <span>{t("New document", "Nový doklad", "Új bizonylat")}</span>
        <ChevronDown className={`w-4 h-4 text-gray-400 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full mt-1.5 z-50 min-w-48 rounded-lg border border-gray-200 bg-white p-1 shadow-lg">
          {items.map(({ icon: Icon, accent, label, run }) => (
            <button
              key={label}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                run();
              }}
              className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-ui font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer whitespace-nowrap"
            >
              <Icon className={`w-4 h-4 ${accent}`} />
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Slovak 1 / 2-4 / 5+ (and en/hu one / other) noun-form picker. */
export function pluralForm(n: number, lang: Language | string, one: string, few: string, many: string): string {
  if (lang === "sk" || lang === "cs") {
    const a = Math.abs(n);
    return a === 1 ? one : a >= 2 && a <= 4 ? few : many;
  }
  return Math.abs(n) === 1 ? one : many;
}
