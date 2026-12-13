/** Due/overdue state of an invoice (idea from upstream a076de2). */

const toDay = (value: string | Date) => {
    const d = typeof value === "string" ? new Date(`${value.slice(0, 10)}T00:00:00`) : new Date(value);
    d.setHours(0, 0, 0, 0);
    return d;
};

/** Days past the due date for a sent, unpaid invoice; 0 when not overdue. */
export function daysOverdue(invoice: { status?: string; due_date?: string | null }, today: Date = new Date()): number {
    if (invoice.status !== "sent" || !invoice.due_date) return 0;
    const diff = Math.round((toDay(today).getTime() - toDay(invoice.due_date).getTime()) / 86_400_000);
    return diff > 0 ? diff : 0;
}

export const isOverdue = (invoice: { status?: string; due_date?: string | null }, today?: Date) => daysOverdue(invoice, today) > 0;
