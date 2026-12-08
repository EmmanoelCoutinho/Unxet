import React from "react";
import { FIELD_CLASS, LABEL_CLASS } from "../../agenda/components/AgendaModal";
import { segmentFields, type SegmentField } from "../../../../supabase/functions/_shared/catalogSegments.ts";
import { maskPriceInput } from "../utils/catalog";

type Values = Record<string, unknown>;

const formatPostalCode = (value: string) => {
  const digits = value.replace(/\D/g, "").slice(0, 8);
  return digits.length > 5 ? `${digits.slice(0, 5)}-${digits.slice(5)}` : digits;
};

// Só números (e vírgula, quando o campo aceita fração)
const numberInput = (field: SegmentField, value: string) =>
  field.integer ? value.replace(/\D/g, "") : value.replace(/[^\d,]/g, "").replace(/,(?=.*,)/g, "");

/** Campos do segmento da empresa no cadastro (quartos, ano, tamanhos...). */
export const ProductAttributesFields: React.FC<{
  segment: unknown;
  values: Values;
  disabled?: boolean;
  onChange: (key: string, value: unknown) => void;
}> = ({ segment, values, disabled, onChange }) => {
  const fields = segmentFields(segment);
  if (fields.length === 0) return null;

  const render = (field: SegmentField) => {
    const id = `attr-${field.key}`;
    const raw = values[field.key];
    const text = typeof raw === "string" || typeof raw === "number" ? String(raw) : "";

    if (field.type === "multiselect") {
      const selected = Array.isArray(raw) ? (raw as string[]) : [];
      const toggle = (value: string) =>
        onChange(field.key, selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value]);
      return (
        <fieldset key={field.key} className="sm:col-span-2">
          <legend className={LABEL_CLASS}>{field.label}</legend>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {(field.options ?? []).map((option) => {
              const on = selected.includes(option.value);
              return (
                <button
                  key={option.value}
                  type="button"
                  disabled={disabled}
                  aria-pressed={on}
                  onClick={() => toggle(option.value)}
                  className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                    on
                      ? "border-blue-500 bg-blue-50 text-blue-700"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </fieldset>
      );
    }

    const label = (
      <label htmlFor={id} className={LABEL_CLASS}>
        {field.label}
      </label>
    );

    if (field.type === "select") {
      return (
        <div key={field.key}>
          {label}
          <select
            id={id}
            value={text}
            disabled={disabled}
            onChange={(event) => onChange(field.key, event.target.value)}
            className={`${FIELD_CLASS} mt-1`}
          >
            <option value="">Não informado</option>
            {(field.options ?? []).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      );
    }

    const format = (value: string) =>
      field.type === "money"
        ? maskPriceInput(value)
        : field.type === "postal_code"
          ? formatPostalCode(value)
          : field.type === "number"
            ? numberInput(field, value)
            : value;

    return (
      <div key={field.key}>
        {label}
        <input
          id={id}
          type="text"
          inputMode={field.type === "text" ? undefined : field.type === "number" && !field.integer ? "decimal" : "numeric"}
          maxLength={field.type === "text" ? (field.maxLength ?? 80) : undefined}
          value={text}
          disabled={disabled}
          placeholder={field.placeholder ?? (field.type === "money" ? "R$ 0,00" : undefined)}
          onChange={(event) => onChange(field.key, format(event.target.value))}
          className={`${FIELD_CLASS} mt-1`}
        />
      </div>
    );
  };

  return <div className="grid gap-3 sm:grid-cols-2">{fields.map(render)}</div>;
};
