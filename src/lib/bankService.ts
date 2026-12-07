import type { BankTransaction } from "@/types";

export async function getAllBankTransactions(
    status?: string,
): Promise<BankTransaction[]> {
    const url = status
        ? `/api/bank-transactions?status=${status}`
        : "/api/bank-transactions";
    const res = await fetch(url);
    if (!res.ok) throw new Error("Failed to fetch bank transactions");
    return res.json();
}

export async function importBankTransactions(
    csvText: string,
    format: string,
    camtFile?: File,
): Promise<{ imported: number; duplicates: number; skippedPending?: number }> {
    let res: Response;
    if (format === "camt") {
        // Raw .xml/.zip as multipart form data; the server inflates it
        // (posting decompressed XML as JSON can exceed proxy body limits).
        if (!camtFile) throw new Error("CAMT file required");
        const formData = new FormData();
        formData.append("format", format);
        formData.append("file", camtFile);
        res = await fetch("/api/bank-transactions/import", { method: "POST", body: formData });
    } else {
        res = await fetch("/api/bank-transactions/import", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ csvText, format }),
        });
    }
    if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error || "Failed to import bank transactions");
    }
    return res.json();
}

export async function matchTransaction(
    transactionId: string,
    invoiceId: string,
): Promise<void> {
    const res = await fetch(`/api/bank-transactions/${transactionId}/match`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invoiceId }),
    });
    if (!res.ok) throw new Error("Failed to match transaction");
}

export async function ignoreTransaction(transactionId: string): Promise<void> {
    const res = await fetch(`/api/bank-transactions/${transactionId}/ignore`, {
        method: "POST",
    });
    if (!res.ok) throw new Error("Failed to ignore transaction");
}
