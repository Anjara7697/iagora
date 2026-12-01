"use client";

import { Alert, Button, buttonVariants, Checkbox, CheckboxGroup, Chip, ColorArea, ColorField, ColorPicker, ColorSlider, ColorSwatch, Description, Input, Label, Link as HeroLink, Tabs, ListBox, Select, Spinner, TextArea, ToggleButton } from "@heroui/react";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { Children, cloneElement, isValidElement, useCallback, useId, useRef, useState, type ComponentProps, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { cx } from "./layout";

type ButtonProps = ComponentProps<typeof Button>;

/**
 * Bouton HeroUI : toutes les propriétés du `Button` (variant, size, color, isIconOnly, onPress, ref…)
 * sont acceptées. Raccourcis : `onClick` (appelé sans événement) et `disabled`.
 * Par défaut neutre (« tertiary ») et `type="button"` ; « primary » pour l'action de l'écran.
 * `keyShortcuts` : raccourci clavier annoncé aux lecteurs d'écran (`aria-keyshortcuts`, voir `useShortcuts`).
 */
export function Btn({
  variant = "tertiary",
  type = "button",
  onClick,
  onPress,
  disabled,
  isDisabled,
  keyShortcuts,
  pending,
  children,
  ...rest
}: Omit<ButtonProps, "onClick" | "children"> & {
  onClick?: () => void;
  disabled?: boolean;
  keyShortcuts?: string;
  /**
   * Action en cours (règle 9) : indicateur dans le bouton, libellé conservé, bouton inactif (`data-busy`). Pas
   * d'`isPending` React Aria : son annonce vocale ajoute un élément que l'audit axe refuse ; la fin de l'action est
   * annoncée par son Toast ou son état.
   */
  pending?: boolean;
  children?: ReactNode;
}) {
  const keysRef = useKeyShortcuts(keyShortcuts);
  return (
    <Button
      ref={keysRef}
      variant={variant}
      type={type}
      isDisabled={(isDisabled ?? disabled) || pending}
      data-busy={pending || undefined}
      onPress={onClick || onPress ? (e) => { onPress?.(e); onClick?.(); } : undefined}
      {...rest}
    >
      {/* Décoratif : masqué aux lecteurs d'écran (le Spinner HeroUI a le rôle « status »). */}
      {pending && (
        <span aria-hidden="true" className="inline-flex">
          <Spinner size="sm" color="current" />
        </span>
      )}
      {children}
    </Button>
  );
}

/**
 * Pose `aria-keyshortcuts` sur l'élément rendu : le `Button` de React Aria ne transmet pas cet attribut au DOM.
 * À donner en `ref`.
 */
export function useKeyShortcuts(value: string | undefined) {
  return useCallback(
    (el: HTMLElement | null) => {
      if (!el) return;
      if (value) el.setAttribute("aria-keyshortcuts", value);
      else el.removeAttribute("aria-keyshortcuts");
    },
    [value],
  );
}

/** Ligne cliquable d'une liste (file, conversations) : bouton HeroUI sur toute la largeur, `aria-current` si sélectionnée. */
export function RowButton({
  selected,
  onClick,
  onPress,
  className,
  ...rest
}: Omit<ButtonProps, "onClick" | "variant"> & { selected: boolean; onClick?: () => void }) {
  return (
    <Button
      variant={selected ? "secondary" : "ghost"}
      aria-current={selected ? "true" : undefined}
      onPress={onClick || onPress ? (e) => { onPress?.(e); onClick?.(); } : undefined}
      className={cx("h-auto w-full items-start justify-start text-left whitespace-normal", typeof className === "string" ? className : undefined)}
      {...rest}
    />
  );
}

/** Lien qui a l'apparence d'un bouton (navigation, pas action). */
export function LinkButton({
  href,
  variant = "tertiary",
  size = "md",
  className,
  children,
  ...rest
}: {
  href: string;
  variant?: "primary" | "secondary" | "tertiary" | "outline" | "ghost" | "danger" | "danger-soft";
  size?: "sm" | "md";
  className?: string;
  children: ReactNode;
} & Omit<ComponentProps<typeof Link>, "href" | "className" | "children">) {
  return (
    <Link href={href} className={buttonVariants({ variant, size, className })} {...rest}>
      {children}
    </Link>
  );
}

/**
 * Retour à l'écran précédent (NAV-04) : un seul lien de retour dans toute la console, discret, au-dessus de l'en-tête.
 * La flèche est décorative : le nom du lien est son texte (« Campagnes », « Retour aux résultats »).
 */
export function BackLink({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return (
    <Link
      href={href}
      className={cx(
        "inline-flex w-fit items-center gap-1.5 rounded-lg type-body-sm font-medium text-muted outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-focus",
        className,
      )}
    >
      <ArrowLeft className="size-3.5" aria-hidden="true" />
      {children}
    </Link>
  );
}

/** Lien de texte : `Link` HeroUI (toutes ses propriétés), navigation côté client via le `RouterProvider` de l'application. */
export function TextLink(props: ComponentProps<typeof HeroLink>) {
  return <HeroLink {...props} />;
}

/** Arrondi « lg » des onglets HeroUI : conteneur, onglet et indicateur (cadre blanc de l'onglet choisi). */
export const TAB_RADIUS = { container: "rounded-lg", tab: "rounded-lg", indicator: "rounded-lg" } as const;

/** Flèches de défilement des onglets HeroUI : leurs libellés sont écrits en anglais dans la bibliothèque. */
const TAB_SCROLL_LABELS: Record<string, string> = {
  "Scroll tabs left": "Onglets précédents",
  "Scroll tabs right": "Onglets suivants",
  "Scroll tabs up": "Onglets précédents",
  "Scroll tabs down": "Onglets suivants",
};

/**
 * Conteneur d'une liste d'onglets : `Tabs.ListContainer` HeroUI, avec les flèches de défilement nommées en français
 * (rendu personnalisé `render`, seul moyen de changer ces libellés). À utiliser à la place de `Tabs.ListContainer`.
 */
export function TabListContainer(props: { className?: string; children?: ReactNode }) {
  return (
    <Tabs.ListContainer
      {...props}
      render={({ children, ...rest }) => (
        <div {...rest}>
          {Children.map(children, (child) => {
            if (!isValidElement<{ "aria-label"?: string }>(child)) return child;
            const french = TAB_SCROLL_LABELS[child.props["aria-label"] ?? ""];
            return french ? cloneElement(child, { "aria-label": french }) : child;
          })}
        </div>
      )}
    />
  );
}

/**
 * Choix exclusif sur une ligne : `Tabs` HeroUI (panneaux vides et masqués : le contenu est géré par l'écran). Accepte les propriétés de `Tabs`
 * (variant, orientation…) ; `label` nomme la liste, `onChange` reçoit la valeur choisie.
 */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  ...rest
}: Omit<ComponentProps<typeof Tabs>, "children" | "selectedKey" | "onSelectionChange" | "aria-label"> & {
  label: string;
  value: T;
  options: { value: T; text: ReactNode }[];
  onChange: (value: T) => void;
}) {
  return (
    <Tabs selectedKey={value} onSelectionChange={(key) => onChange(String(key) as T)} {...rest}>
      <TabListContainer className={TAB_RADIUS.container}>
        <Tabs.List aria-label={label}>
          {options.map((o) => (
            <Tabs.Tab key={o.value} id={o.value} className={TAB_RADIUS.tab}>
              {o.text}
              <Tabs.Indicator className={TAB_RADIUS.indicator} />
            </Tabs.Tab>
          ))}
        </Tabs.List>
      </TabListContainer>
      {options.map((o) => (
        <Tabs.Panel key={o.value} id={o.value} className="hidden">
          <></>
        </Tabs.Panel>
      ))}
    </Tabs>
  );
}

/** Pastille de filtre basculante (`aria-pressed`). */
export function FilterChip({
  pressed,
  onClick,
  ...rest
}: Omit<ComponentProps<typeof ToggleButton>, "isSelected" | "onChange"> & {
  pressed: boolean;
  onClick?: () => void;
}) {
  return <ToggleButton size="sm" isSelected={pressed} onChange={() => onClick?.()} {...rest} />;
}

/**
 * Groupe de pastilles de filtre à choix unique (`aria-pressed`), rayon « lg » par défaut ; `leading` ajoute des
 * pastilles avant, `trailing` après (ex. « Autres types »).
 */
export function FilterChipGroup<T extends string>({
  label,
  options,
  value,
  onChange,
  leading,
  trailing,
  chipClassName = "rounded-lg",
  className,
  style,
}: {
  label: string;
  options: { value: T; text: ReactNode }[];
  value: T;
  onChange: (value: T) => void;
  leading?: ReactNode;
  trailing?: ReactNode;
  chipClassName?: string;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <div role="group" aria-label={label} className={cx("flex flex-wrap gap-1.5", className)} style={style}>
      {leading}
      {options.map((o) => (
        <FilterChip key={o.value} className={chipClassName} pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.text}
        </FilterChip>
      ))}
      {trailing}
    </div>
  );
}

/**
 * Libellé au-dessus d'un champ (relié par `htmlFor`, pour que le nom accessible soit
 * exactement le libellé), avec une aide facultative en dessous.
 */
export function Field({
  label,
  hint,
  error,
  children,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  /** Valeur à corriger : message sous le champ (relié par `aria-describedby`), champ en `aria-invalid` (FORM-01). */
  error?: ReactNode;
  children: ReactElement<{ id?: string; "aria-describedby"?: string }>;
  className?: string;
}) {
  const auto = useId();
  const id = children.props.id ?? auto;
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const labelId = `${id}-label`;
  const describedBy = [errorId, hintId ?? children.props["aria-describedby"]].filter(Boolean).join(" ") || undefined;
  return (
    <div className={cx("flex min-w-0 flex-col gap-1.5", className)}>
      <Label id={labelId} htmlFor={id}>
        {label}
      </Label>
      {cloneElement(children, {
        id,
        "aria-describedby": describedBy,
        ...(error ? { "aria-invalid": true } : {}),
        ...(children.type === SelectBox ? { "aria-labelledby": labelId } : {}),
      } as Record<string, string | boolean | undefined>)}
      {error && (
        <p id={errorId} className="type-caption text-danger">
          {error}
        </p>
      )}
      {hint && (
        <Description id={hintId}>{hint}</Description>
      )}
    </div>
  );
}

/** Champ texte HeroUI : toutes les propriétés de `Input` (variant, fullWidth…), pleine largeur par défaut. */
export function TextInput({ fullWidth = true, ...props }: ComponentProps<typeof Input>) {
  return <Input fullWidth={fullWidth} {...props} />;
}

const frNumber = (n: number) => n.toLocaleString("fr-FR");

/**
 * Champ numérique (FORM-01) : garde ce que l'utilisateur tape, sans le ramener à 0 quand le champ est vidé.
 * Une valeur vide, non numérique ou hors bornes est signalée sous le champ (`aria-invalid`, message relié par
 * `aria-describedby`) et n'est pas transmise : `onValueChange` ne reçoit que des valeurs valides. Le formulaire
 * qui l'emploie bloque l'enregistrement tant qu'un champ est `aria-invalid` (voir Paramètres). À placer dans
 * `Field`, qui lui donne son libellé.
 */
export function NumberInput({
  value,
  onValueChange,
  min,
  max,
  step = 1,
  id,
  "aria-describedby": describedBy,
  className,
  fullWidth = true,
  ...rest
}: Omit<ComponentProps<typeof Input>, "value" | "onChange" | "type" | "min" | "max" | "step"> & {
  value: number;
  onValueChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
}) {
  const auto = useId();
  const errorId = `${id ?? auto}-error`;
  const [text, setText] = useState(String(value));
  // Valeur changée de l'extérieur (rechargement, retour aux valeurs du serveur) : le champ la reprend.
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    setText(String(value));
  }
  const parse = (raw: string) => (raw.trim() === "" ? Number.NaN : Number(raw.replace(",", ".")));
  const check = (raw: string): string | null => {
    const n = parse(raw);
    if (raw.trim() === "") return "Saisissez une valeur.";
    if (Number.isNaN(n)) return "Saisissez un nombre.";
    if ((min !== undefined && n < min) || (max !== undefined && n > max))
      return min !== undefined && max !== undefined
        ? `Saisissez une valeur entre ${frNumber(min)} et ${frNumber(max)}.`
        : min !== undefined
          ? `Saisissez une valeur d’au moins ${frNumber(min)}.`
          : `Saisissez une valeur d’au plus ${frNumber(max!)}.`;
    return null;
  };
  const error = check(text);
  return (
    <>
      <Input
        {...rest}
        id={id}
        type="number"
        inputMode={Number.isInteger(step) ? "numeric" : "decimal"}
        min={min}
        max={max}
        step={step}
        fullWidth={fullWidth}
        className={className}
        value={text}
        aria-invalid={error ? true : undefined}
        aria-describedby={[describedBy, error && errorId].filter(Boolean).join(" ") || undefined}
        onChange={(e) => {
          const raw = e.target.value;
          setText(raw);
          if (!check(raw)) {
            const n = parse(raw);
            setSeen(n);
            onValueChange(n);
          }
        }}
      />
      {error && (
        <p id={errorId} className="type-caption text-danger">
          {error}
        </p>
      )}
    </>
  );
}

/**
 * Choix d'une couleur : `ColorPicker` HeroUI (zone saturation / luminosité, teinte, code hexadécimal).
 * `label` nomme le bouton qui ouvre le sélecteur ; `onChange` reçoit le code « #rrggbb ».
 */
export function ColorChoice({
  label,
  value,
  onChange,
  describedBy,
}: {
  label: string;
  value: string;
  onChange: (hex: string) => void;
  describedBy?: string;
}) {
  return (
    <ColorPicker value={value} onChange={(color) => onChange(color.toString("hex").toLowerCase())}>
      <ColorPicker.Trigger aria-label={`${label} : ${value}`} aria-describedby={describedBy}>
        <ColorSwatch size="md" />
        <span className="font-mono type-body-sm text-foreground">{value}</span>
      </ColorPicker.Trigger>
      <ColorPicker.Popover className="flex w-60 flex-col gap-3 p-3">
        <ColorArea aria-label={`${label} : saturation et luminosité`} colorSpace="hsb" xChannel="saturation" yChannel="brightness">
          <ColorArea.Thumb />
        </ColorArea>
        <ColorSlider aria-label={`${label} : teinte`} channel="hue" colorSpace="hsb">
          <ColorSlider.Track>
            <ColorSlider.Thumb />
          </ColorSlider.Track>
        </ColorSlider>
        <ColorField aria-label={`${label} : code hexadécimal`}>
          <ColorField.Group>
            <ColorField.Input />
          </ColorField.Group>
        </ColorField>
      </ColorPicker.Popover>
    </ColorPicker>
  );
}

/** Zone de texte HeroUI : toutes les propriétés de `TextArea`, pleine largeur par défaut. */
export function TextBox({ fullWidth = true, rows = 4, ...props }: ComponentProps<typeof TextArea>) {
  return <TextArea fullWidth={fullWidth} rows={rows} {...props} />;
}

type SelectChoice = { value: string; label: string };
type SelectItem = { id: string; value: string; text: string };
const EMPTY_SELECT_KEY = "__iagora_empty__";

type SelectRootProps = ComponentProps<typeof Select<SelectItem>>;
/** Propriétés du `Select` HeroUI (variant, fullWidth, placeholder, isInvalid, name…) acceptées telles quelles. */
type SelectPassThrough = Omit<
  SelectRootProps,
  "children" | "items" | "selectedKey" | "defaultSelectedKey" | "onSelectionChange" | "value" | "onChange"
> & { isDisabled?: boolean; isRequired?: boolean };

/** Rendu commun : `Select` HeroUI, déclencheur, popover et options. Libellé visible ou masqué. */
function SelectView({
  items,
  value,
  onValueChange,
  label,
  labelHidden,
  triggerId,
  fullWidth = true,
  ...rest
}: SelectPassThrough & {
  items: SelectItem[];
  value: string;
  onValueChange: (value: string) => void;
  label?: string;
  labelHidden?: boolean;
  triggerId?: string;
  isDisabled?: boolean;
  isRequired?: boolean;
}) {
  return (
    <Select<SelectItem>
      fullWidth={fullWidth}
      {...rest}
      aria-label={rest["aria-label"] ?? label}
      selectedKey={value || EMPTY_SELECT_KEY}
      onSelectionChange={(key) => onValueChange(String(key) === EMPTY_SELECT_KEY ? "" : String(key))}
    >
      {label && <Label className={labelHidden ? "sr-only" : undefined}>{label}</Label>}
      <Select.Trigger id={triggerId} data-value={value}>
        <Select.Value />
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover>
        <ListBox items={items}>
          {(item) => (
            <ListBox.Item id={item.id} textValue={item.text} data-value={item.value}>
              <Label>{item.text}</Label>
              <ListBox.ItemIndicator />
            </ListBox.Item>
          )}
        </ListBox>
      </Select.Popover>
    </Select>
  );
}

/** Liste de choix HeroUI avec libellé visible et options en tableau. Accepte les propriétés du `Select`. */
export function SelectInput({
  label,
  value,
  options,
  onChange,
  disabled,
  id,
  ...rest
}: SelectPassThrough & {
  label: string;
  value: string;
  options: SelectChoice[];
  onChange: (value: string) => void;
  disabled?: boolean;
  id?: string;
}) {
  const items = options.map((o) => ({ id: o.value || EMPTY_SELECT_KEY, value: o.value, text: o.label }));
  return (
    <SelectView
      {...rest}
      items={items}
      value={value}
      onValueChange={onChange}
      label={label}
      triggerId={id}
      isDisabled={rest.isDisabled ?? disabled}
    />
  );
}

/**
 * Liste de choix HeroUI à interface de `<select>` : `<option>` en enfants et `onChange` avec `e.target.value`.
 * Libellé externe (`id` + `aria-labelledby`) ou masqué (`aria-label`). Accepte les propriétés du `Select`
 * (variant, fullWidth, placeholder, isInvalid…).
 */
export function SelectBox({
  value,
  onChange,
  disabled,
  required,
  id,
  children,
  ...rest
}: SelectPassThrough & {
  value: string | number;
  onChange: (e: { target: { value: string } }) => void;
  disabled?: boolean;
  required?: boolean;
  id?: string;
  children: ReactNode;
}) {
  const items = Children.toArray(children)
    .filter((c): c is ReactElement<{ value?: string; children?: ReactNode }> => isValidElement(c))
    .map((c) => {
      const v = String(c.props.value ?? "");
      return { id: v || EMPTY_SELECT_KEY, value: v, text: Children.toArray(c.props.children).join("") };
    });
  return (
    <SelectView
      {...rest}
      items={items}
      value={String(value)}
      onValueChange={(v) => onChange({ target: { value: v } })}
      label={rest["aria-label"]}
      labelHidden
      triggerId={id}
      isDisabled={rest.isDisabled ?? disabled}
      isRequired={rest.isRequired ?? required}
    />
  );
}

/**
 * Choix de fichier : bouton HeroUI qui ouvre l'entrée fichier native (masquée, libellée par `Field`).
 * Affiche le nom du fichier retenu, ou `emptyLabel`.
 */
export function FileInput({
  id,
  accept,
  file,
  onChange,
  emptyLabel = "Aucun fichier choisi",
  buttonLabel = "Choisir un fichier",
  "aria-describedby": describedBy,
  "aria-label": ariaLabel,
  "aria-invalid": invalid,
}: {
  id?: string;
  accept?: string;
  file: File | null | undefined;
  onChange: (file: File | undefined) => void;
  emptyLabel?: string;
  buttonLabel?: string;
  "aria-describedby"?: string;
  /** Nom accessible du champ quand aucune étiquette `<label for>` ne le désigne. */
  "aria-label"?: string;
  /** Fichier refusé (posé par `Field` quand il reçoit `error`) : bordure en couleur de danger. */
  "aria-invalid"?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div
      className={cx(
        "flex min-w-0 items-center gap-3 rounded-lg border border-dashed bg-surface-secondary px-3 py-2.5",
        invalid ? "border-danger" : "border-border",
      )}
    >
      <input
        ref={input}
        id={id}
        type="file"
        accept={accept}
        aria-label={ariaLabel}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        tabIndex={-1}
        className="sr-only"
        onChange={(e) => onChange(e.target.files?.[0])}
      />
      <Btn variant="secondary" size="sm" onClick={() => input.current?.click()}>
        {buttonLabel}
      </Btn>
      <span className="min-w-0 truncate type-body-sm text-muted">{file ? file.name : emptyLabel}</span>
    </div>
  );
}

/** Case à cocher HeroUI : toutes les propriétés de `Checkbox`. Raccourcis : `checked`, `onChange(boolean)`, `disabled`, `hint`. */
export function Check({
  checked,
  onChange,
  children,
  hint,
  disabled,
  className,
  ...rest
}: Omit<ComponentProps<typeof Checkbox>, "children" | "onChange" | "isSelected"> & {
  checked: boolean;
  onChange: (value: boolean) => void;
  children: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <Checkbox
      isSelected={checked}
      isDisabled={rest.isDisabled ?? disabled}
      onChange={onChange}
      className={className}
      {...rest}
    >
      <Checkbox.Content>
        <Checkbox.Control>
          <Checkbox.Indicator />
        </Checkbox.Control>
        <span className="flex flex-col gap-0.5 type-body text-foreground">
          <span>{children}</span>
          {hint && <span className="type-caption text-muted">{hint}</span>}
        </span>
      </Checkbox.Content>
    </Checkbox>
  );
}

/**
 * Choix multiple en cartes : `CheckboxGroup` HeroUI, une carte `Checkbox` par option (la carte cochée se met en évidence).
 * Accepte les propriétés du `CheckboxGroup` ; `label` et `description` nomment et expliquent le groupe.
 */
export function CheckCardGroup({
  label,
  hideLabel = false,
  description,
  options,
  value,
  onChange,
  className,
  ...rest
}: Omit<ComponentProps<typeof CheckboxGroup>, "children" | "value" | "onChange" | "aria-label"> & {
  label: string;
  /** Masque le libellé à l'écran (il reste lu par les lecteurs d'écran) quand un titre l'annonce déjà. */
  hideLabel?: boolean;
  description?: ReactNode;
  options: { value: string; text: ReactNode; hint?: ReactNode }[];
  value: string[];
  onChange: (value: string[]) => void;
}) {
  return (
    <CheckboxGroup value={value} onChange={onChange} className={cx("flex flex-col gap-2", typeof className === "string" ? className : undefined)} {...rest}>
      <Label className={hideLabel ? "sr-only" : undefined}>{label}</Label>
      {description && <Description>{description}</Description>}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {options.map((o) => (
          <Checkbox
            key={o.value}
            value={o.value}
            className="flex-row items-start gap-3 rounded-lg border border-border px-3 py-3 data-[selected=true]:border-accent data-[selected=true]:bg-accent-soft"
          >
            <Checkbox.Control>
              <Checkbox.Indicator />
            </Checkbox.Control>
            <Checkbox.Content>
              <Label>{o.text}</Label>
              {o.hint && <Description>{o.hint}</Description>}
            </Checkbox.Content>
          </Checkbox>
        ))}
      </div>
    </CheckboxGroup>
  );
}

export type Tone = "neutral" | "accent" | "success" | "warning" | "danger" | "agent" | "muted";

/** Puce d'état HeroUI : toutes les propriétés de `Chip` ; `tone` choisit la couleur (taille « sm » et variante « soft » par défaut). */
export function Tag({
  tone = "neutral",
  children,
  icon,
  className,
  size = "sm",
  variant = "soft",
  ...rest
}: Omit<ComponentProps<typeof Chip>, "color" | "children"> & {
  tone?: Tone;
  children: ReactNode;
  icon?: ReactNode;
}) {
  const color = tone === "accent" || tone === "success" || tone === "warning" || tone === "danger" ? tone : "default";
  return (
    <Chip
      size={size}
      variant={variant}
      color={color}
      className={cx("whitespace-nowrap", tone === "agent" && "chip--agent", tone === "muted" && "text-muted", typeof className === "string" ? className : undefined)}
      {...rest}
    >
      {icon}
      <Chip.Label>{children}</Chip.Label>
    </Chip>
  );
}

/** Texte seul : titre de l'alerte, à la couleur de son statut ; contenu riche (paragraphes, boutons) : tel quel. */
function AlertBody({ children }: { children: ReactNode }) {
  return (
    <Alert.Content>
      {typeof children === "string" || typeof children === "number" ? <Alert.Title>{children}</Alert.Title> : children}
    </Alert.Content>
  );
}

/** Message de réussite ou d'information (`Alert` HeroUI, toutes ses propriétés ; `tone` choisit le statut). */
export function Notice({
  tone = "success",
  children,
  className,
  ...rest
}: Omit<ComponentProps<typeof Alert>, "status"> & { tone?: "success" | "info" | "warning" }) {
  return (
    <Alert role="status" status={tone === "info" ? "accent" : tone} className={className} {...rest}>
      <Alert.Indicator />
      <AlertBody>{children}</AlertBody>
    </Alert>
  );
}

/** Message d'erreur (`Alert` HeroUI danger, toutes ses propriétés). */
export function ErrorText({ children, className, ...rest }: Omit<ComponentProps<typeof Alert>, "status">) {
  return (
    <Alert role="alert" status="danger" className={className} {...rest}>
      <Alert.Indicator />
      <AlertBody>{children}</AlertBody>
    </Alert>
  );
}
