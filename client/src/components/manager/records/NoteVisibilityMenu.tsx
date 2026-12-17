import { Check, ChevronDown, Lock, Users } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Anchored } from "@/components/common/Anchored";
import type { LinkVisibility } from "@/data/links";
import { tx } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const VISIBILITY_OPTIONS: readonly {
  value: LinkVisibility;
  labelKey: string;
  Icon: typeof Lock;
}[] = [
  { value: "private", labelKey: "仅自己可见", Icon: Lock },
  { value: "team", labelKey: "亲友团可见", Icon: Users },
];

export function NoteVisibilityMenu({
  value,
  teamName,
  variant = "page",
  noteId,
  disabled = false,
  onChange,
}: {
  value: LinkVisibility;
  teamName: string;
  variant?: "row" | "page";
  noteId?: string;
  disabled?: boolean;
  onChange: (next: LinkVisibility) => void | Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const isTeam = value === "team";
  const shortLabel = isTeam ? tx("亲友团") : tx("仅自己");
  const fullLabel = isTeam ? tx("亲友团可见") : tx("仅自己可见");
  const label = variant === "row" ? shortLabel : fullLabel;

  useEffect(() => {
    if (!open) return;
    const active = menuRef.current?.querySelector<HTMLButtonElement>(
      '[aria-checked="true"]'
    );
    (active ?? menuRef.current?.querySelector("button"))?.focus();
  }, [open]);

  const pick = async (next: LinkVisibility) => {
    setOpen(false);
    if (next === value || busy || disabled) return;
    setBusy(true);
    try {
      await onChange(next);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        ref={btn}
        type="button"
        disabled={disabled || busy}
        data-note-visibility={variant === "row" ? noteId : undefined}
        data-note-page-visibility={variant === "page" ? "" : undefined}
        data-visibility={value}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${tx("谁能看到")}：${fullLabel}`}
        title={tx("修改可见范围")}
        onClick={() => setOpen(v => !v)}
        className={cn(
          variant === "row"
            ? "inline-flex h-6 min-w-[6rem] shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-2 text-[11.5px] transition-colors disabled:opacity-40 focus-visible:outline-cinnabar-text"
            : "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-2 text-[12px] transition-colors disabled:opacity-40 focus-visible:outline-cinnabar-text",
          open
            ? isTeam
              ? "bg-jade/[0.20] text-jade"
              : "bg-paper/[0.09] text-paper"
            : isTeam
              ? "bg-jade/[0.11] text-jade hover:bg-jade/[0.18]"
              : variant === "row"
                ? "text-paper-3 hover:bg-paper/[0.07] hover:text-paper"
                : "text-paper-2 hover:bg-paper/[0.06] hover:text-paper"
        )}
      >
        {isTeam ? (
          <Users
            className={
              variant === "row" ? "h-3 w-3 shrink-0" : "h-3.5 w-3.5 shrink-0"
            }
            aria-hidden="true"
          />
        ) : (
          <Lock
            className={cn(
              variant === "row" ? "h-3 w-3 shrink-0" : "h-3.5 w-3.5 shrink-0",
              variant === "page" && !open && "text-paper-3"
            )}
            aria-hidden="true"
          />
        )}
        <span
          className={
            variant === "row" ? "min-w-0 flex-1 text-left" : undefined
          }
        >
          {label}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={cn(
            "h-3 w-3 shrink-0 opacity-55 transition-transform duration-150",
            open && "rotate-180 opacity-100"
          )}
        />
      </button>
      <Anchored
        anchor={btn}
        open={open}
        onClose={() => setOpen(false)}
        width={244}
        maxHeight={180}
        align={variant === "row" ? "end" : "start"}
        label={tx("谁能看到")}
        role="presentation"
        className="rounded-lg"
      >
        <div
          ref={menuRef}
          role="menu"
          aria-label={tx("谁能看到")}
          onKeyDown={e => {
            if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
            e.preventDefault();
            const items = Array.from(
              menuRef.current?.querySelectorAll<HTMLButtonElement>(
                '[role="menuitemradio"]'
              ) ?? []
            );
            if (!items.length) return;
            const i = items.indexOf(
              document.activeElement as HTMLButtonElement
            );
            const step = e.key === "ArrowDown" ? 1 : -1;
            items[(i + step + items.length) % items.length]?.focus();
          }}
          className="p-1"
        >
          {VISIBILITY_OPTIONS.map(({ value: optValue, labelKey, Icon }) => {
            const active = value === optValue;
            const hint =
              optValue === "team"
                ? tx("「{0}」成员可见", teamName)
                : tx("仅你本人可看");
            return (
              <button
                key={optValue}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => void pick(optValue)}
                className={cn(
                  "flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-paper/[0.07] hover:text-paper focus-visible:bg-paper/[0.07] focus-visible:text-paper focus-visible:outline-none",
                  active ? "text-paper" : "text-paper-2"
                )}
              >
                <Icon
                  className={cn(
                    "h-3.5 w-3.5 shrink-0",
                    optValue === "team" && active
                      ? "text-jade"
                      : "text-paper-3"
                  )}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1">
                  <span className="block whitespace-nowrap text-[12.5px] leading-tight">
                    {tx(labelKey)}
                  </span>
                  <span className="mt-0.5 block truncate text-[11px] leading-tight text-paper-3">
                    {hint}
                  </span>
                </span>
                {active && (
                  <Check
                    className="h-3.5 w-3.5 shrink-0 text-cinnabar-text"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </div>
      </Anchored>
    </>
  );
}
