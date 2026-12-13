import test from "node:test";
import assert from "node:assert/strict";
import { daysOverdue } from "../src/lib/invoiceDue";

test("daysOverdue: only sent invoices past their due date", () => {
    const today = new Date(2026, 11, 13, 15, 0);
    assert.equal(daysOverdue({ status: "sent", due_date: "2026-12-13" }, today), 0);
    assert.equal(daysOverdue({ status: "sent", due_date: "2026-12-12" }, today), 1);
    assert.equal(daysOverdue({ status: "sent", due_date: "2026-11-13T00:00:00.000+00:00" }, today), 30);
    assert.equal(daysOverdue({ status: "paid", due_date: "2026-11-01" }, today), 0);
    assert.equal(daysOverdue({ status: "draft", due_date: "2026-11-01" }, today), 0);
    assert.equal(daysOverdue({ status: "sent", due_date: null }, today), 0);
});
