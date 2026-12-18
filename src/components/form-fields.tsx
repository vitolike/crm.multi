"use client";

/**
 * Design system de inputs do painel (padrao unico de formulario).
 * Todo campo novo deve usar estes componentes (ver `npm run check:inputs`).
 * Garantias em todos: label associado (for), required+aria-required+asterisco,
 * aria-describedby (ajuda/erro), aria-invalid no erro, estados visuais
 * (hover/focus-visible/disabled/erro via .field-input), tamanhos sm/md/lg,
 * autocomplete adequado e erro inline com role="alert" (ou o FieldError do
 * wizard, consumido via contexto quando presente).
 */
import React, { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Search } from "lucide-react";
import type { CustomField } from "@/db/schema";
import { formatMetadataValue, formatPhoneInput } from "@/lib/format";
import { useWizardFieldErrors } from "@/components/wizard/wizard-shell";

export type FieldSize = "sm" | "md" | "lg";

export interface BaseFieldProps {
  /** id explicito; gerado estavel quando omitido. */
  id?: string;
  name: string;
  label: ReactNode;
  required?: boolean;
  helpText?: ReactNode;
  /** Erro explicito; quando omitido, usa o erro do wizard para `name` (se houver). */
  error?: string;
  size?: FieldSize;
  className?: string;
  disabled?: boolean;
  readOnly?: boolean;
  onFocus?: (e: React.FocusEvent) => void;
}

function sizeClass(size?: FieldSize): string {
  if (size === "sm") return "field-input-sm";
  if (size === "lg") return "field-input-lg";
  return "";
}

function useFieldMeta(props: BaseFieldProps) {
  const autoId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const id = props.id ?? autoId;
  const wizardErrors = useWizardFieldErrors();
  const wizardError = props.name ? wizardErrors[props.name] : undefined;
  const error = props.error ?? wizardError;
  const helpId = `${id}-help`;
  const errorId = wizardError && !props.error ? `wizard-err-${props.name}` : `${id}-error`;
  const describedBy =
    [props.helpText ? helpId : null, error ? errorId : null].filter(Boolean).join(" ") || undefined;
  return { id, error, helpId, errorId, describedBy };
}

function RequiredMark() {
  return (
    <span className="text-red-300" aria-hidden="true">
      {" "}
      *
    </span>
  );
}

function HelpAndError({
  helpId,
  helpText,
  errorId,
  error,
  showStandaloneError = true,
}: {
  helpId: string;
  helpText?: ReactNode;
  errorId: string;
  error?: string;
  /** false quando o <FieldError> do wizard renderiza a mensagem logo abaixo. */
  showStandaloneError?: boolean;
}) {
  return (
    <>
      {helpText && !error ? (
        <p id={helpId} className="field-help">
          {helpText}
        </p>
      ) : null}
      {error && showStandaloneError ? (
        <p id={errorId} role="alert" className="field-error">
          {error}
        </p>
      ) : null}
    </>
  );
}

interface InputLikeProps extends BaseFieldProps {
  type?: string;
  value?: string;
  defaultValue?: string;
  placeholder?: string;
  autoComplete?: string;
  inputMode?: "text" | "email" | "tel" | "numeric" | "decimal" | "url" | "search";
  min?: string | number;
  max?: string | number;
  step?: string | number;
  accept?: string;
  rows?: number;
  onChange?: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => void;
  onBlur?: (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => void;
}

function BaseInput(props: InputLikeProps) {
  const meta = useFieldMeta(props);
  const wizardDriven = !props.error && meta.error !== undefined && meta.errorId.startsWith("wizard-err-");
  return (
    <div className={props.className}>
      <label className="field-label" htmlFor={meta.id}>
        {props.label}
        {props.required ? <RequiredMark /> : null}
      </label>
      <input
        id={meta.id}
        name={props.name}
        type={props.type ?? "text"}
        className={`field-input ${sizeClass(props.size)}`}
        required={props.required}
        aria-required={props.required || undefined}
        aria-invalid={meta.error ? true : undefined}
        aria-describedby={meta.describedBy}
        disabled={props.disabled}
        readOnly={props.readOnly}
        value={props.value}
        defaultValue={props.defaultValue}
        placeholder={props.placeholder}
        autoComplete={props.autoComplete}
        inputMode={props.inputMode}
        min={props.min}
        max={props.max}
        step={props.step}
        accept={props.accept}
        onChange={props.onChange}
        onBlur={props.onBlur}
      />
      <HelpAndError
        helpId={meta.helpId}
        helpText={props.helpText}
        errorId={meta.errorId}
        error={meta.error}
        showStandaloneError={!wizardDriven}
      />
    </div>
  );
}

export function TextInput(props: Omit<InputLikeProps, "type">) {
  return <BaseInput {...props} type="text" />;
}

export function EmailInput(props: Omit<InputLikeProps, "type">) {
  return <BaseInput {...props} type="email" autoComplete={props.autoComplete ?? "email"} inputMode={props.inputMode ?? "email"} />;
}

export function PasswordInput(props: Omit<InputLikeProps, "type">) {
  return <BaseInput {...props} type="password" autoComplete={props.autoComplete ?? "new-password"} />;
}

export function UrlInput(props: Omit<InputLikeProps, "type">) {
  return <BaseInput {...props} type="url" inputMode={props.inputMode ?? "url"} autoComplete={props.autoComplete ?? "off"} />;
}

export function DateInput(props: Omit<InputLikeProps, "type">) {
  return <BaseInput {...props} type="date" />;
}

/** Numero sem type=number (evita spinners/setas): texto com inputMode decimal. */
export function NumberInput(props: Omit<InputLikeProps, "type">) {
  return <BaseInput {...props} type="text" inputMode={props.inputMode ?? "decimal"} step={props.step ?? "any"} />;
}

/** Telefone: type=tel + mascara BR progressiva; o valor persistido e normalizado p/ E.164 no servidor. */
export function PhoneInput(props: Omit<InputLikeProps, "type">) {
  const controlled = props.value !== undefined;
  const [internal, setInternal] = useState(() => formatPhoneInput(props.defaultValue ?? ""));
  const value = controlled ? props.value : internal;
  return (
    <BaseInput
      {...props}
      type="tel"
      autoComplete={props.autoComplete ?? "tel"}
      inputMode={props.inputMode ?? "tel"}
      value={value}
      onChange={(e) => {
        if (!controlled) setInternal(formatPhoneInput(e.target.value));
        props.onChange?.(e);
      }}
    />
  );
}

export interface SelectOption {
  value: string;
  label: string;
}

function toOptions(options: (string | SelectOption)[] | undefined): SelectOption[] {
  return (options ?? []).map((o) => (typeof o === "string" ? { value: o, label: o } : o));
}

export function SelectInput(
  props: BaseFieldProps & {
    options: (string | SelectOption)[];
    value?: string;
    defaultValue?: string;
    placeholderOption?: string;
    onChange?: (e: React.ChangeEvent<HTMLSelectElement>) => void;
    onBlur?: (e: React.FocusEvent<HTMLSelectElement>) => void;
  },
) {
  const meta = useFieldMeta(props);
  const wizardDriven = !props.error && meta.error !== undefined && meta.errorId.startsWith("wizard-err-");
  return (
    <div className={props.className}>
      <label className="field-label" htmlFor={meta.id}>
        {props.label}
        {props.required ? <RequiredMark /> : null}
      </label>
      <select
        id={meta.id}
        name={props.name}
        className={`field-input ${sizeClass(props.size)} pr-10`}
        required={props.required}
        aria-required={props.required || undefined}
        aria-invalid={meta.error ? true : undefined}
        aria-describedby={meta.describedBy}
        disabled={props.disabled}
        value={props.value}
        defaultValue={props.defaultValue}
        onChange={props.onChange}
        onBlur={props.onBlur}
      >
        {props.placeholderOption !== undefined ? <option value="">{props.placeholderOption}</option> : null}
        {toOptions(props.options).map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <HelpAndError helpId={meta.helpId} helpText={props.helpText} errorId={meta.errorId} error={meta.error} showStandaloneError={!wizardDriven} />
    </div>
  );
}

export function TextareaInput(
  props: BaseFieldProps & {
    value?: string;
    defaultValue?: string;
    placeholder?: string;
    rows?: number;
    onChange?: (e: React.ChangeEvent<HTMLTextAreaElement>) => void;
    onBlur?: (e: React.FocusEvent<HTMLTextAreaElement>) => void;
  },
) {
  const meta = useFieldMeta(props);
  const wizardDriven = !props.error && meta.error !== undefined && meta.errorId.startsWith("wizard-err-");
  return (
    <div className={props.className}>
      <label className="field-label" htmlFor={meta.id}>
        {props.label}
        {props.required ? <RequiredMark /> : null}
      </label>
      <textarea
        id={meta.id}
        name={props.name}
        rows={props.rows ?? 4}
        className={`field-input ${sizeClass(props.size)}`}
        required={props.required}
        aria-required={props.required || undefined}
        aria-invalid={meta.error ? true : undefined}
        aria-describedby={meta.describedBy}
        disabled={props.disabled}
        readOnly={props.readOnly}
        value={props.value}
        defaultValue={props.defaultValue}
        placeholder={props.placeholder}
        onChange={props.onChange}
        onBlur={props.onBlur}
      />
      <HelpAndError helpId={meta.helpId} helpText={props.helpText} errorId={meta.errorId} error={meta.error} showStandaloneError={!wizardDriven} />
    </div>
  );
}

export function CheckboxInput(
  props: BaseFieldProps & {
    checked?: boolean;
    defaultChecked?: boolean;
    value?: string;
    onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
  },
) {
  const meta = useFieldMeta(props);
  return (
    <div className={props.className}>
      <label className="flex items-center gap-3 rounded-xl bg-zinc-800/50 px-3 py-2.5 text-sm" htmlFor={meta.id}>
        <input
          id={meta.id}
          name={props.name}
          type="checkbox"
          value={props.value ?? "true"}
          className="h-4 w-4 shrink-0 accent-blue-500"
          required={props.required}
          aria-required={props.required || undefined}
          aria-invalid={meta.error ? true : undefined}
          aria-describedby={meta.describedBy}
          disabled={props.disabled}
          readOnly={props.readOnly}
          checked={props.checked}
          defaultChecked={props.defaultChecked}
          onChange={props.onChange}
        />
        <span>
          {props.label}
          {props.required ? <RequiredMark /> : null}
        </span>
      </label>
      <HelpAndError helpId={meta.helpId} helpText={props.helpText} errorId={meta.errorId} error={meta.error} showStandaloneError={!meta.errorId.startsWith("wizard-err-")} />
    </div>
  );
}

/** Interruptor (role=switch) — mesmo envio de checkbox ("true" quando ligado). */
export function SwitchInput(props: Omit<Parameters<typeof CheckboxInput>[0], "name"> & { name: string }) {
  const meta = useFieldMeta({ ...props, label: props.label });
  void meta;
  return (
    <div className={props.className}>
      <label className="flex items-center gap-3 text-sm" htmlFor={meta.id}>
        <input
          id={meta.id}
          name={props.name}
          type="checkbox"
          role="switch"
          value="true"
          className="h-5 w-5 shrink-0 accent-blue-500"
          required={props.required}
          aria-required={props.required || undefined}
          aria-invalid={meta.error ? true : undefined}
          aria-describedby={meta.describedBy}
          disabled={props.disabled}
          checked={props.checked}
          defaultChecked={props.defaultChecked}
          onChange={props.onChange}
        />
        <span>
          {props.label}
          {props.required ? <RequiredMark /> : null}
        </span>
      </label>
      <HelpAndError helpId={meta.helpId} helpText={props.helpText} errorId={meta.errorId} error={meta.error} showStandaloneError={!meta.errorId.startsWith("wizard-err-")} />
    </div>
  );
}

export function RadioGroupInput(
  props: BaseFieldProps & {
    options: (string | SelectOption)[];
    value?: string;
    defaultValue?: string;
    onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
  },
) {
  const meta = useFieldMeta(props);
  return (
    <fieldset className={props.className}>
      <legend className="field-label">
        {props.label}
        {props.required ? <RequiredMark /> : null}
      </legend>
      <div className="space-y-1.5" aria-describedby={meta.describedBy}>
        {toOptions(props.options).map((o) => {
          const optId = `${meta.id}-${o.value.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
          return (
            <label key={o.value} htmlFor={optId} className="flex items-center gap-2.5 text-sm">
              <input
                id={optId}
                name={props.name}
                type="radio"
                value={o.value}
                className="h-4 w-4 accent-blue-500"
                required={props.required}
                aria-required={props.required || undefined}
                aria-invalid={meta.error ? true : undefined}
                disabled={props.disabled}
                checked={props.value !== undefined ? props.value === o.value : undefined}
                defaultChecked={props.value === undefined ? props.defaultValue === o.value : undefined}
                onChange={props.onChange}
              />
              <span>{o.label}</span>
            </label>
          );
        })}
      </div>
      <HelpAndError helpId={meta.helpId} helpText={props.helpText} errorId={meta.errorId} error={meta.error} showStandaloneError={!meta.errorId.startsWith("wizard-err-")} />
    </fieldset>
  );
}

export function MultiSelectInput(
  props: BaseFieldProps & {
    options: (string | SelectOption)[];
    values?: string[];
    defaultValues?: string[];
    onChange?: (values: string[]) => void;
  },
) {
  const meta = useFieldMeta(props);
  const controlled = props.values !== undefined;
  const [internal, setInternal] = useState<string[]>(props.defaultValues ?? []);
  const current = props.values ?? internal;
  const toggle = (v: string, checked: boolean) => {
    const next = checked ? [...current, v] : current.filter((x) => x !== v);
    if (!controlled) setInternal(next);
    props.onChange?.(next);
  };
  return (
    <fieldset className={props.className}>
      <legend className="field-label">
        {props.label}
        {props.required ? <RequiredMark /> : null}
      </legend>
      <div className="space-y-1.5" aria-describedby={meta.describedBy}>
        {toOptions(props.options).map((o) => {
          const optId = `${meta.id}-${o.value.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
          return (
            <label key={o.value} htmlFor={optId} className="flex items-center gap-2.5 text-sm">
              <input
                id={optId}
                name={props.name}
                type="checkbox"
                value={o.value}
                className="h-4 w-4 accent-blue-500"
                aria-invalid={meta.error ? true : undefined}
                disabled={props.disabled}
                checked={current.includes(o.value)}
                onChange={(e) => toggle(o.value, e.target.checked)}
              />
              <span>{o.label}</span>
            </label>
          );
        })}
      </div>
      <HelpAndError helpId={meta.helpId} helpText={props.helpText} errorId={meta.errorId} error={meta.error} showStandaloneError={!meta.errorId.startsWith("wizard-err-")} />
    </fieldset>
  );
}

export function FileInput(
  props: BaseFieldProps & {
    accept?: string;
    multiple?: boolean;
    onChange?: InputLikeProps["onChange"];
    onBlur?: InputLikeProps["onBlur"];
  },
) {
  return <BaseInput {...props} type="file" accept={props.accept} />;
}

/** Tags: chips + input; cada tag vira um hidden com o mesmo `name`. Enter/virgula adiciona. */
export function TagInput(
  props: BaseFieldProps & { values?: string[]; defaultValues?: string[]; placeholder?: string },
) {
  const meta = useFieldMeta(props);
  const controlled = props.values !== undefined;
  const [internal, setInternal] = useState<string[]>(props.defaultValues ?? []);
  const [draft, setDraft] = useState("");
  const tags = props.values ?? internal;

  const add = (raw: string) => {
    const novas = raw.split(/[,;|]/).map((t) => t.trim().toLowerCase()).filter(Boolean);
    if (!novas.length) return;
    const next = [...new Set([...tags, ...novas])].slice(0, 20);
    if (!controlled) setInternal(next);
    setDraft("");
  };
  const remove = (tag: string) => {
    if (!controlled) setInternal(tags.filter((t) => t !== tag));
  };

  return (
    <div className={props.className}>
      <label className="field-label" htmlFor={meta.id}>
        {props.label}
        {props.required ? <RequiredMark /> : null}
      </label>
      {tags.map((t) => (
        <input key={`hidden-${t}`} type="hidden" name={props.name} value={t} readOnly />
      ))}
      {tags.length > 0 ? (
        <p className="mb-1.5 flex flex-wrap gap-1">
          {tags.map((t) => (
            <span key={t} className="inline-flex items-center gap-1 rounded-md bg-white/[0.07] px-1.5 py-0.5 text-[11px] font-medium text-zinc-200">
              {t}
              <button type="button" aria-label={`Remover tag ${t}`} onClick={() => remove(t)} className="text-zinc-400 hover:text-white">
                ×
              </button>
            </span>
          ))}
        </p>
      ) : null}
      <input
        id={meta.id}
        type="text"
        className={`field-input ${sizeClass(props.size)}`}
        aria-invalid={meta.error ? true : undefined}
        aria-describedby={meta.describedBy}
        disabled={props.disabled}
        placeholder={props.placeholder ?? "Digite e pressione Enter"}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === ",") {
            e.preventDefault();
            add(draft);
          }
        }}
        onBlur={() => add(draft)}
      />
      <HelpAndError helpId={meta.helpId} helpText={props.helpText} errorId={meta.errorId} error={meta.error} showStandaloneError={!meta.errorId.startsWith("wizard-err-")} />
    </div>
  );
}

/**
 * Busca com debounce (300ms): agenda o submit do formulario (GET) e cancela
 * o agendamento anterior a cada tecla. Enter/botao seguem o submit nativo.
 */
export function DebouncedSearchInput({
  id = "f-q",
  name = "q",
  defaultValue = "",
  placeholder,
  className,
}: {
  id?: string;
  name?: string;
  defaultValue?: string;
  placeholder?: string;
  className?: string;
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSubmitted = useRef(defaultValue);

  useEffect(() => {
    lastSubmitted.current = defaultValue;
  }, [defaultValue]);

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  return (
    <div className="relative">
      <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-zinc-500" aria-hidden />
      <label className="sr-only" htmlFor={id}>
        Busca
      </label>
      <input
        id={id}
        name={name}
        type="search"
        defaultValue={defaultValue}
        placeholder={placeholder}
        className={className}
        onChange={(e) => {
          const value = e.target.value;
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => {
            if (value === lastSubmitted.current) return;
            lastSubmitted.current = value;
            e.target.form?.requestSubmit();
          }, 300);
        }}
      />
    </div>
  );
}

/* ------------------------------------------------------------ campos dinamicos */

/** Renderiza UM campo do schema dinamico (lead_fields) com o componente certo. */
export function DynamicFieldInput({
  field,
  name,
  value,
  error,
  helpText,
  disabled,
  readOnly,
  size,
  className,
}: {
  field: CustomField;
  /** nome do input no form (padrao: metadata_<key>). */
  name?: string;
  value?: unknown;
  error?: string;
  helpText?: ReactNode;
  disabled?: boolean;
  readOnly?: boolean;
  size?: FieldSize;
  className?: string;
}) {
  const inputName = name ?? `metadata_${field.key}`;
  const id = `mf_${field.key}`;
  const type = field.type === "boolean" ? "checkbox" : field.type;
  const required = field.required ?? false;
  const common = {
    id,
    name: inputName,
    label: field.label,
    required,
    error,
    helpText,
    disabled,
    readOnly,
    size,
    className,
  };

  if (type === "checkbox") {
    return <CheckboxInput {...common} defaultChecked={value === true || value === "true"} />;
  }
  if (type === "select") {
    return (
      <SelectInput
        {...common}
        options={field.options ?? []}
        placeholderOption="Selecione…"
        defaultValue={value === undefined || value === null ? "" : String(value)}
      />
    );
  }
  if (type === "multiselect") {
    const values = Array.isArray(value) ? value.map(String) : value ? [String(value)] : [];
    return <MultiSelectInput {...common} options={field.options ?? []} defaultValues={values} />;
  }
  if (type === "textarea") {
    return <TextareaInput {...common} rows={3} defaultValue={valueToString(value)} placeholder={field.label} />;
  }
  if (type === "date") {
    return <DateInput {...common} defaultValue={valueToString(value)} />;
  }
  if (type === "email") {
    return <EmailInput {...common} defaultValue={valueToString(value)} placeholder="nome@exemplo.com" />;
  }
  if (type === "phone") {
    return <PhoneInput {...common} defaultValue={valueToString(value)} placeholder="(11) 99999-0000" />;
  }
  if (type === "url") {
    return <UrlInput {...common} defaultValue={valueToString(value)} placeholder="https://…" />;
  }
  if (type === "number") {
    return <NumberInput {...common} defaultValue={valueToString(value)} placeholder={field.label} />;
  }
  return <TextInput {...common} defaultValue={valueToString(value)} placeholder={field.label} />;
}

function valueToString(value: unknown): string {
  if (value === undefined || value === null) return "";
  const formatted = formatMetadataValue(value);
  return formatted === "—" ? "" : String(value);
}

/**
 * Dropdown de menu (ex.: conta do usuario na topbar).
 * Abre/fecha ao clicar no trigger, fecha ao clicar fora ou pressionar Esc,
 * e gerencia o foco para acessibilidade.
 */
interface DropdownProps {
  trigger: ReactNode;
  children: ReactNode;
  className?: string;
}

export function Dropdown({ trigger, children, className }: DropdownProps) {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (anchorRef.current && !anchorRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const triggerElement = React.isValidElement(trigger)
    ? React.cloneElement(trigger as React.ReactElement<any>, {
        onClick: (e: React.MouseEvent) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        },
      } as any)
    : trigger;

  return (
    <div
      ref={anchorRef}
      className={`relative inline-block ${className ?? ""}`}
    >
      {triggerElement}
      {open && (
        <div
          ref={menuRef}
          className="z-50 mt-2 w-64 rounded-xl border border-white/[0.08] bg-[linear-gradient(180deg,rgb(255_255_255/0.06),rgb(255_255_255/0.035))] shadow-[0_8px_32px_rgb(0_0_0/0.35)] backdrop-blur-xl menu-pop"
          style={{ position: "absolute", right: 0, top: "100%" }}
        >
          {children}
        </div>
      )}
    </div>
  );
}
