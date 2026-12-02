import assert from "node:assert/strict";
import { parsePiLedgerSearch } from "../lib/finance/pi-ledger-search.ts";

const parse = (query) => parsePiLedgerSearch(new URLSearchParams(query));
assert.deepEqual(parse(""), { search: "", from: "", to: "", currency: "", settlementMonth: "", salesUserId: "", registrationStatus: "", orderStatuses: [], page: 1, pageSize: 20, toExclusive: "" });
assert.equal(parse("settlement_month=2026-11").settlementMonth, "2026-11");
assert.equal(parse("currency=USD&page=2").currency, "USD");
assert.equal(parse("page_size=50&page=2").pageSize, 50);
assert.equal(parse("registration_status=REVIEWED").registrationStatus, "REVIEWED");
assert.deepEqual(parse("order_status=SHIPPED").orderStatuses, ["SHIPPED"]);
assert.deepEqual(parse("order_statuses=PREPARING&order_statuses=SORTING").orderStatuses, ["PREPARING", "SORTING"]);
assert.equal(parse("search=%20D60021115%20&page=2").search, "D60021115");
assert.equal(parse("search=%E5%AE%A2%E6%88%B7").search, "客户");
assert.equal(parse("from=2026-11-01&to=2026-11-27").toExclusive, "2026-11-27T16:00:00.000Z");
assert.equal(parse("sales_user_id=12345678-1234-1234-1234-123456789abc").salesUserId, "12345678-1234-1234-1234-123456789abc");
assert.equal(parse("sales_user_id=all").salesUserId, "");
for (const query of ["from=2026-02-30", "to=2026-13-01", "from=2026-11-28&to=2026-11-27",
  "page=0", "page=1.5", "page=100001", "page_size=0", "page_size=500", "search=bad%2Cvalue", "search=bad%0Avalue", "currency=usd", "currency=USD%2CCNY", "settlement_month=2026-13", "settlement_month=2026-1", "sales_user_id=bad", "registration_status=BAD", "order_status=DRAFT", "order_status=BAD", "order_statuses=PREPARING&order_statuses=PREPARING", "order_status=SHIPPED&order_statuses=SORTING"]) {
  assert.throws(() => parse(query), Error, query);
}
console.log("PI finance ledger search filters passed");
