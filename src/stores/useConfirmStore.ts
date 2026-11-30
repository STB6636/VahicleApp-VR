import { create } from 'zustand';

export type ConfirmDialogVariant = 'emerald' | 'danger' | 'logout';

export interface ConfirmChangeItem {
  label: string;
  keyName?: string;
  oldValue?: string | null;
  newValue?: string | null;
  monospace?: boolean;
}

export interface ConfirmTargetCard {
  icon?: string;
  title: string;
  badge?: string;
  subtitle?: string;
}

export interface ConfirmWarningNote {
  tone?: 'danger' | 'warning' | 'info';
  icon?: string;
  text: string;
}

export interface ConfirmUserCard {
  initials: string;
  name: string;
  role: string;
  org?: string;
}

export interface ConfirmDialogOptions {
  variant?: ConfirmDialogVariant;
  title: string;
  subtitle?: string;
  message?: string;
  /** Full Font Awesome class (e.g. `fa-solid fa-sliders` or `fa-brands fa-google-drive`) or short icon name (`fa-trash-can`). */
  icon?: string;
  confirmText?: string;
  cancelText?: string;
  confirmIcon?: string;
  maxWidth?: 'sm' | 'md' | 'lg';
  changes?: ConfirmChangeItem[];
  targetCard?: ConfirmTargetCard;
  warningNote?: ConfirmWarningNote;
  userCard?: ConfirmUserCard;
}

interface PendingConfirm {
  id: number;
  options: ConfirmDialogOptions;
  resolve: (confirmed: boolean) => void;
}

interface ConfirmStoreState {
  current: PendingConfirm | null;
  openConfirm: (options: ConfirmDialogOptions) => Promise<boolean>;
  respond: (confirmed: boolean) => void;
}

let seq = 0;

export const useConfirmStore = create<ConfirmStoreState>((set, get) => ({
  current: null,

  openConfirm: (options) => {
    const prev = get().current;
    if (prev) {
      prev.resolve(false);
    }

    return new Promise<boolean>((resolve) => {
      seq += 1;
      set({
        current: {
          id: seq,
          options,
          resolve,
        },
      });
    });
  },

  respond: (confirmed) => {
    const active = get().current;
    if (!active) return;
    set({ current: null });
    active.resolve(confirmed);
  },
}));

/**
 * Imperative async confirmation dialog helper (100% Native React + Tailwind CSS).
 * Returns `true` when confirmed, `false` when cancelled / closed via Escape / backdrop.
 */
export function confirmDialog(options: ConfirmDialogOptions): Promise<boolean> {
  return useConfirmStore.getState().openConfirm(options);
}
