import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { api } from "../api/client";
import type { Place } from "../api/types";

interface Props {
  label: string;
  value: Place | null;
  onChange: (place: Place | null) => void;
  placeholder: string;
  marker: "A" | "B";
}

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return debounced;
}

export function PlaceInput({ label, value, onChange, placeholder, marker }: Props) {
  const [text, setText] = useState(value?.label ?? "");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const query = useDebounced(text.trim(), 250);

  // Sync when a place is set from outside (example chips); typing clears `value` and must keep the text.
  useEffect(() => {
    if (value) setText(value.label);
  }, [value]);

  const { data: results = [], isFetching } = useQuery({
    queryKey: ["geocode", query],
    queryFn: ({ signal }) => api.geocode(query, signal),
    enabled: open && query.length >= 2 && query !== value?.label,
    staleTime: Infinity,
  });

  const choose = (place: Place) => {
    onChange(place);
    setText(place.label);
    setOpen(false);
  };

  return (
    <div className="relative">
      <label className="eyebrow mb-1 block" htmlFor={listId + "-input"}>
        {label}
      </label>
      <div className="relative">
        <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2">
          <EndpointIcon kind={marker === "A" ? "start" : "end"} />
        </span>
        <input
          id={listId + "-input"}
          role="combobox"
          aria-expanded={open && results.length > 0}
          aria-controls={listId}
          autoComplete="off"
          className="field pr-8 pl-8"
          placeholder={placeholder}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
            setActive(0);
            if (value) onChange(null);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (!open || results.length === 0) return;
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => (a + 1) % results.length);
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => (a - 1 + results.length) % results.length);
            } else if (e.key === "Enter") {
              e.preventDefault();
              choose(results[active]);
            } else if (e.key === "Escape") {
              setOpen(false);
            }
          }}
        />
        {isFetching && (
          <span className="absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 animate-spin rounded-full border-2 border-line border-t-accent" />
        )}
      </div>
      {open && results.length > 0 && (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-30 mt-1 max-h-64 w-full overflow-auto rounded-md border border-line bg-white py-1 text-sm shadow-lg"
        >
          {results.map((place, i) => (
            <li
              key={`${place.label}-${place.lat}-${place.lon}`}
              role="option"
              aria-selected={i === active}
              className={`cursor-pointer px-3 py-2 ${i === active ? "bg-paper" : ""}`}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(place);
              }}
              onMouseEnter={() => setActive(i)}
            >
              {place.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function EndpointIcon({ kind, size = 12 }: { kind: "start" | "end"; size?: number }) {
  return kind === "start" ? (
    <span className="block rounded-full border-[3px] border-accent bg-white" style={{ width: size, height: size }} />
  ) : (
    <span className="block rounded-[2px] bg-signal" style={{ width: size, height: size }} />
  );
}
