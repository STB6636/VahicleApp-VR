import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  findNearDuplicate,
  normalizeSuggestionText,
  type SuggestionNormalizeMode,
} from '@/lib/suggestionUtils';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export interface SuggestionComboboxProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  suggestions: string[];
  placeholder?: string;
  disabled?: boolean;
  uppercase?: boolean;
  spellCheck?: boolean;
  normalizeMode?: SuggestionNormalizeMode;
  enableTypoGuard?: boolean;
  className?: string;
  inputClassName?: string;
  ariaLabel?: string;
  emptyHint?: string;
}

interface DropdownPosition {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
}

export function SuggestionCombobox({
  id,
  value,
  onChange,
  onBlur,
  suggestions,
  placeholder,
  disabled = false,
  uppercase = false,
  spellCheck = false,
  normalizeMode,
  enableTypoGuard = false,
  className,
  inputClassName,
  ariaLabel,
  emptyHint,
}: SuggestionComboboxProps) {
  const generatedId = useId();
  const listboxId = `${id ?? generatedId}-listbox`;
  const effectiveMode: SuggestionNormalizeMode = normalizeMode ?? (uppercase ? 'english-upper' : 'thai');

  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const portalRef = useRef<HTMLUListElement | null>(null);
  const optionRefs = useRef<Array<HTMLLIElement | null>>([]);

  const [open, setOpen] = useState(false);
  const [hasTypedSinceFocus, setHasTypedSinceFocus] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [dropdownPos, setDropdownPos] = useState<DropdownPosition | null>(null);

  const normalizedValue = useMemo(
    () => normalizeSuggestionText(value, effectiveMode),
    [value, effectiveMode]
  );

  const filteredSuggestions = useMemo(() => {
    const query = normalizedValue.toLocaleLowerCase();
    if (!query || !hasTypedSinceFocus) {
      return suggestions;
    }
    return suggestions.filter((item) =>
      normalizeSuggestionText(item, effectiveMode).toLocaleLowerCase().includes(query)
    );
  }, [suggestions, normalizedValue, hasTypedSinceFocus, effectiveMode]);

  const hasDropdownContent = filteredSuggestions.length > 0 || Boolean(emptyHint);
  const isDropdownVisible = open && !disabled && hasDropdownContent;

  const nearDuplicate = useMemo(() => {
    if (!enableTypoGuard || disabled) return null;
    return findNearDuplicate(value, suggestions, effectiveMode);
  }, [enableTypoGuard, disabled, value, suggestions, effectiveMode]);

  const updatePosition = useCallback(() => {
    if (!wrapperRef.current || typeof window === 'undefined') return;
    const rect = wrapperRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const openUpward = spaceBelow < 220 && spaceAbove > spaceBelow;

    if (openUpward) {
      setDropdownPos({
        left: rect.left,
        width: rect.width,
        bottom: window.innerHeight - rect.top + 4,
        maxHeight: Math.min(240, Math.max(120, spaceAbove - 12)),
      });
    } else {
      setDropdownPos({
        left: rect.left,
        width: rect.width,
        top: rect.bottom + 4,
        maxHeight: Math.min(240, Math.max(120, spaceBelow - 12)),
      });
    }
  }, []);

  useIsomorphicLayoutEffect(() => {
    if (!isDropdownVisible) return undefined;
    updatePosition();

    const handleReposition = () => updatePosition();
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);

    return () => {
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [isDropdownVisible, updatePosition]);

  useEffect(() => {
    if (!open) return undefined;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      const inWrapper = wrapperRef.current?.contains(target);
      const inPortal = portalRef.current?.contains(target);
      if (!inWrapper && !inPortal) {
        setOpen(false);
        setActiveIndex(-1);
        setHasTypedSinceFocus(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [open]);

  useEffect(() => {
    if (disabled && open) {
      setOpen(false);
      setActiveIndex(-1);
    }
  }, [disabled, open]);

  useEffect(() => {
    if (activeIndex >= filteredSuggestions.length) {
      setActiveIndex(-1);
    }
  }, [activeIndex, filteredSuggestions.length]);

  useEffect(() => {
    if (!isDropdownVisible || activeIndex < 0) return;
    const el = optionRefs.current[activeIndex];
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [isDropdownVisible, activeIndex]);

  const handleSelect = (item: string) => {
    onChange(item);
    setOpen(false);
    setActiveIndex(-1);
    setHasTypedSinceFocus(false);
  };

  const handleClear = () => {
    onChange('');
    setHasTypedSinceFocus(false);
    setActiveIndex(-1);
    inputRef.current?.focus();
  };

  const handleToggleOpen = () => {
    if (disabled) return;
    if (isDropdownVisible) {
      setOpen(false);
      setActiveIndex(-1);
    } else {
      setHasTypedSinceFocus(false);
      setActiveIndex(-1);
      setOpen(true);
      inputRef.current?.focus();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isDropdownVisible) {
        if (hasDropdownContent) {
          setOpen(true);
          setActiveIndex(filteredSuggestions.length > 0 ? 0 : -1);
        }
      } else if (filteredSuggestions.length > 0) {
        setActiveIndex((prev) => (prev < filteredSuggestions.length - 1 ? prev + 1 : 0));
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isDropdownVisible) {
        if (hasDropdownContent) {
          setOpen(true);
          setActiveIndex(filteredSuggestions.length > 0 ? filteredSuggestions.length - 1 : -1);
        }
      } else if (filteredSuggestions.length > 0) {
        setActiveIndex((prev) => (prev > 0 ? prev - 1 : filteredSuggestions.length - 1));
      }
    } else if (e.key === 'Enter') {
      if (isDropdownVisible && activeIndex >= 0 && filteredSuggestions[activeIndex] !== undefined) {
        e.preventDefault();
        handleSelect(filteredSuggestions[activeIndex]);
      }
    } else if (e.key === 'Escape') {
      if (isDropdownVisible) {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        setActiveIndex(-1);
      } else if (open) {
        setOpen(false);
        setActiveIndex(-1);
      }
    }
  };

  const showDropdown =
    isDropdownVisible && dropdownPos !== null && typeof document !== 'undefined';

  return (
    <div className={className}>
      <div ref={wrapperRef} className="relative">
        <input
          ref={inputRef}
          id={id}
          type="text"
          role="combobox"
          aria-label={ariaLabel}
          aria-expanded={isDropdownVisible}
          aria-autocomplete="list"
          aria-controls={isDropdownVisible ? listboxId : undefined}
          aria-activedescendant={
            isDropdownVisible && activeIndex >= 0 && activeIndex < filteredSuggestions.length
              ? `${listboxId}-opt-${activeIndex}`
              : undefined
          }
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize={uppercase ? 'characters' : 'off'}
          spellCheck={spellCheck}
          disabled={disabled}
          value={value}
          placeholder={placeholder}
          onFocus={() => {
            if (disabled) return;
            setHasTypedSinceFocus(false);
            setActiveIndex(-1);
            setOpen(true);
          }}
          onBlur={(e) => {
            const nextFocus = e.relatedTarget as Node | null;
            const stayingInside = Boolean(
              nextFocus &&
                (wrapperRef.current?.contains(nextFocus) || portalRef.current?.contains(nextFocus))
            );
            if (!stayingInside) {
              setOpen(false);
              setActiveIndex(-1);
              setHasTypedSinceFocus(false);
              onBlur?.();
            }
          }}
          onChange={(e) => {
            const input = e.target;
            const raw = input.value;
            const next = uppercase ? raw.toUpperCase() : raw;
            const selStart = input.selectionStart;
            const selEnd = input.selectionEnd;
            onChange(next);
            if (uppercase && raw !== next && selStart !== null && selEnd !== null) {
              requestAnimationFrame(() => {
                if (inputRef.current && document.activeElement === inputRef.current) {
                  inputRef.current.setSelectionRange(selStart, selEnd);
                }
              });
            }
            setHasTypedSinceFocus(true);
            setActiveIndex(-1);
            if (!open) setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          className={`bma-input pr-14 ${uppercase ? 'uppercase' : ''} ${inputClassName ?? ''}`.trim()}
        />

        <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
          {value.length > 0 && !disabled && (
            <button
              type="button"
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleClear}
              aria-label="ล้างค่า"
              className="w-6 h-6 rounded-md text-slate-400 hover:text-rose-500 hover:bg-violet-50 dark:hover:bg-[#2A204A] flex items-center justify-center transition"
            >
              <i className="fa-solid fa-xmark text-xs" />
            </button>
          )}
          <button
            type="button"
            tabIndex={-1}
            disabled={disabled}
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleToggleOpen}
            aria-label={isDropdownVisible ? 'ปิดรายการแนะนำ' : 'เปิดรายการแนะนำ'}
            className="w-6 h-6 rounded-md text-slate-400 hover:text-[#6D28D9] dark:hover:text-violet-300 disabled:opacity-50 flex items-center justify-center transition"
          >
            <i className={`fa-solid fa-chevron-${isDropdownVisible ? 'up' : 'down'} text-xs`} />
          </button>
        </div>
      </div>

      {nearDuplicate && (
        <div
          role="status"
          className="mt-1.5 inline-flex flex-wrap items-center gap-2 rounded-lg border border-amber-300/90 dark:border-amber-700/80 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-1 text-xs text-amber-800 dark:text-amber-200"
        >
          <span className="inline-flex items-center gap-1.5">
            <i className="fa-solid fa-triangle-exclamation text-amber-500 text-[11px]" />
            <span>
              พบค่าที่ใกล้เคียง: <strong className="font-bold">&ldquo;{nearDuplicate}&rdquo;</strong>
            </span>
          </span>
          <button
            type="button"
            onClick={() => handleSelect(nearDuplicate)}
            className="px-2 py-0.5 rounded-md bg-amber-500 hover:bg-amber-600 text-white font-bold text-[11px] transition cursor-pointer"
          >
            ใช้ค่านี้
          </button>
        </div>
      )}

      {showDropdown &&
        createPortal(
          <ul
            ref={portalRef}
            id={listboxId}
            role="listbox"
            tabIndex={-1}
            style={{
              position: 'fixed',
              zIndex: 10050,
              left: dropdownPos.left,
              width: dropdownPos.width,
              top: dropdownPos.top,
              bottom: dropdownPos.bottom,
              maxHeight: dropdownPos.maxHeight,
            }}
            className="overflow-y-auto rounded-xl bg-white dark:bg-[#1E1635] border border-[#DDD2F6] dark:border-[#463675] shadow-xl py-1 text-sm"
          >
            {filteredSuggestions.length === 0 ? (
              <li className="px-3 py-2.5 text-center text-xs text-slate-400 dark:text-slate-400">
                {emptyHint}
              </li>
            ) : (
              filteredSuggestions.map((item, idx) => {
                const isSelected =
                  normalizeSuggestionText(item, effectiveMode).toLocaleLowerCase() ===
                  normalizedValue.toLocaleLowerCase();
                const isActive = idx === activeIndex;

                return (
                  <li
                    key={`${item}-${idx}`}
                    id={`${listboxId}-opt-${idx}`}
                    ref={(el) => {
                      optionRefs.current[idx] = el;
                    }}
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      handleSelect(item);
                    }}
                    className={`px-3 py-2 cursor-pointer flex items-center justify-between gap-2 text-xs transition ${
                      isSelected
                        ? 'bg-violet-50 dark:bg-violet-950/60 text-violet-900 dark:text-violet-200 font-bold'
                        : isActive
                          ? 'bg-[#F3EEFF] dark:bg-[#2B214A] text-slate-900 dark:text-slate-100'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-[#FAF8FF] dark:hover:bg-[#261D42]'
                    }`}
                  >
                    <span className="truncate">{item}</span>
                    {isSelected && (
                      <i className="fa-solid fa-check text-[#6D28D9] dark:text-violet-300 text-[11px] shrink-0" />
                    )}
                  </li>
                );
              })
            )}
          </ul>,
          document.body
        )}
    </div>
  );
}
