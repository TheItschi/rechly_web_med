import test from "node:test";
import assert from "node:assert/strict";
import { clearInvoiceDraft, INVOICE_DRAFT_KEY, loadInvoiceDraft, saveInvoiceDraft } from "../src/lib/invoiceDraftBackup";

const memory = () => {
    const data = new Map<string, string>();
    return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k), data };
};

test("draft backup: saved with content, restored, expired and cleared", () => {
    const store = memory();
    saveInvoiceDraft({ lineItems: [] }, store, 1000);
    assert.equal(store.data.has(INVOICE_DRAFT_KEY), false); // nothing worth keeping
    saveInvoiceDraft({ clientId: "abc", lineItems: [{ key: "1" }], notes: "x", step: 1 }, store, 1000);
    assert.deepEqual(loadInvoiceDraft(store, 2000)?.lineItems, [{ key: "1" }]);
    // older than a day: dropped
    assert.equal(loadInvoiceDraft(store, 1000 + 25 * 3600 * 1000), null);
    assert.equal(store.data.has(INVOICE_DRAFT_KEY), false);
    saveInvoiceDraft({ clientId: "abc", lineItems: [] }, store, 1000);
    clearInvoiceDraft(store);
    assert.equal(loadInvoiceDraft(store, 1000), null);
    store.setItem(INVOICE_DRAFT_KEY, "{kaputt");
    assert.equal(loadInvoiceDraft(store), null);
    assert.equal(loadInvoiceDraft(null), null);
});
