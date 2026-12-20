"use client";

import { useI18n } from "../i18n-provider";
import { Icon } from "../icons";
import { editionLabel, useEditionRoute } from "../edition-picker";
import type { EditionId, PublicEdition } from "@/lib/editions";

export type ModelOption = { id: string; name: string; provider: string };

export type ModelChoice = {
  editions: PublicEdition[];
  edition: EditionId;
  onEdition: (id: EditionId) => void;
  models: ModelOption[];
  modelId: string | null;
  onModel: (id: string) => void;
  fallbackModel: string | null;
};

/** "Model: NEXORA 3.5 · Gemini 2.5 Flash" — the accessible name of the current choice. */
export function useModelLabel({ editions, edition, models, modelId }: Pick<ModelChoice, "editions" | "edition" | "models" | "modelId">) {
  const { t } = useI18n();
  const model = models.find((m) => m.id === modelId);
  return {
    title: editions.length > 0 ? editionLabel(edition) : t("app.name"),
    model,
    label: `${t("chat.model")}: ${editions.length > 0 ? editionLabel(edition) : t("app.name")}${model ? ` · ${model.name}` : ""}`,
  };
}

/**
 * The edition and exact-model choices, as radio menu items. Shown inside the header's
 * "•••" menu; provider names and fallback details only appear here.
 */
export function ModelOptions({ editions, edition, onEdition, models, modelId, onModel, fallbackModel, onPicked }: ModelChoice & { onPicked: () => void }) {
  const { t } = useI18n();
  const route = useEditionRoute();
  const pick = (fn: () => void) => {
    fn();
    onPicked();
  };
  return (
    <>
      {editions.length > 0 && (
        <>
          <div className="px-3 pb-1 pt-2 text-xs font-medium text-subtle">{t("edition.label")}</div>
          {editions.map((e) => (
            <Option key={e.id} checked={e.id === edition} title={editionLabel(e.id)} detail={route(e, fallbackModel)} onSelect={() => pick(() => onEdition(e.id))} />
          ))}
          <div className="my-1.5 h-px bg-line" role="separator" />
        </>
      )}
      <div className="px-3 pb-1 pt-1 text-xs font-medium text-subtle">{t("chat.model")}</div>
      {models.map((m) => (
        <Option key={m.id} checked={m.id === modelId} title={m.name} detail={m.provider} onSelect={() => pick(() => onModel(m.id))} />
      ))}
    </>
  );
}

function Option({ checked, title, detail, onSelect }: { checked: boolean; title: string; detail: string; onSelect: () => void }) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={checked}
      onClick={onSelect}
      className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-start hover:bg-hover focus:bg-hover focus:outline-none"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium"><bdi>{title}</bdi></span>
        <span className="block text-xs leading-snug text-muted"><bdi>{detail}</bdi></span>
      </span>
      <span className={`shrink-0 text-accent ${checked ? "" : "invisible"}`}><Icon.Check size={16} /></span>
    </button>
  );
}
