"use client";

import { useI18n } from "./i18n-provider";
import { Icon } from "./icons";
import { Menu } from "./ui";
import { EDITIONS, type EditionId, type PublicEdition } from "@/lib/editions";

/** "NEXORA 3.5" etc. Edition numbers are product labels, not model names. */
export const editionLabel = (id: EditionId) => `NEXORA ${id}`;

/** Honest description of what an edition runs on. */
export function useEditionRoute() {
  const { t } = useI18n();
  return (e: PublicEdition | undefined, fallbackModel?: string | null) =>
    e?.model ? t("edition.runsOn", { model: e.model.name }) : t("edition.fallback", { model: fallbackModel ?? t("edition.defaultModel") });
}

/** Segmented edition selector (welcome screen). */
export function EditionSegments({ editions, value, onChange }: { editions: PublicEdition[]; value: EditionId; onChange: (id: EditionId) => void }) {
  const { t } = useI18n();
  const route = useEditionRoute();
  const current = editions.find((e) => e.id === value);
  return (
    <div>
      <div role="radiogroup" aria-label={t("edition.label")} className="mx-auto flex w-fit max-w-full flex-wrap justify-center gap-1 rounded-full border border-white/10 bg-white/5 p-1 backdrop-blur">
        {(editions.length ? editions.map((e) => e.id) : EDITIONS).map((id) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={value === id}
            aria-label={editionLabel(id)}
            onClick={() => onChange(id)}
            className={`min-w-12 rounded-full px-3 py-1.5 text-sm font-medium tabular-nums transition ${value === id ? "bg-white text-neutral-900 shadow" : "text-white/70 hover:bg-white/10 hover:text-white"}`}
          >
            {id}
          </button>
        ))}
      </div>
      <p className="mt-2 text-center text-xs text-white/55" data-testid="edition-route">
        <bdi>{editionLabel(value)}</bdi> · {route(current)}
      </p>
    </div>
  );
}

/** Compact dropdown for the chat header. */
export function EditionMenu({ editions, value, onChange, fallbackModel, disabled }: {
  editions: PublicEdition[]; value: EditionId; onChange: (id: EditionId) => void; fallbackModel: string | null; disabled?: boolean;
}) {
  const { t } = useI18n();
  const route = useEditionRoute();
  const current = editions.find((e) => e.id === value);
  return (
    <div className={`shrink-0 ${disabled ? "pointer-events-none opacity-60" : ""}`} title={route(current, fallbackModel)}>
      <Menu
        label={`${t("edition.label")}: ${editionLabel(value)}`}
        align="start"
        triggerClassName="!w-auto gap-1 px-2 sm:px-2.5"
        trigger={
          <span className="flex items-center gap-1 whitespace-nowrap text-[0.95rem] font-semibold text-fg">
            {/* Phones show just the number; the full name is in the button's accessible label. */}
            <bdi><span className="max-sm:hidden">NEXORA </span>{value}</bdi>
            {!current?.model && <span className="rounded-full bg-soft px-1.5 py-px text-[0.65rem] font-medium uppercase tracking-wide text-subtle max-[380px]:hidden">{t("edition.fallbackBadge")}</span>}
            <Icon.Chevron size={14} className="text-subtle" />
          </span>
        }
        items={editions.map((e) => ({
          label: `${editionLabel(e.id)} — ${route(e, fallbackModel)}${e.id === value ? " ✓" : ""}`,
          onSelect: () => onChange(e.id),
        }))}
      />
    </div>
  );
}
