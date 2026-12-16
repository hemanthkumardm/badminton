"use client";

import { useState } from "react";
import { Clock, MapPin, Minus, Plus } from "lucide-react";

export function formatTime12h(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(":");
  const h = Number(hStr);
  if (Number.isNaN(h)) return hhmm;
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${mStr || "00"} ${suffix}`;
}

export function venueIcon(name: string): string {
  const lower = name.toLowerCase();
  if (lower.includes("vision") || lower.includes("arena") || lower.includes("indoor"))
    return "🏟️";
  if (lower.includes("vanasiri")) return "🏸";
  if (lower.includes("bbmp")) return "🏛️";
  if (lower === "jp" || lower.includes("jp ")) return "🎾";
  if (lower.includes("home") || lower.includes("backyard")) return "🏠";
  return "📍";
}

export function AnimatedToggle({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  hint?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`w-full flex items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 text-left transition-all duration-200 active:scale-[0.99] ${
        checked
          ? "bg-emerald-500/15 border-emerald-400/50 text-white"
          : "bg-slate-950/70 border-slate-800 text-slate-300 hover:border-slate-700"
      }`}
    >
      <div className="min-w-0">
        <div className="text-xs font-bold">{label}</div>
        {hint && <div className="text-[11px] text-slate-400">{hint}</div>}
      </div>
      <div
        className={`relative w-12 h-7 rounded-full transition-colors duration-200 shrink-0 ${
          checked ? "bg-emerald-500" : "bg-slate-700"
        }`}
      >
        <span
          className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-white shadow-md transition-transform duration-200 ${
            checked ? "translate-x-5 scale-105" : "translate-x-0"
          }`}
        />
      </div>
    </button>
  );
}

export function AnimatedStepper({
  label,
  value,
  min = 0,
  max = 20,
  step = 1,
  unit,
  onChange,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  onChange: (next: number) => void;
}) {
  return (
    <div className="rounded-2xl bg-slate-950/70 border border-slate-800 p-3 flex items-center justify-between gap-2">
      <span className="text-xs font-semibold text-slate-300">{label}</span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={value <= min}
          onClick={() => onChange(Math.max(min, value - step))}
          className="w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center transition-all duration-150 active:scale-90 disabled:opacity-30"
          aria-label={`Decrease ${label}`}
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <span className="min-w-[44px] text-center font-mono font-extrabold text-sm text-emerald-300">
          {value}
          {unit ? <span className="text-[10px] text-slate-400 ml-0.5">{unit}</span> : null}
        </span>
        <button
          type="button"
          disabled={value >= max}
          onClick={() => onChange(Math.min(max, value + step))}
          className="w-8 h-8 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 flex items-center justify-center transition-all duration-150 active:scale-90 disabled:opacity-30"
          aria-label={`Increase ${label}`}
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

export function AnimatedTimeSelector({
  value,
  options,
  onChange,
  onAddCustom,
}: {
  value: string;
  options: string[];
  onChange: (slot: string) => void;
  onAddCustom?: (slot: string) => void;
}) {
  const [showCustom, setShowCustom] = useState(false);
  const [customVal, setCustomVal] = useState(value);

  const allSlots = options.includes(value) ? options : [...options, value].sort();

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {allSlots.map((slot) => {
          const active = value === slot;
          return (
            <button
              key={slot}
              type="button"
              onClick={() => onChange(slot)}
              className={`px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1 transition-all duration-200 active:scale-95 ${
                active
                  ? "bg-emerald-500 text-slate-950 border-emerald-400 shadow-md shadow-emerald-500/20 scale-[1.03]"
                  : "bg-slate-950/70 border-slate-800 text-slate-300 hover:border-slate-600"
              }`}
            >
              <Clock className="w-3 h-3" />
              {formatTime12h(slot)}
            </button>
          );
        })}
        {onAddCustom && (
          <button
            type="button"
            onClick={() => setShowCustom((s) => !s)}
            className="px-2.5 py-1.5 rounded-xl border border-dashed border-slate-700 text-xs font-semibold text-emerald-300 hover:bg-slate-800/60 transition active:scale-95"
          >
            + Custom
          </button>
        )}
      </div>
      {showCustom && onAddCustom && (
        <div className="flex gap-2 items-center pt-1">
          <input
            type="time"
            value={customVal}
            onChange={(e) => setCustomVal(e.target.value)}
            className="flex-1 rounded-xl bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs text-white"
          />
          <button
            type="button"
            onClick={() => {
              if (customVal) {
                onAddCustom(customVal);
                onChange(customVal);
                setShowCustom(false);
              }
            }}
            className="px-3 py-1.5 rounded-xl bg-emerald-500 text-slate-950 font-bold text-xs transition active:scale-95"
          >
            Set Time
          </button>
        </div>
      )}
    </div>
  );
}

export function AnimatedVenueSelector({
  value,
  options,
  onChange,
  onAddVenue,
}: {
  value: string;
  options: string[];
  onChange: (venue: string) => void;
  onAddVenue?: (venue: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [customVenue, setCustomVenue] = useState("");

  const allVenues = options.includes(value) || !value ? options : [...options, value];

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {allVenues.map((v) => {
          const active = value === v;
          return (
            <button
              key={v}
              type="button"
              onClick={() => onChange(v)}
              className={`px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition-all duration-200 active:scale-95 ${
                active
                  ? "bg-lime-400 text-slate-950 border-lime-300 shadow-md shadow-lime-400/20 scale-[1.03]"
                  : "bg-slate-950/70 border-slate-800 text-slate-300 hover:border-slate-600"
              }`}
            >
              <span>{venueIcon(v)}</span>
              <span>{v}</span>
            </button>
          );
        })}
        {onAddVenue && (
          <button
            type="button"
            onClick={() => setAdding((a) => !a)}
            className="px-2.5 py-1.5 rounded-xl border border-dashed border-slate-700 text-xs font-semibold text-lime-300 hover:bg-slate-800/60 transition active:scale-95"
          >
            + Add Venue
          </button>
        )}
      </div>
      {adding && onAddVenue && (
        <div className="flex gap-2 items-center pt-1">
          <MapPin className="w-4 h-4 text-lime-400 shrink-0" />
          <input
            type="text"
            maxLength={40}
            value={customVenue}
            onChange={(e) => setCustomVenue(e.target.value)}
            placeholder="e.g. Ace Badminton Academy"
            className="flex-1 rounded-xl bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs text-white"
          />
          <button
            type="button"
            onClick={() => {
              const trimmed = customVenue.trim();
              if (trimmed) {
                onAddVenue(trimmed);
                onChange(trimmed);
                setCustomVenue("");
                setAdding(false);
              }
            }}
            className="px-3 py-1.5 rounded-xl bg-lime-400 text-slate-950 font-bold text-xs transition active:scale-95"
          >
            Add
          </button>
        </div>
      )}
    </div>
  );
}

export function AnimatedCourtNumberSelector({
  value,
  max = 12,
  onChange,
  label = "Court #",
}: {
  value: number;
  max?: number;
  onChange: (court: number) => void;
  label?: string;
}) {
  const quickCourts = [1, 2, 3, 4];
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-slate-950/70 border border-slate-800 p-2.5">
      <div className="flex items-center gap-1.5 flex-wrap">
        <span className="text-xs font-semibold text-slate-400 mr-1">{label}:</span>
        {quickCourts.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => onChange(c)}
            className={`px-2.5 py-1 rounded-xl text-xs font-extrabold transition-all duration-200 active:scale-90 ${
              value === c
                ? "bg-emerald-500 text-slate-950 shadow-sm shadow-emerald-500/30 scale-105"
                : "bg-slate-800/80 text-slate-300 hover:bg-slate-700"
            }`}
          >
            #{c}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={value <= 1}
          onClick={() => onChange(Math.max(1, value - 1))}
          className="w-7 h-7 rounded-lg bg-slate-800 text-slate-200 flex items-center justify-center active:scale-90 disabled:opacity-30"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <input
          type="number"
          min={1}
          max={max}
          value={value}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (!Number.isNaN(n)) onChange(Math.max(1, Math.min(max, n)));
          }}
          className="w-11 rounded-lg bg-slate-900 border border-slate-700 py-1 text-center font-mono text-xs font-bold text-emerald-300"
          aria-label="Court number"
        />
        <button
          type="button"
          disabled={value >= max}
          onClick={() => onChange(Math.min(max, value + 1))}
          className="w-7 h-7 rounded-lg bg-emerald-500/20 border border-emerald-500/40 text-emerald-200 flex items-center justify-center active:scale-90 disabled:opacity-30"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
