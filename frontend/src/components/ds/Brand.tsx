import { DatumSymbol } from "./DatumLogo";

/** La marque de la console : symbole de DATUM Academy et nom de l'école (D-78). */
export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2.5 type-title-sm font-semibold tracking-[-0.01em] text-foreground">
      <span
        aria-hidden="true"
        className="inline-flex size-7 items-center justify-center rounded-lg bg-brand-blue text-white"
      >
        <DatumSymbol className="size-4" />
      </span>
      {/* Menu réduit : le symbole seul ; le nom reste lu par les lecteurs d'écran. */}
      <span className={compact ? "sr-only" : undefined}>DATUM Academy</span>
    </span>
  );
}
