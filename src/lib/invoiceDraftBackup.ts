/**
 * Backup of a new invoice while it is being filled in (idea from upstream
 * b20b6fe). Kept in sessionStorage: it survives a reload or an accidental
 * navigation in the same tab, but not closing the tab, so no patient data
 * lingers on a shared practice computer.
 */

export const INVOICE_DRAFT_KEY = "rechly.invoiceDraft.v1";

/** Maximum age of a backup that is still offered for restore. */
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

export interface InvoiceDraftBackup<Item = unknown, Diagnosis = unknown> {
    savedAt: number;
    clientId?: string;
    lineItems: Item[];
    invoiceDate?: string;
    dueDate?: string;
    invoiceNumber?: string;
    numberTouched?: boolean;
    notes?: string;
    paymentTerms?: string;
    introText?: string;
    diagnoses?: Diagnosis[];
    diagnosisDisplay?: string;
    step?: number;
}

/** Only worth keeping (and offering) once a patient or a position exists. */
export const hasDraftContent = (draft: Pick<InvoiceDraftBackup, "clientId" | "lineItems">) =>
    Boolean(draft.clientId) || draft.lineItems.length > 0;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const storage = (): Store | null => {
    try {
        return typeof window === "undefined" ? null : window.sessionStorage;
    } catch {
        return null; // blocked storage (privacy mode, policies)
    }
};

export function saveInvoiceDraft(draft: Omit<InvoiceDraftBackup, "savedAt">, store: Store | null = storage(), now = Date.now()) {
    if (!store) return;
    try {
        if (!hasDraftContent(draft)) store.removeItem(INVOICE_DRAFT_KEY);
        else store.setItem(INVOICE_DRAFT_KEY, JSON.stringify({ ...draft, savedAt: now }));
    } catch {
        // quota or blocked storage: the backup is a convenience only
    }
}

export function loadInvoiceDraft(store: Store | null = storage(), now = Date.now()): InvoiceDraftBackup | null {
    if (!store) return null;
    try {
        const raw = store.getItem(INVOICE_DRAFT_KEY);
        if (!raw) return null;
        const draft = JSON.parse(raw) as InvoiceDraftBackup;
        if (typeof draft?.savedAt !== "number" || !Array.isArray(draft.lineItems)) return null;
        if (now - draft.savedAt > MAX_AGE_MS || !hasDraftContent(draft)) {
            store.removeItem(INVOICE_DRAFT_KEY);
            return null;
        }
        return draft;
    } catch {
        return null;
    }
}

export function clearInvoiceDraft(store: Store | null = storage()) {
    try {
        store?.removeItem(INVOICE_DRAFT_KEY);
    } catch {
        // ignore
    }
}
