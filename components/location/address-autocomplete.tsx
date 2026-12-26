"use client";

import { useEffect, useRef, useState } from "react";
import { MapPin } from "lucide-react";
import { NotReady } from "@/components/ui/not-ready";

interface Suggestion {
  address: string;
  placeName: string;
}

interface AddressAutocompleteProps {
  label: string;
  value: string;
  venueValue?: string;
  onSelect: (place: { address: string; venueName: string }) => void;
  disabled?: boolean;
  placeholder?: string;
}

export function AddressAutocomplete({
  label, value, venueValue, onSelect, disabled, placeholder,
}: AddressAutocompleteProps) {
  const [query, setQuery] = useState(value);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [open, setOpen] = useState(false);
  // Search can be off (not set up) or fail. Either way, say so: the typed address still counts.
  const [searchState, setSearchState] = useState<"ok" | "off" | "failed">("ok");
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setQuery(value);
  }, [value]);

  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  function search(q: string) {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (q.trim().length < 3) {
      setSuggestions([]);
      return;
    }
    debounceRef.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/locations/geocode?q=${encodeURIComponent(q)}`);
        const data = res.ok ? ((await res.json()) as { suggestions?: Suggestion[]; notReady?: boolean }) : null;
        if (!data) {
          setSearchState("failed");
          setSuggestions([]);
          setOpen(false);
          return;
        }
        setSearchState(data.notReady ? "off" : "ok");
        setSuggestions(data.suggestions ?? []);
        setOpen(true);
      } catch {
        setSearchState("failed");
        setSuggestions([]);
        setOpen(false);
      }
    }, 280);
  }

  return (
    <div ref={wrapRef} className="ds-field">
      <label className="type-label" htmlFor="address-autocomplete-input">{label}</label>
      <div style={{ position: "relative" }}>
        <MapPin
          size={15}
          aria-hidden
          style={{
            position: "absolute",
            left: 12,
            top: "50%",
            transform: "translateY(-50%)",
            opacity: 0.4,
            pointerEvents: "none",
          }}
        />
        <input
          id="address-autocomplete-input"
          className="ds-input"
          type="text"
          style={{ paddingLeft: 36 }}
          placeholder={placeholder ?? "Start typing an address…"}
          value={query}
          disabled={disabled}
          autoComplete="off"
          aria-describedby="address-autocomplete-notice"
          onChange={(e) => {
            setQuery(e.target.value);
            search(e.target.value);
          }}
          onFocus={() => suggestions.length > 0 && setOpen(true)}
          onBlur={() => {
            // Picking a suggestion doesn't blur first, so this is a typed address. Keep it.
            const typed = query.trim();
            if (typed !== value.trim()) onSelect({ address: typed, venueName: "" });
          }}
        />
      </div>
      {/* Always present, so screen readers announce it when its words change. */}
      <div id="address-autocomplete-notice" role="status" aria-live="polite" className="mt-1">
        {searchState === "off" && <NotReady service="address_search" live={false} meanwhile="You can type the address yourself." />}
        {searchState === "failed" && (
          <p className="text-[13px] text-muted">Couldn&apos;t search addresses just now. You can type the address yourself.</p>
        )}
      </div>
      {open && suggestions.length > 0 && (
        <ul className="ds-autocomplete-list" role="listbox">
          {suggestions.map((s) => (
            <li key={s.address} role="option" aria-selected={s.address === value}>
              <button
                type="button"
                className="ds-autocomplete-item"
                // Mousedown would blur the field and save the typed text first.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onSelect({ address: s.address, venueName: s.placeName || venueValue || "" });
                  setQuery(s.address);
                  setOpen(false);
                }}
              >
                <span style={{ display: "block", fontWeight: 500 }}>{s.placeName || s.address}</span>
                {s.placeName && (
                  <span className="type-small" style={{ color: "var(--color-text-secondary)" }}>
                    {s.address}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
