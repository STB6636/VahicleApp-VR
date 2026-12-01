export interface TagChipOption {
  id: string;
  label: string;
  count?: number;
  colorHex?: string | null;
  icon?: string;
}

export interface StatusTagChipsProps {
  options: TagChipOption[];
  activeIds: string[];
  onChange: (ids: string[]) => void;
  allId?: string;
}

export function StatusTagChips({
  options,
  activeIds,
  onChange,
  allId = 'ALL',
}: StatusTagChipsProps) {
  const handleToggle = (id: string) => {
    if (id === allId) {
      onChange([]);
      return;
    }
    if (activeIds.includes(id)) {
      onChange(activeIds.filter((x) => x !== id));
    } else {
      onChange([...activeIds, id]);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      {options.map((opt) => {
        const isAll = opt.id === allId;
        const isActive = isAll ? activeIds.length === 0 : activeIds.includes(opt.id);
        const activeBg = opt.colorHex || '#6D28D9';

        return (
          <button
            key={opt.id}
            type="button"
            aria-pressed={isActive}
            onClick={() => handleToggle(opt.id)}
            style={
              isActive
                ? { backgroundColor: activeBg, borderColor: activeBg }
                : opt.colorHex && !isAll
                  ? { borderColor: `${opt.colorHex}55` }
                  : undefined
            }
            className={`status-tag-chip ${isActive ? 'active' : ''}`}
          >
            {isAll ? (
              <i className={`fa-solid ${opt.icon || 'fa-layer-group'} text-xs`} />
            ) : (
              <i
                className={`${isActive ? 'fa-solid fa-square-check' : 'fa-regular fa-square'} text-xs`}
                style={!isActive && opt.colorHex ? { color: opt.colorHex } : undefined}
              />
            )}
            <span>{opt.label}</span>
            {typeof opt.count === 'number' && (
              <span
                className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold leading-none ${
                  isActive
                    ? 'bg-white/25 text-white'
                    : 'bg-violet-100/80 dark:bg-[#251C42] text-violet-900 dark:text-violet-200'
                }`}
              >
                {opt.count.toLocaleString()}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
